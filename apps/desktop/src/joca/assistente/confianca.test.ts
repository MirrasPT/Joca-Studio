import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { assert, it } from "@effect/vitest";
import { afterEach, vi } from "vite-plus/test";

vi.mock("electron", () => ({}));

import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as DesktopIpc from "../../ipc/DesktopIpc.ts";
import { setAssistantWebContents } from "./registo.ts";

afterEach(() => setAssistantWebContents(undefined));

it.effect("the desktop IPC also answers the assistant window's top frame", () =>
  Effect.gen(function* () {
    const mainFrame = {};
    const assistantFrame = {};
    const invoke = new Map<string, DesktopIpc.DesktopIpcHandleListener>();
    const ipc = yield* DesktopIpc.DesktopIpc.pipe(
      Effect.provide(
        DesktopIpc.layer({
          removeHandler: (channel) => void invoke.delete(channel),
          handle: (channel, listener) => void invoke.set(channel, listener),
          removeAllListeners: () => undefined,
          on: () => undefined,
        }).pipe(
          Layer.provide(
            Layer.mock(ElectronWindow.ElectronWindow, {
              main: Effect.succeedSome({
                webContents: { id: 1, mainFrame },
              } as unknown as Electron.BrowserWindow),
            }),
          ),
        ),
      ),
    );
    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: "token",
        payload: Schema.Void,
        result: Schema.String,
        handler: () => Effect.succeed("secret"),
      }),
    );
    const ask = (sender: DesktopIpc.DesktopIpcInvokeEvent) =>
      Effect.promise(() =>
        Promise.resolve(invoke.get("token")!(sender, undefined)).catch(() => "rejected"),
      );
    const assistant = { sender: { id: 3 }, senderFrame: assistantFrame };

    const beforeOpening = yield* ask(assistant);
    setAssistantWebContents({ id: 3, mainFrame: assistantFrame, isDestroyed: () => false });
    const results = {
      beforeOpening,
      main: yield* ask({ sender: { id: 1 }, senderFrame: mainFrame }),
      assistant: yield* ask(assistant),
      assistantSubframe: yield* ask({ sender: { id: 3 }, senderFrame: {} }),
      previewGuest: yield* ask({ sender: { id: 2 }, senderFrame: {} }),
    };
    setAssistantWebContents(undefined);

    assert.deepEqual(
      { ...results, afterClosing: yield* ask(assistant) },
      {
        beforeOpening: "rejected",
        main: "secret",
        assistant: "secret",
        assistantSubframe: "rejected",
        previewGuest: "rejected",
        afterClosing: "rejected",
      },
    );
  }),
);
