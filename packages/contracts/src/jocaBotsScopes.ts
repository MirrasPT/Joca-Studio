import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "./auth.ts";
import { methods } from "./jocaBotsRpc.ts";

export const serverScopes = {
  [methods.jocaBotsElsewhere]: AuthOrchestrationReadScope,
  [methods.jocaBotsHeldSubscribe]: AuthOrchestrationReadScope,
} as const;

export const clientScopes = { [methods.jocaBotPromote]: AuthOrchestrationOperateScope } as const;

export const aggregates = {
  [methods.jocaBotPromote]: "bots",
  [methods.jocaBotsHeldSubscribe]: "bots",
  [methods.jocaBotsElsewhere]: "bots",
} as const;
