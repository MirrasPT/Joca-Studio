import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  JocaBudgetSetInput,
  JocaBudgetSetResult,
  JocaSpendError,
  JocaSpendSummary,
  JocaSpendSummaryInput,
} from "./jocaGasto.ts";

export const methods = {
  jocaSpendSummary: "joca.spendSummary",
  jocaBudgetSet: "joca.budgetSet",
} as const;

const error = Schema.Union([JocaSpendError, EnvironmentAuthorizationError]);

export const rpcs = [
  Rpc.make(methods.jocaSpendSummary, {
    payload: JocaSpendSummaryInput,
    success: JocaSpendSummary,
    error,
  }),
  Rpc.make(methods.jocaBudgetSet, {
    payload: JocaBudgetSetInput,
    success: JocaBudgetSetResult,
    error,
  }),
] as const;
