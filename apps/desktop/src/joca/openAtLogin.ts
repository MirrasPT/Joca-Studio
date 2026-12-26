// Joca Studio T3 — C14: abrir a app no arranque do sistema.
// Liga-se pela definição `openAtLogin` do `desktop-settings.json` (desligada por omissão), que o
// interruptor das Definições → Acerca de grava pela ponte `jocaDesktop` (IPC abaixo).
// Sem a chave no ficheiro não toca nos itens de arranque do sistema; `false` remove o item.
import * as Effect from "effect/Effect";
import * as Electron from "electron";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeIpcMethod } from "../ipc/DesktopIpc.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import type { DesktopSettings } from "../settings/DesktopAppSettings.ts";
import {
  JOCA_GET_OPEN_AT_LOGIN_CHANNEL,
  JOCA_SET_OPEN_AT_LOGIN_CHANNEL,
} from "./openAtLoginChannel.ts";

const supportsLoginItems = (platform: NodeJS.Platform) =>
  platform === "darwin" || platform === "win32";

// Electron só suporta itens de arranque em macOS e Windows; em dev registaria o binário do Electron.
export const applyOpenAtLogin = (input: {
  readonly settings: DesktopSettings;
  readonly platform: NodeJS.Platform;
  readonly isDevelopment: boolean;
}) =>
  input.settings.openAtLogin === undefined ||
  input.isDevelopment ||
  !supportsLoginItems(input.platform)
    ? Effect.void
    : Effect.sync(() =>
        Electron.app.setLoginItemSettings({ openAtLogin: input.settings.openAtLogin === true }),
      ).pipe(
        Effect.catchCause((cause) => Effect.logWarning("Could not update the login item.", cause)),
      );

/** Estado do interruptor: `supported` é falso no Linux, onde a Electron não tem itens de arranque. */
export const getOpenAtLogin = makeIpcMethod({
  channel: JOCA_GET_OPEN_AT_LOGIN_CHANNEL,
  payload: Schema.Void,
  result: Schema.Struct({ enabled: Schema.Boolean, supported: Schema.Boolean }),
  handler: Effect.fn("joca.openAtLogin.get")(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const appSettings = yield* DesktopAppSettings.DesktopAppSettings;
    return {
      enabled: (yield* appSettings.get).openAtLogin === true,
      supported: supportsLoginItems(environment.platform),
    };
  }),
});

/** Grava no `desktop-settings.json` e aplica logo ao sistema, sem esperar pelo próximo arranque. */
export const setOpenAtLogin = makeIpcMethod({
  channel: JOCA_SET_OPEN_AT_LOGIN_CHANNEL,
  payload: Schema.Boolean,
  result: Schema.Void,
  handler: Effect.fn("joca.openAtLogin.set")(function* (enabled) {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const appSettings = yield* DesktopAppSettings.DesktopAppSettings;
    const persist = appSettings.setOpenAtLogin;
    if (persist === undefined) return;
    const change = yield* persist(enabled);
    yield* applyOpenAtLogin({
      settings: change.settings,
      platform: environment.platform,
      isDevelopment: environment.isDevelopment,
    });
  }),
});
