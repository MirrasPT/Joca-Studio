import { AuthOrchestrationReadScope, AuthSettingsWriteScope } from "./auth.ts";
import { methods } from "./jocaGastoRpc.ts";

export const serverScopes = {
  [methods.jocaSpendSummary]: AuthOrchestrationReadScope,
} as const;

export const clientScopes = {
  [methods.jocaBudgetSet]: AuthSettingsWriteScope,
} as const;

export const aggregates = {
  [methods.jocaSpendSummary]: "spend",
  [methods.jocaBudgetSet]: "spend",
} as const;
