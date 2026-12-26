import { ClientSettingsSchema } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import { applyLanguage } from "../../i18n/messages.ts";
import { definirAcaoDeFecho } from "../../joca/avisos/fecho.ts";
import * as DesktopClientSettings from "../../settings/DesktopClientSettings.ts";
import * as DesktopSnapShot from "../../snapShot/DesktopSnapShot.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const getClientSettings = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GET_CLIENT_SETTINGS_CHANNEL,
  payload: Schema.Void,
  result: Schema.NullOr(ClientSettingsSchema),
  handler: Effect.fn("desktop.ipc.clientSettings.get")(function* () {
    const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
    return Option.getOrNull(yield* clientSettings.get);
  }),
});

export const setClientSettings = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SET_CLIENT_SETTINGS_CHANNEL,
  payload: Schema.Struct({
    settings: ClientSettingsSchema,
    changed: Schema.optional(Schema.Array(Schema.String)),
  }),
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.clientSettings.set")(function* ({ settings: sent, changed }) {
    const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
    const snapShot = yield* DesktopSnapShot.DesktopSnapShot;
    const settings = yield* clientSettings.set(sent, changed);
    const electronWindow = yield* ElectronWindow.ElectronWindow;
    yield* electronWindow.sendAll(IpcChannels.CLIENT_SETTINGS_CHANGED_CHANNEL);
    definirAcaoDeFecho(settings.jocaCloseAction);
    yield* snapShot.configure(settings);
    yield* applyLanguage(settings.language);
  }),
});
