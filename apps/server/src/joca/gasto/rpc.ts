import {
  type JocaBudgetSetInput,
  type JocaSpendSummaryInput,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as JocaGasto from "./JocaGasto.ts";

export const handlers = Effect.gen(function* () {
  const gasto = yield* JocaGasto.JocaGasto;
  return {
    [WS_METHODS.jocaSpendSummary]: (input: JocaSpendSummaryInput) => gasto.summary(input),
    [WS_METHODS.jocaBudgetSet]: (input: JocaBudgetSetInput) => gasto.setBudget(input),
  };
});

/** The server's one ledger is already in place under every area (`server.ts`). */
export const services = Layer.empty;
