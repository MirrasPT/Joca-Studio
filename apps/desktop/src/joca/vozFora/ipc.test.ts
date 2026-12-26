import { assert, describe, it } from "@effect/vitest";
import type { JocaShortcutFired } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import { vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  clipboard: "",
  shortcuts: new Map<string, () => void>(),
  focus: [] as Array<(line: string) => void>,
  lines: [] as string[],
}));
vi.mock("electron", () => ({
  clipboard: {
    writeText: async (text: string) => void (mocks.clipboard = text),
    readText: async () => mocks.clipboard,
  },
  globalShortcut: {
    register: (key: string, pressed: () => void) => {
      mocks.shortcuts.set(key, pressed);
      return true;
    },
    unregister: (key: string) => void mocks.shortcuts.delete(key),
    isRegistered: (key: string) => mocks.shortcuts.has(key),
  },
}));
vi.mock("../atalhos/largada.ts", () => ({ criarVigia: async () => null }));
vi.mock("./auxiliar.ts", () => ({
  launchEditor: async () => ({
    alive: () => true,
    available: () => true,
    close: () => undefined,
    request: (line: string) => {
      mocks.lines.push(line);
      return line.startsWith("focus")
        ? new Promise<string>((resolve) => mocks.focus.push(resolve))
        : Promise.resolve("");
    },
    insert: async (identity: string) => {
      mocks.lines.push(`insert ${identity}`);
      return "pasted";
    },
  }),
}));

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as ElectronPowerMonitor from "../../electron/ElectronPowerMonitor.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as DesktopIpc from "../../ipc/DesktopIpc.ts";
import { ouvirAtalho } from "../atalhos/atalhos.ts";
import { installIpc as installShortcuts } from "../atalhos/ipc.ts";
import { installIpc } from "./ipc.ts";

const box = (name: string) => `${Buffer.from("Chrome").toString("base64")} ${name} 0`;
const key = (name: string, more: object = {}) => ({
  key: name,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  modKey: false,
  ...more,
});

const start = Effect.gen(function* () {
  mocks.clipboard = "before";
  mocks.shortcuts.clear();
  mocks.focus.length = mocks.lines.length = 0;
  const handlers = new Map<string, (event: object, raw: unknown) => Promise<unknown>>();
  const system = new Map<string, Array<() => void>>();
  const page = new Map<string, (event: object) => void>();
  const sent: string[] = [];
  const contents = {
    on: (name: string, listener: () => void) => page.set(name, listener),
    once: (name: string, listener: () => void) => page.set(name, listener),
    send: (channel: string) => sent.push(channel),
    isDestroyed: () => false,
    getBackgroundThrottling: () => true,
    setBackgroundThrottling: () => undefined,
  };
  const services = Layer.mergeAll(
    Path.layer,
    FileSystem.layerNoop({ exists: () => Effect.succeed(true) }),
    Layer.succeed(
      DesktopEnvironment.DesktopEnvironment,
      DesktopEnvironment.DesktopEnvironment.of({
        platform: "win32",
        isPackaged: false,
        resourcesPath: "/app",
        rootDir: "/app",
        processArch: "x64",
        path: yield* Path.Path.pipe(Effect.provide(Path.layer)),
      } as DesktopEnvironment.DesktopEnvironment["Service"]),
    ),
    Layer.mock(ElectronWindow.ElectronWindow)({
      main: Effect.succeedSome({
        webContents: contents,
        isDestroyed: () => false,
      } as unknown as Electron.BrowserWindow),
    }),
    Layer.mock(ElectronPowerMonitor.ElectronPowerMonitor)({
      onSimpleEvent: (name, listener) =>
        Effect.sync(() => void system.set(name, [...(system.get(name) ?? []), listener])),
    }),
    Layer.succeed(
      DesktopIpc.DesktopIpc,
      DesktopIpc.make(
        {
          handle: (channel, listener) =>
            void handlers.set(channel, async (event, raw) => listener(event as never, raw)),
          removeHandler: () => undefined,
          on: () => undefined,
          removeAllListeners: () => undefined,
        },
        () => Effect.succeed(true),
      ),
    ),
  );
  const scope = yield* Scope.Scope;
  yield* Effect.all([installShortcuts, installIpc]).pipe(
    Effect.provide(services),
    Scope.provide(scope),
  );
  const call = <A>(channel: string, raw?: unknown) =>
    Effect.promise(() => handlers.get(`joca:${channel}`)!({}, raw) as Promise<A>);
  const presses: JocaShortcutFired[] = [];
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      ouvirAtalho("joca.voice.global", (event) => {
        if (event.phase === "down") presses.push(event);
      }),
    ),
    (off) => Effect.sync(off),
  );
  return {
    call,
    sent,
    presses,
    shortcut: (command: string, shortcut: object | null) =>
      Effect.promise(() => handlers.get(SET)!({}, { command, shortcut })),
    system: (name: string) => system.get(name)?.forEach((listener) => listener()),
    reload: () => page.get("did-navigate")?.({}),
  };
});
const SET = "joca:shortcut-set";
type Focus = { focusToken: string } | null;

describe("dictation outside the app", () => {
  it.effect("stops a dictation when the screen locks and copies it only after the unlock", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const app = yield* start;
        yield* app.shortcut("joca.voice.global", key("f11", { ctrlKey: true, altKey: true }));
        mocks.shortcuts.get("Control+Alt+F11")!();
        mocks.focus[0]!(box("a"));
        const focus = yield* app.call<Focus>("voice-focus", app.presses[0]!.sessionId);

        app.system("lock-screen");
        yield* Effect.promise(() =>
          vi.waitFor(() => assert.include(app.sent, "joca:voice-stopped")),
        );
        assert.notInclude(app.sent, "joca:voice-cancelled");
        const delivering = yield* app
          .call("voice-deliver", {
            jobId: focus!.focusToken,
            focusToken: focus!.focusToken,
            text: "what was said",
          })
          .pipe(Effect.forkChild({ startImmediately: true }));
        // A later request answered in full: the delivery had its chance to copy.
        yield* app.call("voice-release", "00000000-0000-4000-8000-000000000000");
        assert.equal(mocks.clipboard, "before");
        app.system("unlock-screen");
        assert.equal(yield* Fiber.join(delivering), "copied");
        assert.equal(mocks.clipboard, "what was said");
        assert.notInclude(mocks.lines, "insert a");
      }),
    ),
  );

  it.effect("keeps the first box when the shortcut is pressed again before it is found", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const app = yield* start;
        yield* app.shortcut("joca.voice.global", key("f11", { ctrlKey: true, altKey: true }));
        const press = mocks.shortcuts.get("Control+Alt+F11")!;
        press();
        const asking = yield* app
          .call<Focus>("voice-focus", app.presses[0]!.sessionId)
          .pipe(Effect.forkChild({ startImmediately: true }));
        press();
        mocks.focus[0]!(box("first"));
        mocks.focus[1]!(box("second"));
        const focus = yield* Fiber.join(asking);
        assert.isNotNull(focus);
        // The press that only stopped gives its box back.
        yield* app.call("voice-release", app.presses[1]!.sessionId);
        yield* Effect.promise(() => vi.waitFor(() => assert.include(mocks.lines, "forget second")));
        assert.notInclude(mocks.lines, "forget first");
      }),
    ),
  );

  it.effect("lets go of Esc when the page that reserved it reloads", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const app = yield* start;
        yield* app.shortcut("joca.voice.global", key("f11", { ctrlKey: true, altKey: true }));
        yield* app.shortcut("joca.capture.cancel", key("escape"));
        assert.isTrue(mocks.shortcuts.has("Esc"));
        app.reload();
        assert.deepEqual([...mocks.shortcuts.keys()], ["Control+Alt+F11"]);
      }),
    ),
  );
});
