import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { EnvironmentAuthorizationError } from "./auth.ts";
import { JocaVoiceShortcutAnswer, JocaVoiceShortcutAsks } from "./jocaAtalhoDaVoz.ts";
import {
  JocaPersonSettingsError,
  JocaPersonSettingsPutInput,
  JocaPersonSettingsPutResult,
} from "./jocaPreferencias.ts";

export const methods = {
  jocaPersonSettingsPut: "joca.personSettingsPut",
  jocaVoiceShortcutFollow: "joca.voiceShortcutFollow",
  jocaVoiceShortcutAnswer: "joca.voiceShortcutAnswer",
} as const;

export const rpcs = [
  Rpc.make(methods.jocaPersonSettingsPut, {
    payload: JocaPersonSettingsPutInput,
    success: JocaPersonSettingsPutResult,
    error: Schema.Union([JocaPersonSettingsError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(methods.jocaVoiceShortcutFollow, {
    payload: Schema.Struct({}),
    success: JocaVoiceShortcutAsks,
    error: EnvironmentAuthorizationError,
    stream: true,
  }),
  Rpc.make(methods.jocaVoiceShortcutAnswer, {
    payload: JocaVoiceShortcutAnswer,
    success: Schema.Struct({}),
    error: EnvironmentAuthorizationError,
  }),
] as const;
