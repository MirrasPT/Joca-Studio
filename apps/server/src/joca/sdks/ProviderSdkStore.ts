// oxlint-disable effecttsgo/node-builtin-import -- Effect has no incremental digest.
import * as NodeCrypto from "node:crypto";
import {
  ProviderSdkError,
  type ProviderSdkName,
  ProviderSdks,
  type ProviderSdkState,
} from "@t3tools/provider-core/server/ProviderSdks";
import { cursorSdkPatchRevision, patchCursorSdk } from "@t3tools/provider-cursor/server/sdkPatch";
import pins from "@t3tools/provider-core/server/providerSdkPins.json" with { type: "json" };
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import type * as HttpClientError from "effect/http/HttpClientError";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Tar from "tar";

import * as ServerConfig from "../../config.ts";
import { transportErrorCode, UNTRUSTED_CERTIFICATE_CODES } from "../../httpClientErrors.ts";

interface PinnedPackage {
  readonly name: string;
  readonly url: string;
  readonly integrity: string;
}
/** Changes made to an SDK after its digest was checked. */
interface SdkPatch {
  readonly revision: string;
  readonly apply: (directory: string) => void;
}
export interface PinnedSdk {
  readonly version: string;
  readonly package: PinnedPackage;
  readonly platforms: Readonly<Record<string, PinnedPackage>>;
}

const MAX_ARCHIVE_BYTES = 32 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 128 * 1024 * 1024;
const MAX_ENTRIES = 10_000;
const STALLED_AFTER = "30 seconds";
const ATTEMPT_TIMEOUT = "10 minutes";
// 1, 2, 4 and 8 seconds: enough for a connection that just came back, short enough to be told.
const RETRIES = 4;
/** Between downloads nobody asked for: 1, 2, 4… minutes, up to this. */
const MAX_AUTOMATIC_WAIT_MS = 30 * 60_000;
const LOCK_HEARTBEAT = "5 seconds";
const LOCK_STALE_AFTER_MS = 30_000;
const LOCK_POLL = "250 millis";
/** Written last, with the digest of every file, so a folder without a matching one is redone. */
const COMPLETE_FILE = ".install-complete";
// Types and source maps are never loaded, and are most of the files.
const UNUSED_FILE = /\.(?:d\.[cm]?ts|map)$/u;

const PATCHES: Partial<Record<ProviderSdkName, SdkPatch>> = {
  cursor: { revision: cursorSdkPatchRevision, apply: patchCursorSdk },
};

const unsafeName = (part: string) =>
  part === "" || part === "." || part === ".." || part.includes("\\") || part.includes(":");

/**
 * Unpacks an npm tarball whose digest was already checked into `cwd`, without its top folder, and
 * says what stopped it, if anything did.
 */
const unpack = (archive: Uint8Array, cwd: string) =>
  Effect.callback<"verification" | "disk" | undefined>((resume) => {
    let refused = false;
    let bytes = 0;
    let entries = 0;
    const extractor = Tar.extract({
      cwd,
      strip: 1,
      strict: true,
      preserveOwner: false,
      zstd: false,
      brotli: false,
      filter: (name, entry) => {
        bytes += entry.size ?? 0;
        entries += 1;
        if (
          !("type" in entry) ||
          (entry.type !== "File" && entry.type !== "Directory") ||
          name.replace(/\/$/u, "").split("/").some(unsafeName) ||
          entries > MAX_ENTRIES ||
          bytes > MAX_UNPACKED_BYTES
        ) {
          refused = true;
        }
        return !refused && !UNUSED_FILE.test(name);
      },
    });
    extractor.on("error", (error: NodeJS.ErrnoException) =>
      // The system's own codes, such as ENOSPC; a bad archive has TAR_ and Z_ ones.
      resume(Effect.succeed(/^E[A-Z]+$/u.test(error.code ?? "") ? "disk" : "verification")),
    );
    extractor.once("close", () => resume(Effect.succeed(refused ? "verification" : undefined)));
    extractor.end(Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength));
  });

/** Exported for tests, which pin their own packages. */
export const make = Effect.fn("ProviderSdkStore.make")(function* (
  sdks: Readonly<Record<ProviderSdkName, PinnedSdk>>,
  patches = PATCHES,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const http = yield* HttpClient.HttpClient;
  const platform = `${yield* HostProcess.Platform}-${yield* HostProcess.Architecture}`;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const serviceScope = yield* Effect.scope;
  const root = path.join(baseDir, "tools", "sdks");

  const store = Effect.fnUntraced(function* (sdk: ProviderSdkName) {
    const pinned = sdks[sdk];
    const patch = patches[sdk];
    // A computer it has no package for gets only the SDK; Cursor then says which helper is missing.
    const platformPackage = pinned.platforms[platform];
    const needsPlatform = Object.keys(pinned.platforms).length > 0;
    const packages = [pinned.package, ...(platformPackage ? [platformPackage] : [])];
    const parent = path.join(root, sdk);
    const directory = path.join(
      parent,
      needsPlatform ? `${pinned.version}-${platform}` : pinned.version,
    );
    const lock = path.join(parent, ".lock");
    const state = yield* SubscriptionRef.make<ProviderSdkState>({ status: "missing" });
    let running: Deferred.Deferred<string, ProviderSdkError> | undefined;
    /** The files there when their digests were last checked. */
    let verified: string | undefined;
    let failures = 0;

    const fail = (
      reason: ProviderSdkError["reason"],
      options: { code?: string; cause?: unknown },
    ) => new ProviderSdkError({ sdk, reason, ...options });

    const list = (folder: string) =>
      fs
        .readDirectory(folder, { recursive: true })
        .pipe(Effect.map((names) => names.map((name) => name.replaceAll("\\", "/")).sort()));

    const digest = Effect.fn("ProviderSdkStore.digest")(function* (folder: string) {
      const names = (yield* list(folder)).filter((name) => name !== COMPLETE_FILE);
      const lines = yield* Effect.forEach(
        names,
        (name) =>
          Effect.gen(function* () {
            const file = path.join(folder, name);
            if ((yield* fs.stat(file)).type !== "File") return "";
            const content = yield* fs.readFile(file);
            return `${name}\0${NodeCrypto.hash("sha256", content)}\n`;
          }),
        { concurrency: 8 },
      );
      const source = [...packages.map((pkg) => pkg.integrity), patch?.revision ?? ""];
      return NodeCrypto.hash("sha256", source.join() + lines.join(""));
    });

    // Every file is read once per server start. After that they only have to be there.
    const isInstalled = Effect.gen(function* () {
      const names = (yield* list(directory)).join("\n");
      if (names === verified) return true;
      const complete = yield* fs.readFileString(path.join(directory, COMPLETE_FILE));
      if (complete !== (yield* digest(directory))) return false;
      verified = names;
      return true;
    }).pipe(Effect.orElseSucceed(() => false));

    const describeHttpFailure = (cause: HttpClientError.HttpClientError) => {
      if (cause.reason._tag === "StatusCodeError") {
        return fail("server", { code: String(cause.reason.response.status), cause });
      }
      const code = transportErrorCode(cause);
      return code !== undefined && UNTRUSTED_CERTIFICATE_CODES.has(code)
        ? fail("certificate", { code, cause })
        : fail("offline", { cause });
    };

    const download = Effect.fn("ProviderSdkStore.download")(
      function* (pkg: PinnedPackage) {
        const response = yield* http
          .execute(HttpClientRequest.get(pkg.url))
          .pipe(
            Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
            Effect.flatMap(HttpClientResponse.filterStatusOk),
            Effect.timeout(STALLED_AFTER),
          );
        const hash = NodeCrypto.createHash("sha512");
        const chunks: Uint8Array[] = [];
        let bytes = 0;
        yield* response.stream.pipe(
          Stream.timeoutOrElse({
            duration: STALLED_AFTER,
            orElse: () => Stream.fail(new Cause.TimeoutError()),
          }),
          Stream.runForEach((chunk) => {
            bytes += chunk.byteLength;
            if (bytes > MAX_ARCHIVE_BYTES) return Effect.fail(fail("verification", {}));
            hash.update(chunk);
            chunks.push(chunk);
            return Effect.void;
          }),
        );
        if (`sha512-${hash.digest("base64")}` !== pkg.integrity) {
          return yield* fail("verification", {});
        }
        return Buffer.concat(chunks);
      },
      Effect.timeout(ATTEMPT_TIMEOUT),
      Effect.catchTags({
        HttpClientError: (cause) => Effect.fail(describeHttpFailure(cause)),
        TimeoutError: (cause) => Effect.fail(fail("offline", { cause })),
      }),
      Effect.retry({
        times: RETRIES,
        schedule: Schedule.exponential("1 second"),
        // A server that takes the request and says nothing already used up the wait.
        while: (error) => error.reason === "offline" && !Cause.isTimeoutError(error.cause),
      }),
    );

    const renameInto = (from: string, to: string) =>
      // Antivirus can hold a file just written for a moment on Windows.
      platform.startsWith("win32")
        ? fs
            .rename(from, to)
            .pipe(Effect.retry({ times: 10, schedule: Schedule.spaced("100 millis") }))
        : fs.rename(from, to);

    const install = Effect.fn("ProviderSdkStore.install")(function* () {
      if (yield* isInstalled) return;
      // Only the holder of the lock gets here, so anything half done is from a server that stopped.
      for (const name of yield* fs.readDirectory(parent)) {
        if (name.startsWith(".staging-") || name.startsWith(".replaced-")) {
          yield* fs.remove(path.join(parent, name), { recursive: true }).pipe(Effect.ignore);
        }
      }
      const staging = path.join(parent, `.staging-${yield* random.uuidV4()}`);
      yield* Effect.gen(function* () {
        for (const pkg of packages) {
          const archive = yield* download(pkg);
          const target = path.join(staging, "node_modules", pkg.name);
          yield* fs.makeDirectory(target, { recursive: true });
          const stopped = yield* unpack(archive, target);
          if (stopped !== undefined) return yield* fail(stopped, {});
        }
        if (patch) {
          yield* Effect.try({
            try: () => patch.apply(staging),
            catch: (cause) => fail("verification", { cause }),
          });
        }
        yield* fs.writeFileString(path.join(staging, COMPLETE_FILE), yield* digest(staging));
        if (yield* fs.exists(directory)) {
          yield* renameInto(directory, path.join(parent, `.replaced-${yield* random.uuidV4()}`));
        }
        yield* renameInto(staging, directory);
      }).pipe(
        Effect.ensuring(fs.remove(staging, { recursive: true, force: true }).pipe(Effect.ignore)),
      );
    });

    /** False while another server holds it. One left by a server that stopped is cleared. */
    const takeLock = Effect.gen(function* () {
      const taken = yield* fs.makeDirectory(lock).pipe(
        Effect.as(true),
        Effect.catchReason("PlatformError", "AlreadyExists", () => Effect.succeed(false)),
      );
      if (taken) return true;
      const touchedAt = yield* fs.stat(lock).pipe(
        Effect.map((info) => Option.getOrUndefined(info.mtime)?.getTime()),
        Effect.orElseSucceed(() => undefined),
      );
      const now = yield* Clock.currentTimeMillis;
      if (touchedAt !== undefined && Math.abs(now - touchedAt) > LOCK_STALE_AFTER_MS) {
        // Two servers doing this at once can both download; the rename at the end still holds.
        yield* fs.remove(lock, { recursive: true, force: true });
      }
      return false;
    });

    const heartbeat = DateTime.nowAsDate.pipe(
      Effect.flatMap((now) => fs.utimes(lock, now, now)),
      Effect.ignore,
      Effect.repeat(Schedule.spaced(LOCK_HEARTBEAT)),
    );

    const installLocked = Effect.acquireUseRelease(
      takeLock,
      (held) =>
        held
          ? Effect.as(Effect.raceFirst(install(), Effect.andThen(heartbeat, Effect.never)), true)
          : Effect.succeed(false),
      (held) =>
        held ? fs.remove(lock, { recursive: true, force: true }).pipe(Effect.ignore) : Effect.void,
    );

    const run = Effect.gen(function* () {
      yield* fs.makeDirectory(parent, { recursive: true });
      while (!(yield* installLocked) && !(yield* isInstalled)) yield* Effect.sleep(LOCK_POLL);
      return directory;
    }).pipe(
      Effect.catchTags({ PlatformError: (cause) => Effect.fail(fail("disk", { cause })) }),
      Effect.catchDefect((cause) => Effect.fail(fail("disk", { cause }))),
    );

    /** What fails its check fails again until someone changes it, so only a person repeats it. */
    const failed = Effect.fnUntraced(function* (error: ProviderSdkError) {
      failures += 1;
      const wait = Math.min(60_000 * 2 ** (failures - 1), MAX_AUTOMATIC_WAIT_MS);
      const retryAt =
        error.reason === "verification" ? undefined : (yield* Clock.currentTimeMillis) + wait;
      yield* SubscriptionRef.set(state, { status: "failed", error, retryAt });
    });

    const ensure = Effect.fn("ProviderSdkStore.ensure")(function* (asked: boolean) {
      if (yield* isInstalled) return directory;
      const last = yield* SubscriptionRef.get(state);
      if (!asked && last.status === "failed" && last.error.reason === "verification") {
        return yield* last.error;
      }
      if (running === undefined) {
        const result = yield* Deferred.make<string, ProviderSdkError>();
        // Another caller may have started while the files were being read.
        if (running === undefined) {
          running = result;
          yield* SubscriptionRef.set(state, { status: "downloading" });
          yield* run.pipe(
            Effect.tap(() => {
              failures = 0;
              return SubscriptionRef.set(state, { status: "ready" });
            }),
            Effect.tapError((error) =>
              failed(error).pipe(
                Effect.andThen(
                  Effect.logWarning("Provider SDK could not be installed.", {
                    sdk,
                    reason: error.reason,
                    cause: error.cause,
                  }),
                ),
              ),
            ),
            Effect.onExit((exit) =>
              Effect.sync(() => {
                running = undefined;
              }).pipe(Effect.andThen(Deferred.done(result, exit))),
            ),
            Effect.ignore,
            Effect.forkIn(serviceScope),
          );
        }
      }
      return yield* Deferred.await(running);
    });

    return {
      ensure,
      installed: Effect.flatMap(isInstalled, (installed) =>
        installed ? Effect.succeed(directory) : Effect.fail(fail("missing", {})),
      ),
      state: Effect.gen(function* () {
        const current = yield* SubscriptionRef.get(state);
        if (current.status === "downloading") return current;
        if (yield* isInstalled) return { status: "ready" as const };
        if (current.status === "failed") return current;
        // It was there and something took it, such as an antivirus: the person decides.
        return current.status === "missing" && verified === undefined
          ? { status: "missing" as const }
          : { status: "failed" as const, error: fail("missing", {}), retryAt: undefined };
      }),
      changes: SubscriptionRef.changes(state).pipe(Stream.drop(1)),
    };
  });

  const stores = {
    claude: yield* store("claude"),
    cursor: yield* store("cursor"),
  } satisfies Record<ProviderSdkName, unknown>;
  return ProviderSdks.of({
    ensure: Effect.fn("ProviderSdks.ensure")((sdk, options) =>
      stores[sdk].ensure(options?.asked === true),
    ),
    installed: Effect.fn("ProviderSdks.installed")((sdk) => stores[sdk].installed),
    state: Effect.fn("ProviderSdks.state")((sdk) => stores[sdk].state),
    changes: (sdk) => stores[sdk].changes,
  });
});

/**
 * Only code running from source uses the SDKs in `node_modules`. The build turns this file into
 * `.mjs`, and what was built never looks for one on disk: it could belong to someone else.
 */
export const layerFor = (moduleUrl: string) =>
  moduleUrl.endsWith(".ts") ? Layer.empty : Layer.effect(ProviderSdks, make(pins));

export const layer = layerFor(import.meta.url);
