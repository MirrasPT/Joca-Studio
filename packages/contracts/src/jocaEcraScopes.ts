import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "./auth.ts";
import { methods } from "./jocaEcraRpc.ts";

export const serverScopes = {
  [methods.jocaScreenGet]: AuthOrchestrationReadScope,
  [methods.jocaScreenList]: AuthOrchestrationReadScope,
  [methods.jocaScreenStatus]: AuthOrchestrationReadScope,
} as const;

export const clientScopes = {
  [methods.jocaScreenPrepare]: AuthOrchestrationOperateScope,
  [methods.jocaScreenDelete]: AuthOrchestrationOperateScope,
  [methods.jocaScreenTranscribe]: AuthOrchestrationOperateScope,
  [methods.jocaScreenCancel]: AuthOrchestrationOperateScope,
  [methods.jocaScreenVideoTool]: AuthOrchestrationOperateScope,
} as const;

export const aggregates = {
  [methods.jocaScreenPrepare]: "ecra",
  [methods.jocaScreenGet]: "ecra",
  [methods.jocaScreenList]: "ecra",
  [methods.jocaScreenDelete]: "ecra",
  [methods.jocaScreenStatus]: "ecra",
  [methods.jocaScreenTranscribe]: "ecra",
  [methods.jocaScreenCancel]: "ecra",
  [methods.jocaScreenVideoTool]: "ecra",
} as const;
