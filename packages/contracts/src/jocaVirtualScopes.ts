import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
} from "./auth.ts";
import { methods } from "./jocaVirtualRpc.ts";

export const serverScopes = {
  [methods.jocaVirtualStatus]: AuthOrchestrationReadScope,
  [methods.jocaVirtualSession]: AuthOrchestrationOperateScope,
  // A screen shows logged-in accounts: looking takes the same right as acting.
  [methods.jocaVirtualScreen]: AuthOrchestrationOperateScope,
  [methods.jocaVirtualInput]: AuthOrchestrationOperateScope,
} as const;

export const clientScopes = {
  [methods.jocaVirtualComputer]: AuthSettingsWriteScope,
  [methods.jocaVirtualShares]: AuthSettingsWriteScope,
} as const;

export const aggregates = {
  [methods.jocaVirtualStatus]: "virtual",
  [methods.jocaVirtualComputer]: "virtual",
  [methods.jocaVirtualShares]: "virtual",
  [methods.jocaVirtualSession]: "virtual",
  [methods.jocaVirtualScreen]: "virtual",
  [methods.jocaVirtualInput]: "virtual",
} as const;
