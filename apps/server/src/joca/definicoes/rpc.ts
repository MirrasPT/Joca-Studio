import {
  type JocaPersonSettingsPutInput,
  type JocaVoiceShortcutAnswer,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as ServerSettings from "../../serverSettings.ts";
import * as JocaAtalhoGlobal from "./JocaAtalhoGlobal.ts";
import { putPersonEntries } from "./preferencias.ts";

export const handlers = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const globalShortcut = yield* JocaAtalhoGlobal.JocaAtalhoGlobal;
  return {
    [WS_METHODS.jocaPersonSettingsPut]: ({ entries }: JocaPersonSettingsPutInput) =>
      putPersonEntries(entries).pipe(
        Effect.provideService(ServerSettings.ServerSettingsService, settings),
      ),
    [WS_METHODS.jocaVoiceShortcutFollow]: () => globalShortcut.asks,
    [WS_METHODS.jocaVoiceShortcutAnswer]: (answer: JocaVoiceShortcutAnswer) =>
      globalShortcut.answer(answer).pipe(Effect.as({})),
  };
});

export const services = JocaAtalhoGlobal.layer;
