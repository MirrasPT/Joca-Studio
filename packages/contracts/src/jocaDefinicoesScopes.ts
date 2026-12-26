import { AuthSettingsWriteScope } from "./auth.ts";
import { methods } from "./jocaDefinicoesRpc.ts";

export const serverScopes = {
  // Whoever follows is trusted to say which keys the computer has: a read permission is not enough.
  [methods.jocaVoiceShortcutFollow]: AuthSettingsWriteScope,
} as const;

export const clientScopes = {
  [methods.jocaPersonSettingsPut]: AuthSettingsWriteScope,
  [methods.jocaVoiceShortcutAnswer]: AuthSettingsWriteScope,
} as const;

export const aggregates = {
  [methods.jocaPersonSettingsPut]: "joca",
  [methods.jocaVoiceShortcutFollow]: "joca",
  [methods.jocaVoiceShortcutAnswer]: "joca",
} as const;
