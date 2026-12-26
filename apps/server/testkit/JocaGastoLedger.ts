import type { JocaNotice, JocaUsageRecordInput } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as JocaAvisos from "../src/joca/assistente/rotinas/avisos/JocaAvisos.ts";
import type { AvisoNovo } from "../src/joca/assistente/rotinas/tipos.ts";
import * as JocaGasto from "../src/joca/gasto/JocaGasto.ts";
import * as UsageService from "../src/usage/UsageService.ts";

/** A spend ledger without a cap that only keeps what it is told, for tests about something else. */
export const layerLedger = (uses: Array<JocaUsageRecordInput> = []) => {
  const keep = (use: JocaUsageRecordInput) =>
    Effect.sync(() => {
      uses.push(use);
      return { recorded: true, event: null };
    });
  return Layer.succeed(JocaGasto.JocaGasto, {
    recordUsage: keep,
    record: (use) => Effect.asVoid(keep(use)),
    reserveBudget: ({ reservationId }) =>
      Effect.succeed({ allowed: true, reservationId, enforced: false }),
    commitReservation: (_reservationId, use) => keep(use),
    releaseReservation: () => Effect.void,
  } as Partial<JocaGasto.JocaGasto["Service"]> as JocaGasto.JocaGasto["Service"]);
};

/** List prices per million tokens, in dollars, instead of the public list the server downloads. */
export const layerPrices = (
  prices: Readonly<Record<string, { readonly input: number; readonly output: number }>> = {},
) =>
  Layer.succeed(UsageService.UsageService, {
    priceTokens: (model, { inputTokens = 0, outputTokens = 0 }) =>
      Effect.sync(() => {
        const price = prices[model];
        return price === undefined
          ? null
          : BigInt(Math.ceil(inputTokens * price.input + outputTokens * price.output));
      }),
  } as Partial<UsageService.UsageService["Service"]> as UsageService.UsageService["Service"]);

/** The server's own ledger over the test's database and settings. `notices` gets what it tells the person. */
export const layerRealLedger = (
  options: {
    readonly notices?: Array<AvisoNovo>;
    readonly prices?: Parameters<typeof layerPrices>[0];
  } = {},
) =>
  JocaGasto.layer.pipe(
    Layer.provide(
      Layer.merge(
        Layer.succeed(JocaAvisos.JocaAvisos, {
          criar: (notice) =>
            Effect.sync(() => {
              options.notices?.push(notice);
              return {} as JocaNotice;
            }),
        } as Partial<JocaAvisos.JocaAvisos["Service"]> as JocaAvisos.JocaAvisos["Service"]),
        layerPrices(options.prices),
      ),
    ),
  );
