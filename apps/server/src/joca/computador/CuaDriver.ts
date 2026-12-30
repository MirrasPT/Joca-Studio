// JOCA: COMPUTADOR — fala com o Cua Driver (trycua/cua, MIT): instala-o na primeira vez, mantém o
// serviço dele a correr enquanto o Joca Studio corre e passa cada pedido por `cua-driver call`.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- a one-off sum of a downloaded script.
import * as NodeCrypto from "node:crypto";

import { OrchestratorMcpFailure } from "@t3tools/contracts";
import { defaultDriverPath } from "@t3tools/shared/jocaCuaDriver";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ProcessRunner from "../../processRunner.ts";

/** Pinned so every machine runs the build the tools were written against (checked 2026-12-04). */
export const CUA_DRIVER_VERSION = "0.73.0";
const REPOSITORY = "trycua/cua";
const TAG = `cua-driver-rs-v${CUA_DRIVER_VERSION}`;
const SCRIPTS_URL = `https://raw.githubusercontent.com/${REPOSITORY}/${TAG}/libs/cua-driver/scripts/`;

/**
 * SHA-256 of everything the installer runs, read from the tag above (checked 2026-12-24). The
 * scripts go side by side on disk because each one downloads the next, unchecked, when it is not
 * there. `SHA256SUMS` is what the installer checks the driver itself against. A new version needs
 * new sums.
 */
const SUMS = {
  url: `https://github.com/${REPOSITORY}/releases/download/${TAG}/SHA256SUMS`,
  sha256: "10b07d1c23dc5dc145e249c2d7fcb3b922556a0e5cf1291bc029c2b41434a50f",
};
const UNIX_SCRIPTS = {
  "install.sh": "c9056eea6dbbb11749059d5eb506ea800ec761d5337685ec9b307baf72399c51",
  "_install-rust.sh": "6f621b32322096b8bbe6241fd30a4cc500675cb2314b86d32c5ffcc3fdce94b3",
  "_install-common.sh": "cbf440c088b93666a09d9dbca1e45e32bfecd5f292299cf531e75576b2476ad6",
};
const WINDOWS_SCRIPTS = {
  "install.ps1": "12a91ad08f3b361040bf58437e23f32555f7c24e301b0aa73a6f7f3b8b46336a",
  "_install-common.psm1": "99f34a84ceab04d4b488b1db4d71536c7a7ac7e645ac2ec295b4fd85244085b6",
};

const failure = (code: OrchestratorMcpFailure["code"], message: string) =>
  new OrchestratorMcpFailure({ code, message });

const installCommand = (platform: NodeJS.Platform, script: (name: string) => string) =>
  platform === "win32"
    ? {
        command: "powershell.exe",
        args: [
          "-NoProfile",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          script("install.ps1"),
          "-Release",
          CUA_DRIVER_VERSION,
          "-NoAutoStart",
          "-NoConnect",
          "-NoPathUpdate",
          "-NoTest",
        ],
      }
    : { command: "/bin/bash", args: [script("install.sh")] };

const DAEMON_DOWN = /daemon is not running/i;
/** Only `start_session` brings an ended session's name back (v0.73.0). */
const SESSION_ENDED = /"code":\s*"session_ended"/;
/** macOS: the daemon answers every call this way until Accessibility and Screen Recording are on. */
export const PERMISSIONS_PENDING = /^permissions_pending\b/m;
/**
 * What to try next from behind, in front of a refusal of the driver (v0.73.0): its own advice goes
 * straight to the mouse of the user, and `cua-driver call` leaves its explanation out.
 */
const conselho = (tool: string, text: string): string => {
  if (tool === "set_value" && /"code":\s*"option_not_found"/.test(text)) {
    return "Nothing was changed: the driver took this field for a closed list. If text can be typed in it, like the file name in a file window, use type_text with the same element_token; it adds to the text already there, so read the field first. If it is a list, use one of its options exactly. ";
  }
  if (!/"code":\s*"background_unavailable"/.test(text)) return "";
  if (/"event_kind":\s*"mouse_scroll"/.test(text)) {
    // A browser window refuses before it looks at the element.
    const porElemento = !/"target_class":\s*"(?:Chrome_WidgetWin_|CefBrowser)/.test(text);
    return `Nothing was scrolled: this window ignores the wheel from behind. Without the user's mouse: ${
      porElemento ? "scroll with the element_token of the list or panel instead of x,y, or " : ""
    }find the item with computer_observe and a query, and act on its element_token. `;
  }
  if (/"event_kind":\s*"key_combo"/.test(text)) {
    return "Nothing was pressed: this window ignores key combinations from behind. Without the user's mouse: click the button that does the same by element_token, or use press_key if one key without modifiers does it. ";
  }
  return "";
};
const decodeJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

export class CuaDriver extends Context.Service<
  CuaDriver,
  {
    readonly isInstalled: Effect.Effect<boolean>;
    readonly install: Effect.Effect<void, OrchestratorMcpFailure>;
    /**
     * Runs one driver tool. `guard` runs right before each spawn, the daemon's included, so after
     * a Stop nothing runs or starts again. `session` is the caller's: the driver keeps what was
     * read by session, and an unnamed one ends with its call, so the next click would not find it.
     */
    readonly call: (
      tool: string,
      args: Record<string, unknown>,
      guard: Effect.Effect<unknown, OrchestratorMcpFailure>,
      session: string,
    ) => Effect.Effect<Record<string, unknown>, OrchestratorMcpFailure>;
  }
>()("t3/joca/computador/CuaDriver") {}

const make = Effect.gen(function* () {
  const runner = yield* ProcessRunner.ProcessRunner;
  const http = yield* HttpClient.HttpClient;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fs = yield* FileSystem.FileSystem;
  const scope = yield* Scope.Scope;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const env = yield* HostProcess.Environment;
  const driverPath = defaultDriverPath(platform, env, yield* HostProcess.HomeDirectory, path.join);
  const startLock = yield* Semaphore.make(1);

  const isInstalled = fs.exists(driverPath).pipe(Effect.orElseSucceed(() => false));

  const run = (args: ReadonlyArray<string>, timeout: Duration.Input) =>
    runner
      .run({ command: driverPath, args, timeout, timeoutBehavior: "timedOutResult" })
      .pipe(
        Effect.mapError(() =>
          failure("orchestration_error", `Could not run Cua Driver at ${driverPath}.`),
        ),
      );

  const downloadChecked = Effect.fnUntraced(
    function* (url: string, sha256: string) {
      const response = yield* HttpClientResponse.filterStatusOk(yield* http.get(url));
      const bytes = new Uint8Array(yield* response.arrayBuffer);
      if (NodeCrypto.createHash("sha256").update(bytes).digest("hex") === sha256) return bytes;
      return yield* failure(
        "orchestration_error",
        `Cua Driver was not installed: ${url} is not the file Joca Studio was checked against.`,
      );
    },
    Effect.timeout("1 minute"),
    Effect.mapError((error) =>
      error._tag === "OrchestratorMcpFailure"
        ? error
        : failure("orchestration_error", "Could not download the Cua Driver installer."),
    ),
  );

  const install = Effect.gen(function* () {
    const scripts = platform === "win32" ? WINDOWS_SCRIPTS : UNIX_SCRIPTS;
    const files = yield* Effect.forEach(Object.entries(scripts), ([name, sha256]) =>
      downloadChecked(`${SCRIPTS_URL}${name}`, sha256).pipe(
        Effect.map((bytes) => ({ name, bytes })),
      ),
    );
    yield* downloadChecked(SUMS.url, SUMS.sha256);
    const folder = yield* fs.makeTempDirectoryScoped({ prefix: "joca-cua-driver-" }).pipe(
      Effect.tap((made) =>
        Effect.forEach(files, ({ name, bytes }) =>
          // Without a BOM, Windows PowerShell reads a script's UTF-8 as the local code page.
          fs.writeFile(
            path.join(made, name),
            platform === "win32" ? new Uint8Array([0xef, 0xbb, 0xbf, ...bytes]) : bytes,
          ),
        ),
      ),
      Effect.mapError(() => failure("orchestration_error", "Could not save the installer.")),
    );
    const { command, args } = installCommand(platform, (name) => path.join(folder, name));
    const result = yield* runner
      .run({
        command,
        args,
        timeout: "5 minutes",
        timeoutBehavior: "timedOutResult",
        env: {
          ...env,
          // The sums above are of the official release, so no mirror may take its place.
          CUA_DRIVER_RS_DOWNLOAD_BASE_URL: undefined,
          CUA_DRIVER_RS_VERSION: CUA_DRIVER_VERSION,
          CUA_DRIVER_NO_CONNECT: "1",
          CUA_DRIVER_NO_TEST: "1",
          CUA_DRIVER_NO_MODIFY_PATH: "1",
          // Read before the install-event ping, which `telemetry disable` below comes too late for.
          CUA_DRIVER_RS_TELEMETRY_ENABLED: "0",
        },
      })
      .pipe(
        Effect.mapError(() => failure("orchestration_error", "Could not start the installer.")),
      );
    if (!(yield* isInstalled)) {
      yield* Effect.logWarning("Cua Driver install failed", {
        code: result.code,
        timedOut: result.timedOut,
        stderr: result.stderr.slice(-2000),
      });
      return yield* failure(
        "orchestration_error",
        result.timedOut
          ? "Installing Cua Driver took more than 5 minutes and was stopped."
          : `Installing Cua Driver failed: ${result.stderr.trim().split("\n").slice(-3).join(" ") || "no message"}`,
      );
    }
    yield* run(["telemetry", "disable"], "20 seconds").pipe(Effect.ignore);
  }).pipe(Effect.scoped);

  // The daemon keeps snapshots between calls. It lives in this server's scope, so it ends with it.
  const startDaemon = Effect.fnUntraced(function* (
    guard: Effect.Effect<unknown, OrchestratorMcpFailure>,
  ) {
    const status = yield* run(["status"], "10 seconds");
    if (status.code === 0 && !DAEMON_DOWN.test(status.stdout + status.stderr)) return;
    yield* guard;
    yield* spawner
      .spawn(
        ChildProcess.make(driverPath, ["serve"], {
          detached: false,
          shell: false,
          stdout: "ignore",
          stderr: "ignore",
        }),
      )
      .pipe(
        Effect.provideService(Scope.Scope, scope),
        Effect.mapError(() => failure("orchestration_error", "Could not start Cua Driver.")),
      );
    // On macOS `serve` hands off to a second process, so ending ours would leave the daemon running.
    const stop = run(["stop"], "10 seconds").pipe(Effect.ignore);
    yield* Scope.addFinalizer(scope, stop);
    for (let attempt = 0; attempt < 20; attempt++) {
      yield* Effect.sleep("250 millis");
      const again = yield* run(["status"], "5 seconds");
      if (again.code === 0 && !DAEMON_DOWN.test(again.stdout + again.stderr)) {
        // A Stop pressed while it came up: it goes away again.
        yield* guard.pipe(Effect.tapError(() => stop));
        return;
      }
    }
    return yield* failure("orchestration_error", "Cua Driver did not start within 5 seconds.");
  }, startLock.withPermits(1));

  // The installer only opens the permission guide from a terminal, so the owner would never see it.
  let guideOpened = false;
  const openPermissionGuide = Effect.gen(function* () {
    if (guideOpened || platform !== "darwin") return;
    guideOpened = true;
    yield* spawner
      .spawn(
        ChildProcess.make(driverPath, ["permissions", "grant"], {
          detached: false,
          shell: false,
          stdout: "ignore",
          stderr: "ignore",
        }),
      )
      .pipe(Effect.provideService(Scope.Scope, scope), Effect.ignore);
  });

  /** The sessions the running daemon already knows. */
  const opened = new Set<string>();
  const callOnce = (tool: string, args: Record<string, unknown>) =>
    run(["call", tool, JSON.stringify(args)], "60 seconds");

  const call = Effect.fn("CuaDriver.call")(function* (
    tool: string,
    args: Record<string, unknown>,
    guard: Effect.Effect<unknown, OrchestratorMcpFailure>,
    session: string,
  ) {
    if (!(yield* isInstalled)) {
      return yield* failure("capability_denied", "Cua Driver is not installed.");
    }
    const attempt = Effect.gen(function* () {
      yield* guard;
      if (!opened.has(session)) {
        // The name is an id: it stays off the owner's screen, under the driver's own cursor.
        const started = yield* callOnce("start_session", {
          session,
          cursor_badge: { show_session_label: false },
        });
        if (DAEMON_DOWN.test(started.stdout + started.stderr)) return started;
        if (started.code === 0) opened.add(session);
        yield* guard;
      }
      return yield* callOnce(tool, { ...args, session });
    });
    let result = yield* attempt;
    if (DAEMON_DOWN.test(result.stdout + result.stderr)) {
      opened.clear();
      yield* startDaemon(guard);
      result = yield* attempt;
    }
    // Refused before it did anything, so asking again never acts twice.
    if (SESSION_ENDED.test(result.stdout + result.stderr)) {
      opened.delete(session);
      result = yield* attempt;
    }
    if (result.timedOut) {
      return yield* failure("orchestration_error", `${tool} took more than 60 seconds.`);
    }
    if (PERMISSIONS_PENDING.test(result.stdout + result.stderr)) {
      yield* openPermissionGuide;
      return yield* failure(
        "capability_denied",
        "Cua Driver needs two macOS permissions. Ask the user to turn on Cua Driver in System Settings → Privacy & Security → Accessibility and → Screen & System Audio Recording (a guide window is open), then try again.",
      );
    }
    const text = result.stdout.trim();
    if (result.code !== 0 || !text.startsWith("{")) {
      const message = (text || result.stderr.trim()).slice(0, 1500) || "no message";
      return yield* failure("invalid_request", `${tool} failed: ${conselho(tool, text)}${message}`);
    }
    const parsed = yield* decodeJson(text).pipe(
      Effect.mapError(() =>
        failure("orchestration_error", `${tool} returned text that is not JSON.`),
      ),
    );
    return parsed;
  });

  return CuaDriver.of({ isInstalled, install, call });
});

export const layer = Layer.effect(CuaDriver, make);
