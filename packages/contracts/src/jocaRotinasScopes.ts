import { AuthOrchestrationOperateScope } from "./auth.ts";
import { methods } from "./jocaRotinasRpc.ts";

export const serverScopes = {} as const;

export const clientScopes = {
  [methods.jocaRoutineMissedDecide]: AuthOrchestrationOperateScope,
} as const;

export const aggregates = { [methods.jocaRoutineMissedDecide]: "rotinas" } as const;
