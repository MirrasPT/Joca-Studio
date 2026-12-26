// oxlint-disable effecttsgo/node-builtin-import -- `osascript` também corre no `will-quit` e nos eventos da janela, fora de qualquer fibra.
// oxlint-disable effecttsgo/global-timers -- O relógio de segurança repõe o som a partir de um callback, fora de qualquer fibra.
// oxlint-disable effecttsgo/global-console -- As falhas do `osascript` registam-se também no `will-quit`, quando o runtime já pode ter parado.
// Joca Studio — U2: silencia o som do sistema enquanto se grava voz e repõe-o no fim (pedido do
// dono, 17 nov). Só macOS (`osascript`, «set volume output muted»); noutros sistemas responde
// `supported: false`. Só repõe o que ele próprio silenciou: se o som já estava sem som, não toca.
// Nada fica silenciado sem dono: repõe ao fechar a app, quando a janela que pediu recarrega ou
// morre, e ao fim de MAX_MUTED_MS sem pedido para repor.
import * as NodeChildProcess from "node:child_process";

import * as Effect from "effect/Effect";
import * as Electron from "electron";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeIpcMethod } from "../ipc/DesktopIpc.ts";
import { JOCA_SET_SYSTEM_AUDIO_MUTED_CHANNEL } from "./systemAudioChannel.ts";

const OSASCRIPT = "/usr/bin/osascript";
const OSASCRIPT_TIMEOUT_MS = 3_000;
const MAX_MUTED_MS = 15 * 60_000;

let mutedByUs = false;
let safetyTimer: ReturnType<typeof setTimeout> | undefined;
let quitHookInstalled = false;

const osascript = (script: string) =>
  new Promise<string>((resolve, reject) => {
    NodeChildProcess.execFile(
      OSASCRIPT,
      ["-e", script],
      { timeout: OSASCRIPT_TIMEOUT_MS },
      (error, stdout) => (error ? reject(error) : resolve(stdout.trim())),
    );
  });

function restoreSync(reason: string): void {
  if (!mutedByUs) return;
  mutedByUs = false;
  clearTimeout(safetyTimer);
  try {
    NodeChildProcess.execFileSync(OSASCRIPT, ["-e", "set volume output muted false"], {
      timeout: OSASCRIPT_TIMEOUT_MS,
    });
  } catch (error) {
    console.warn(`[joca:systemAudio] could not restore system audio (${reason})`, error);
  }
}

async function mute(sender: Electron.WebContents | undefined): Promise<boolean> {
  if (mutedByUs) return true;
  // «missing value» quando a saída não tem mute (alguns HDMI): não se mexe.
  if ((await osascript("output muted of (get volume settings)")) !== "false") return false;
  await osascript("set volume output muted true");
  mutedByUs = true;
  clearTimeout(safetyTimer);
  safetyTimer = setTimeout(() => restoreSync("timeout"), MAX_MUTED_MS);
  if (!quitHookInstalled) {
    quitHookInstalled = true;
    Electron.app.on("will-quit", () => restoreSync("quit"));
  }
  if (sender && !sender.isDestroyed()) {
    sender.once("did-navigate", () => restoreSync("reload"));
    sender.once("render-process-gone", () => restoreSync("renderer gone"));
    sender.once("destroyed", () => restoreSync("window closed"));
  }
  return true;
}

async function unmute(): Promise<void> {
  if (!mutedByUs) return;
  mutedByUs = false;
  clearTimeout(safetyTimer);
  await osascript("set volume output muted false");
}

export const setSystemAudioMuted = makeIpcMethod({
  channel: JOCA_SET_SYSTEM_AUDIO_MUTED_CHANNEL,
  payload: Schema.Boolean,
  result: Schema.Struct({ supported: Schema.Boolean, muted: Schema.Boolean }),
  handler: Effect.fn("joca.voz.setSystemAudioMuted")(function* (muted, event) {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    if (environment.platform !== "darwin") return { supported: false, muted: false };
    const sender = event ? Electron.webContents.fromId(event.sender.id) : undefined;
    const outcome = yield* Effect.promise(async () => {
      try {
        if (muted) return { muted: await mute(sender), error: undefined };
        await unmute();
        return { muted: false, error: undefined };
      } catch (error) {
        return { muted: mutedByUs, error };
      }
    });
    if (outcome.error !== undefined)
      yield* Effect.logWarning("Could not change the system audio mute.", outcome.error);
    return { supported: true, muted: outcome.muted };
  }),
});
