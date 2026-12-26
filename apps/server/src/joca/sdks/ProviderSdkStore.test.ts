// oxlint-disable effecttsgo/node-builtin-import -- builds npm-shaped tarballs and serves them on loopback.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeZlib from "node:zlib";
import * as NodeCryptoServices from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  makeProviderSdkPreparation,
  ProviderSdkCheck,
  type ProviderSdkName,
  ProviderSdks,
} from "@t3tools/provider-core/server/ProviderSdks";
import appPins from "@t3tools/provider-core/server/providerSdkPins.json" with { type: "json" };
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import { FetchHttpClient, HttpClient, HttpClientError } from "effect/http";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";
import * as Tar from "tar";
import { vi } from "vite-plus/test";

import * as ServerConfig from "../../config.ts";
import { importClaudeSdk } from "./claudeSdkModule.ts";
import { layerFor, make, type PinnedSdk } from "./ProviderSdkStore.ts";

interface Entry {
  readonly path: string;
  readonly content?: string;
  readonly linkTo?: string;
}

function tarball(entries: ReadonlyArray<Entry>): Buffer {
  const blocks = entries.flatMap(({ path, content = "", linkTo }) => {
    const body = Buffer.from(content);
    const header = new Tar.Header({
      path,
      mode: 0o644,
      size: body.length,
      type: linkTo === undefined ? "File" : "SymbolicLink",
      ...(linkTo === undefined ? {} : { linkpath: linkTo }),
    });
    const head = Buffer.alloc(512);
    header.encode(head, 0);
    return [head, body, Buffer.alloc((512 - (body.length % 512)) % 512)];
  });
  return NodeZlib.gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

const PACKAGE = "@anthropic-ai/claude-agent-sdk";
const goodEntries: ReadonlyArray<Entry> = [
  { path: "package/package.json", content: '{"name":"sdk"}' },
  { path: "package/sdk.mjs", content: "export const answer = 42;" },
  { path: "package/sdk.d.ts", content: "export {}" },
];

const registry = Effect.gen(function* () {
  const requests: string[] = [];
  let respond = (response: NodeHttp.ServerResponse): void => void response.end();
  const server = yield* Effect.acquireRelease(
    Effect.callback<NodeHttp.Server>((resume) => {
      const created = NodeHttp.createServer((request, response) => {
        requests.push(request.url ?? "");
        respond(response);
      });
      created.listen(0, "127.0.0.1", () => resume(Effect.succeed(created)));
    }),
    (created) =>
      Effect.sync(() => {
        created.closeAllConnections();
        created.close();
      }),
  );
  const pin = (version: string, archive: Buffer): PinnedSdk => ({
    version,
    package: {
      name: PACKAGE,
      url: `http://127.0.0.1:${(server.address() as NodeNet.AddressInfo).port}/${version}.tgz`,
      integrity: `sha512-${NodeCrypto.createHash("sha512").update(archive).digest("base64")}`,
    },
    platforms: {},
  });
  return {
    requests,
    /** Refuses every request with `status`. */
    refuse: (status: number) => {
      respond = (response) => void response.writeHead(status).end();
    },
    /** Serves `served`, but pins the digest of `pinned`. */
    serve: (served: Buffer, pinned = served, version = "1.0.0") => {
      respond = (response) => void response.end(served);
      return pin(version, pinned);
    },
  };
});

/** The same test package for every SDK the app pins, whichever they are: only Claude is looked at. */
const pinned = (claude: PinnedSdk) =>
  Object.fromEntries(Object.keys(appPins).map((sdk) => [sdk, claude])) as Record<
    ProviderSdkName,
    PinnedSdk
  >;

const folder = Effect.gen(function* () {
  const path = yield* Path.Path;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  return path.join(baseDir, "tools", "sdks", "claude");
});
const sdkFile = Effect.fnUntraced(function* (directory: string | undefined, name: string) {
  const path = yield* Path.Path;
  return path.join(directory!, "node_modules", PACKAGE, name);
});

const layer = Layer.mergeAll(
  ServerConfig.layerTest(process.cwd(), { prefix: "t3-provider-sdk-" }),
  FetchHttpClient.layer,
  NodeCryptoServices.layer,
).pipe(Layer.provideMerge(NodeServices.layer));

it.live("installs the pinned package once for simultaneous requests and two servers", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { requests, serve } = yield* registry;
    const pins = pinned(serve(tarball(goodEntries)));
    const [first, second] = [yield* make(pins), yield* make(pins)];
    expect(yield* first.state("claude")).toEqual({ status: "missing" });
    expect((yield* Effect.flip(first.installed("claude"))).reason).toBe("missing");

    const directories = yield* Effect.all(
      [first.ensure("claude"), first.ensure("claude"), second.ensure("claude")],
      { concurrency: "unbounded" },
    );
    expect(new Set(directories).size).toBe(1);
    expect(requests).toEqual(["/1.0.0.tgz"]);
    expect(yield* fs.readFileString(yield* sdkFile(directories[0], "sdk.mjs"))).toContain("42");
    expect(yield* fs.exists(yield* sdkFile(directories[0], "sdk.d.ts"))).toBe(false);
    expect(yield* fs.readDirectory(yield* folder)).toEqual(["1.0.0"]);

    // A later start of the app uses it without the network.
    expect(yield* (yield* make(pins)).installed("claude")).toBe(directories[0]);
    expect(requests).toHaveLength(1);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.live("refuses a download that is not the pinned one, or is unsafe, and leaves nothing", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { serve } = yield* registry;
    const good = tarball(goodEntries);
    const cases = {
      "wrong digest": serve.bind(null, tarball([...goodEntries].reverse()), good),
      "cut archive": serve.bind(null, good.subarray(0, good.length - 40), good),
      "cut archive with a matching digest": serve.bind(null, good.subarray(0, good.length - 40)),
      "path outside": serve.bind(
        null,
        tarball([...goodEntries, { path: "package/../../../../escaped.txt", content: "x" }]),
      ),
      "symbolic link": serve.bind(
        null,
        tarball([...goodEntries, { path: "package/link", linkTo: "../../.." }]),
      ),
    };
    for (const [name, pin] of Object.entries(cases)) {
      const sdks = yield* make(pinned(pin()));
      const error = yield* Effect.flip(sdks.ensure("claude"));
      expect([name, error.reason]).toEqual([name, "verification"]);
      expect((yield* sdks.state("claude")).status).toBe("failed");
      expect(yield* fs.readDirectory(yield* folder)).toEqual([]);
    }
    const { baseDir } = yield* ServerConfig.ServerConfig;
    const everything = yield* fs.readDirectory(baseDir, { recursive: true });
    expect(everything.filter((file) => path.basename(file) === "escaped.txt")).toEqual([]);

    // The same store works again once the right file is there.
    const sdks = yield* make(pinned(serve(good)));
    expect(yield* sdks.ensure("claude")).toBeDefined();
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.live("redoes a folder that was changed or left incomplete, and keeps other versions", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { requests, serve } = yield* registry;
    const archive = tarball(goodEntries);
    const old = pinned(serve(archive));
    const directory = yield* (yield* make(old)).ensure("claude");
    const file = yield* sdkFile(directory, "sdk.mjs");

    // Same length: only reading the file tells.
    yield* fs.writeFileString(file, "export const answer = 13;");
    yield* (yield* make(old)).ensure("claude");
    expect(yield* fs.readFileString(file)).toContain("42");

    const running = yield* make(old);
    yield* running.ensure("claude");
    yield* fs.remove(directory!, { recursive: true });
    yield* running.ensure("claude");
    expect(yield* fs.exists(file)).toBe(true);
    expect(requests).toHaveLength(3);

    const next = yield* make(pinned(serve(archive, archive, "2.0.0")));
    yield* next.ensure("claude");
    expect((yield* fs.readDirectory(yield* folder)).sort()).toEqual(["1.0.0", "2.0.0"]);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.live("takes over from a server that stopped in the middle of the download", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { serve } = yield* registry;
    const parent = yield* folder;
    yield* fs.makeDirectory(path.join(parent, ".staging-left", "node_modules"), {
      recursive: true,
    });
    yield* fs.makeDirectory(path.join(parent, ".lock"));
    yield* fs.utimes(path.join(parent, ".lock"), 0, 0);
    yield* (yield* make(pinned(serve(tarball(goodEntries))))).ensure("claude");
    expect(yield* fs.readDirectory(parent)).toEqual(["1.0.0"]);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

// Left there before the clock was set back.
it.live("takes over from a download lock dated in the future", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { serve } = yield* registry;
    const lock = path.join(yield* folder, ".lock");
    yield* fs.makeDirectory(lock, { recursive: true });
    const later = ((yield* Clock.currentTimeMillis) + 3_600_000) / 1000;
    yield* fs.utimes(lock, later, later);
    yield* (yield* make(pinned(serve(tarball(goodEntries))))).ensure("claude");
    expect(yield* fs.readDirectory(yield* folder)).toEqual(["1.0.0"]);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("without a connection it retries, says so, and the next request tries again", () =>
  Effect.gen(function* () {
    const requests = yield* Queue.unbounded<string>();
    const offline = HttpClient.make((request) =>
      Queue.offer(requests, request.url).pipe(
        Effect.andThen(
          Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({
                request,
                cause: new Error("ENOTFOUND"),
              }),
            }),
          ),
        ),
      ),
    );
    const { serve } = yield* registry;
    const sdks = yield* make(pinned(serve(tarball(goodEntries)))).pipe(
      Effect.provideService(HttpClient.HttpClient, offline),
    );
    for (const _ of ["first request", "request after it failed"]) {
      const attempt = yield* Effect.forkChild(Effect.flip(sdks.ensure("claude")));
      for (const wait of [1, 2, 4, 8]) {
        yield* Queue.take(requests);
        yield* TestClock.adjust(`${wait} seconds`);
      }
      yield* Queue.take(requests);
      expect((yield* Fiber.join(attempt)).reason).toBe("offline");
      expect((yield* sdks.state("claude")).status).toBe("failed");
    }
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.live("a built app never takes an SDK it finds in a folder around it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { baseDir } = yield* ServerConfig.ServerConfig;
    const beside = path.join(baseDir, "app", "node_modules", PACKAGE);
    yield* fs.makeDirectory(beside, { recursive: true });
    yield* fs.writeFileString(path.join(beside, "package.json"), "{}");
    const builtFile = yield* path.toFileUrl(path.join(baseDir, "app", "dist", "bin.mjs"));
    const sdks = yield* Effect.provide(ProviderSdks, layerFor(builtFile.href));
    expect(yield* sdks.state("claude")).toEqual({ status: "missing" });
    // Nor does the Claude loader, asked without a downloaded folder.
    const refusal = yield* Effect.flip(
      Effect.tryPromise({ try: () => importClaudeSdk(undefined, builtFile.href), catch: String }),
    );
    expect(refusal).toContain("was not downloaded");
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

/** A status check like a driver's, run again on every state change. Also gives the latest answer. */
const statusCheck = Effect.gen(function* () {
  const preparation = yield* makeProviderSdkPreparation("claude");
  const shown = yield* Queue.unbounded<string>();
  const check = Effect.gen(function* () {
    if (yield* preparation.isReady) return "ready";
    return (yield* preparation.prepare).preparation;
  });
  yield* preparation.refreshOnChange(Effect.flatMap(check, (answer) => Queue.offer(shown, answer)));
  yield* Effect.yieldNow;
  const until = (answer: string) =>
    Queue.take(shown).pipe(Effect.repeat({ until: (next) => next === answer }));
  return { check, until };
});

it.effect("a refused download is repeated only by a due check, a message or the button", () =>
  Effect.gen(function* () {
    const { requests, refuse, serve } = yield* registry;
    const pins = pinned(serve(tarball(goodEntries)));
    refuse(503);
    const sdks = yield* make(pins);
    yield* Effect.gen(function* () {
      const { check, until } = yield* statusCheck;
      expect(yield* check).toBe("downloading");
      yield* until("failed");
      expect(yield* check).toBe("failed");
      expect(requests).toHaveLength(1);

      yield* TestClock.adjust("1 minute");
      expect(yield* check).toBe("downloading");
      yield* until("failed");
      yield* TestClock.adjust("1 minute");
      expect(yield* check).toBe("failed");
      expect(requests).toHaveLength(2);

      expect((yield* Effect.flip(sdks.ensure("claude"))).reason).toBe("server");
      yield* until("failed");
      yield* Effect.provideService(check, ProviderSdkCheck, "asked");
      yield* until("failed");
      expect(requests).toHaveLength(4);
    }).pipe(Effect.provideService(ProviderSdks, sdks));
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("telling how a download went never starts another, however late", () =>
  Effect.gen(function* () {
    const { requests, refuse, serve } = yield* registry;
    const sdks = yield* make(pinned(serve(tarball(goodEntries))));
    refuse(503);
    yield* Effect.gen(function* () {
      const preparation = yield* makeProviderSdkPreparation("claude");
      const told = yield* Queue.unbounded<string>();
      // A driver's status check waits on other things before it looks at the SDK.
      const busy = yield* Deferred.make<void>();
      yield* preparation.refreshOnChange(
        Deferred.await(busy).pipe(
          Effect.andThen(preparation.prepare),
          Effect.flatMap((answer) => Queue.offer(told, answer.preparation)),
        ),
      );
      yield* Effect.yieldNow;
      expect((yield* Effect.flip(sdks.ensure("claude"))).reason).toBe("server");
      // Past the time from which a check may download again by itself.
      yield* TestClock.adjust("2 minutes");
      yield* Deferred.succeed(busy, undefined);
      expect([yield* Queue.take(told), yield* Queue.take(told)]).toEqual(["failed", "failed"]);
      expect(requests).toHaveLength(1);
    }).pipe(Effect.provideService(ProviderSdks, sdks));
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("a download that failed its safety check is repeated only by the button", () =>
  Effect.gen(function* () {
    const { requests, serve } = yield* registry;
    const good = tarball(goodEntries);
    const sdks = yield* make(pinned(serve(tarball([...goodEntries].reverse()), good)));
    yield* Effect.gen(function* () {
      const { check, until } = yield* statusCheck;
      yield* check;
      yield* until("failed");
      yield* TestClock.adjust("1 day");
      expect(yield* check).toBe("failed");
      expect((yield* Effect.flip(sdks.ensure("claude"))).reason).toBe("verification");
      expect(requests).toHaveLength(1);

      serve(good);
      yield* Effect.provideService(check, ProviderSdkCheck, "asked");
      yield* until("ready");
      expect(requests).toHaveLength(2);
    }).pipe(Effect.provideService(ProviderSdks, sdks));
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.live("a full disk is told as a disk problem", () =>
  Effect.gen(function* () {
    const { serve } = yield* registry;
    const sdks = yield* make(pinned(serve(tarball(goodEntries))));
    using _write = vi.spyOn(process.getBuiltinModule("node:fs"), "write").mockImplementation(((
      ...args: unknown[]
    ) => {
      const done = args.at(-1) as (error: Error) => void;
      done(Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }));
    }) as never);
    expect((yield* Effect.flip(sdks.ensure("claude"))).reason).toBe("disk");
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("gives up after one wait on a server that never answers", () =>
  Effect.gen(function* () {
    const requests = yield* Queue.unbounded<string>();
    const silent = HttpClient.make((request) =>
      Queue.offer(requests, request.url).pipe(Effect.andThen(Effect.never)),
    );
    const { serve } = yield* registry;
    const sdks = yield* make(pinned(serve(tarball(goodEntries)))).pipe(
      Effect.provideService(HttpClient.HttpClient, silent),
    );
    const attempt = yield* Effect.forkChild(Effect.flip(sdks.ensure("claude")));
    yield* Queue.take(requests);
    yield* TestClock.adjust("30 seconds");
    expect((yield* Fiber.join(attempt)).reason).toBe("offline");
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.live("files that disappear while the app is open are told, and a message brings them back", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { requests, serve } = yield* registry;
    const sdks = yield* make(pinned(serve(tarball(goodEntries))));
    const file = yield* sdkFile(yield* sdks.ensure("claude"), "sdk.mjs");
    expect((yield* sdks.state("claude")).status).toBe("ready");
    yield* fs.remove(file);
    expect(yield* sdks.state("claude")).toMatchObject({
      status: "failed",
      error: { reason: "missing" },
    });
    expect(requests).toHaveLength(1);
    yield* sdks.ensure("claude");
    expect(yield* fs.exists(file)).toBe(true);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);
