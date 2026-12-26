// oxlint-disable effecttsgo/node-builtin-import -- `osascript`/`powershell.exe` também correm no `will-quit` e nos eventos da janela, fora de qualquer fibra.
// oxlint-disable effecttsgo/global-timers -- O prazo de 15 min retoma a partir de um callback, fora de qualquer fibra.
// oxlint-disable effecttsgo/global-console -- As falhas registam-se também no `will-quit`, quando o runtime já pode ter parado.
// oxlint-disable effecttsgo/global-date -- A hora da última pausa vai para as Definições.
// Joca Studio — VOZ-PAUSA: pausa o que está a tocar no aparelho enquanto se grava voz e retoma só
// o que pausou (Windows: GSMTC por PowerShell; macOS: Spotify, Música, Chrome e Safari por JXA).
// Responde logo, sem esperar pela pausa. Um dono por janela; sai no fecho, recarga ou morte da
// janela, no `will-quit` e aos 15 min. Os avisos levam só códigos, nunca títulos nem páginas.
import * as NodeChildProcess from "node:child_process";

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import { makeIpcMethod } from "../../ipc/DesktopIpc.ts";
import { type ControloPausa, criarControloPausa } from "./controlo.ts";
import { type ExecutarOsascript, pausarNoMac } from "./mac.ts";
import {
  JOCA_READ_VOICE_PAUSE_STATUS_CHANNEL,
  JOCA_SET_VOICE_PAUSE_MEDIA_CHANNEL,
} from "./pausarSomChannel.ts";
import { PS_PAUSAR_E_ESPERAR } from "./scripts.ts";
import type { VoicePauseStatus } from "./tipos.ts";
import { type LancarPowershell, pausarNoWindows, type Relogio } from "./windows.ts";

const PRAZO_MAXIMO_MS = 15 * 60_000;

const executarOsascript: ExecutarOsascript = (script, timeoutMs) =>
  new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", script],
      { timeout: timeoutMs },
      (error, stdout) => (error ? reject(error) : resolve(String(stdout))),
    );
  });

const lancarPowershell: LancarPowershell = () =>
  NodeChildProcess.spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      PS_PAUSAR_E_ESPERAR,
    ],
    { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] },
  );

const agendar: Relogio = (ms, fn) => {
  const relogio = setTimeout(fn, ms);
  return () => clearTimeout(relogio);
};

const codigoDe = (erro: unknown): string =>
  erro instanceof Error
    ? ((erro as { code?: unknown }).code?.toString() ?? erro.message)
    : String(erro);

let ultimaPausa: VoicePauseStatus["apps"] = [];
let controlo: ControloPausa | undefined;
const vigiados = new Set<number>();

const controloPara = (platform: "win32" | "darwin"): ControloPausa => {
  if (controlo) return controlo;
  const criado = criarControloPausa({
    pausar:
      platform === "win32"
        ? () => pausarNoWindows(lancarPowershell, agendar)
        : () => pausarNoMac(executarOsascript),
    agendar,
    prazoMaximoMs: PRAZO_MAXIMO_MS,
    avisar: (motivo, erro) =>
      console.warn(`[joca:pausarSom] ${motivo}${erro === undefined ? "" : `: ${codigoDe(erro)}`}`),
    aoPausar: (pausa) => {
      const at = new Date().toISOString();
      ultimaPausa = pausa.apps.map(({ app, state }) => ({ app, state, at }));
      for (const { app, state } of pausa.apps)
        if (state !== "ok" && state !== "not-running" && state !== "not-installed")
          console.warn(`[joca:pausarSom] ${app}: ${state}`);
    },
  });
  Electron.app.on("will-quit", () => criado.largarTodos("quit"));
  controlo = criado;
  return criado;
};

/** O dono sai quando a janela fecha, recarrega ou o renderer morre. */
const vigiar = (dono: number, alvo: ControloPausa): void => {
  if (vigiados.has(dono)) return;
  const sender = Electron.webContents.fromId(dono);
  if (!sender || sender.isDestroyed()) return;
  vigiados.add(dono);
  const soltar = (motivo: string) => {
    vigiados.delete(dono);
    sender.removeListener("did-navigate", aoNavegar);
    sender.removeListener("render-process-gone", aoMorrer);
    sender.removeListener("destroyed", aoFechar);
    alvo.largarDono(dono, motivo);
  };
  const aoNavegar = () => soltar("reload");
  const aoMorrer = () => soltar("renderer gone");
  const aoFechar = () => soltar("window closed");
  sender.once("did-navigate", aoNavegar);
  sender.once("render-process-gone", aoMorrer);
  sender.once("destroyed", aoFechar);
};

export const setVoicePauseMedia = makeIpcMethod({
  channel: JOCA_SET_VOICE_PAUSE_MEDIA_CHANNEL,
  payload: Schema.Boolean,
  result: Schema.Struct({ supported: Schema.Boolean }),
  handler: Effect.fn("joca.voz.setVoicePauseMedia")(function* (active, event) {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const platform = environment.platform;
    if (platform !== "win32" && platform !== "darwin") return { supported: false };
    if (event) {
      const alvo = controloPara(platform);
      if (active) vigiar(event.sender.id, alvo);
      alvo.pedir(event.sender.id, active);
    }
    return { supported: true };
  }),
});

const VoicePauseApp = Schema.Literals(["windows", "spotify", "music", "chrome", "safari"]);
const VoicePauseAppState = Schema.Literals([
  "ok",
  "not-running",
  "not-installed",
  "no-automation",
  "no-javascript",
  "timeout",
  "failed",
]);

export const readVoicePauseStatus = makeIpcMethod({
  channel: JOCA_READ_VOICE_PAUSE_STATUS_CHANNEL,
  payload: Schema.Void,
  result: Schema.Struct({
    supported: Schema.Boolean,
    platform: Schema.Literals(["win32", "darwin", "other"]),
    apps: Schema.Array(
      Schema.Struct({ app: VoicePauseApp, state: VoicePauseAppState, at: Schema.String }),
    ),
  }),
  handler: Effect.fn("joca.voz.readVoicePauseStatus")(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const platform =
      environment.platform === "win32" || environment.platform === "darwin"
        ? environment.platform
        : "other";
    const status: VoicePauseStatus = {
      supported: platform !== "other",
      platform,
      apps: ultimaPausa,
    };
    return status;
  }),
});
