import type { JocaSpendUnits, JocaUsageRecordInput } from "@t3tools/contracts";
import {
  TextGenerationGate,
  TextGenerationMeter,
} from "@t3tools/provider-core/server/textGenerationMeter";
import { accountBilling } from "@t3tools/shared/jocaGasto";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { JocaGasto } from "./JocaGasto.ts";

/** What is known before the call. */
export type Uso = Omit<
  JocaUsageRecordInput,
  "units" | "amountMicros" | "currency" | "estimated" | "provisional"
>;

/** What the call turned out to be; `billing` and `model` when only the answer says them. */
export type Medido = Pick<JocaUsageRecordInput, "units"> &
  Partial<
    Pick<JocaUsageRecordInput, "amountMicros" | "currency" | "estimated" | "billing" | "model">
  >;

/** The monthly cap leaves no room for this call. */
export class TetoAtingido extends Schema.TaggedError<TetoAtingido>()("TetoAtingido", {
  /** The person chose to go on without paying apart, rather than to stop. */
  fallbackToFree: Schema.Boolean,
}) {
  override get message() {
    return "This month’s spending cap leaves no room for this. Raise the cap, or pick a model that isn’t paid separately.";
  }
}

export interface Conta {
  /** For a call found to be paid apart only after opening: holds its cost, or fails at the cap. */
  readonly passarAPagar: Effect.Effect<void, TetoAtingido>;
  /**
   * What to record when the scope ends, however it ends. Say it before sending, since a provider
   * charges for what was cancelled halfway, and `null` once it is known that nothing was charged.
   */
  readonly anotar: (medido: Medido | null) => void;
}

/** One cent: what a call holds when nobody knows beforehand what it costs. */
export const RESERVA_MINIMA = 10_000n;

/** Opens the account of one call: holds its cost under the cap, and settles it with the scope. */
export const abrirConta = Effect.fn("JocaGasto.abrirConta")(function* (
  gasto: JocaGasto["Service"],
  uso: Uso,
  opcoes: { readonly estimado?: bigint; readonly ttlMs?: number } = {},
) {
  const { usageId, feature, assistantId, routineId } = uso;
  let paid = false;
  let medido: Medido | null = null;
  const reservar = Effect.suspend(() => {
    if (paid) return Effect.void;
    return gasto
      .reserveBudget({
        reservationId: usageId,
        feature,
        estimatedMicros: opcoes.estimado ?? RESERVA_MINIMA,
        assistantId,
        routineId,
        ttlMs: opcoes.ttlMs,
      })
      .pipe(
        Effect.catch((cause) =>
          // Without knowing what is left, spending more is the one thing not to do.
          Effect.logWarning("Could not check the monthly budget", { cause }).pipe(
            Effect.as({ allowed: false, fallbackToFree: true } as const),
          ),
        ),
        Effect.flatMap((reserva) => {
          if (!reserva.allowed) {
            return Effect.fail(new TetoAtingido({ fallbackToFree: reserva.fallbackToFree }));
          }
          paid = true;
          return Effect.void;
        }),
      );
  });
  return yield* Effect.acquireRelease(
    Effect.gen(function* () {
      if (uso.billing === "paid") yield* reservar;
      return {
        anotar: (value) => {
          medido = value;
        },
        passarAPagar: reservar,
      } satisfies Conta;
    }),
    () =>
      Effect.suspend(() =>
        medido !== null
          ? paid
            ? gasto.commitReservation(usageId, { ...uso, ...medido })
            : gasto.recordUsage({ ...uso, ...medido })
          : paid
            ? gasto.releaseReservation(usageId)
            : Effect.void,
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not record what a call cost", { usageId, cause }),
        ),
      ),
  );
});

/** One text generation in the ledger, with what its provider reports of it. */
export const medir = Effect.fn("JocaGasto.medir")(function* <A, E, R>(
  gasto: JocaGasto["Service"],
  uso: Uso,
  gerar: Effect.Effect<A, E, R>,
  units: JocaSpendUnits = {},
): Effect.fn.Return<A, E | TetoAtingido, R> {
  return yield* Effect.gen(function* () {
    const conta = yield* abrirConta(gasto, uso);
    conta.anotar({ units });
    let billing = uso.billing;
    let refused: TetoAtingido | undefined;
    let reported = false;
    return yield* gerar.pipe(
      Effect.provideService(TextGenerationGate, (account) => {
        billing = accountBilling(account, uso.billing);
        conta.anotar({ billing, units });
        if (billing !== "paid") return Effect.succeed(true);
        return conta.passarAPagar.pipe(
          Effect.as(true),
          Effect.catch((cause) =>
            Effect.sync(() => {
              refused = cause;
              conta.anotar(null);
              return false;
            }),
          ),
        );
      }),
      Effect.provideService(TextGenerationMeter, (use) => {
        reported = true;
        if (use === null) return conta.anotar(null);
        const { inputTokens, outputTokens, cachedInputTokens, costUsd, account } = use;
        conta.anotar({
          billing: accountBilling(account, billing),
          units: {
            ...units,
            ...(inputTokens === undefined ? {} : { inputTokens }),
            ...(outputTokens === undefined ? {} : { outputTokens }),
            ...(cachedInputTokens === undefined ? {} : { cachedInputTokens }),
          },
          ...(costUsd === undefined
            ? {}
            : { amountMicros: Math.round(costUsd * 1_000_000), currency: "USD" }),
        });
      }),
      // The runner fails in its own words; the caller needs to know it was the cap.
      Effect.mapError((cause) => refused ?? cause),
      Effect.tapError(() =>
        Effect.sync(() => {
          // A paid attempt that failed may have cost something; the others would only add noise.
          if (!reported && billing !== "paid") conta.anotar(null);
        }),
      ),
    );
  }).pipe(Effect.scoped);
});
