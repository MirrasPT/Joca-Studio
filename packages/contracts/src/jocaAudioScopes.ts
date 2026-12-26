import { AuthOrchestrationOperateScope } from "./auth.ts";
import { methods } from "./jocaAudioRpc.ts";

export const serverScopes = {} as const;

/** Every audio holds words the person has not sent yet, so reading a chat is not enough. */
export const clientScopes = {
  [methods.jocaAudioSubscribe]: AuthOrchestrationOperateScope,
  [methods.jocaAudioGet]: AuthOrchestrationOperateScope,
  [methods.jocaAudioEnqueue]: AuthOrchestrationOperateScope,
  [methods.jocaAudioRead]: AuthOrchestrationOperateScope,
  [methods.jocaAudioAction]: AuthOrchestrationOperateScope,
  [methods.jocaAudioPost]: AuthOrchestrationOperateScope,
} as const;

export const aggregates = {
  [methods.jocaAudioEnqueue]: "audio",
  [methods.jocaAudioSubscribe]: "audio",
  [methods.jocaAudioGet]: "audio",
  [methods.jocaAudioRead]: "audio",
  [methods.jocaAudioAction]: "audio",
  [methods.jocaAudioPost]: "audio",
} as const;
