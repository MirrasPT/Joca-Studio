import { AuthOrchestrationOperateScope, AuthSettingsWriteScope } from "./auth.ts";
import { methods } from "./jocaTradutorRpc.ts";

export const serverScopes = {} as const;
export const clientScopes = {
  [methods.jocaRequestPrepare]: AuthOrchestrationOperateScope,
  [methods.jocaRequestCorrect]: AuthOrchestrationOperateScope,
  [methods.jocaTranslatorRead]: AuthOrchestrationOperateScope,
  [methods.jocaTranslatorSet]: AuthSettingsWriteScope,
  [methods.jocaRequestSendAsIs]: AuthOrchestrationOperateScope,
  [methods.jocaTermsSeen]: AuthOrchestrationOperateScope,
  [methods.jocaCorrections]: AuthOrchestrationOperateScope,
  [methods.jocaCorrectionForget]: AuthSettingsWriteScope,
} as const;
export const aggregates = {
  [methods.jocaRequestPrepare]: "translator",
  [methods.jocaRequestCorrect]: "translator",
  [methods.jocaTranslatorRead]: "translator",
  [methods.jocaTranslatorSet]: "translator",
  [methods.jocaRequestSendAsIs]: "translator",
  [methods.jocaTermsSeen]: "translator",
  [methods.jocaCorrections]: "translator",
  [methods.jocaCorrectionForget]: "translator",
} as const;
