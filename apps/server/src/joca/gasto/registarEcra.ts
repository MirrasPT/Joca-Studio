import type { AssistantId, ThreadId } from "@t3tools/contracts";
import { calculateThirdPartyCost } from "@t3tools/shared/jocaGasto";
import * as Effect from "effect/Effect";

import { JocaGasto } from "./JocaGasto.ts";

export interface GastoDoEcraInput {
  /** Stable id per preparation attempt, e.g. `screen:${jobId}`. */
  readonly usageId: string;
  readonly via: "gemini" | "antigravity" | "local";
  readonly model: string;
  readonly durationMs?: number | undefined;
  readonly inputTokens?: number | undefined;
  readonly cachedInputTokens?: number | undefined;
  readonly outputTokens?: number | undefined;
  readonly images?: number | undefined;
  readonly assistantId?: AssistantId | undefined;
  readonly threadId?: ThreadId | undefined;
  readonly reservationId?: string | undefined;
}

/** Holds what the video model may cost; `allowed: false` keeps the preparation on the computer. */
export const reservarOrcamentoDoEcra = Effect.fn("JocaGasto.reservarOrcamentoDoEcra")(
  function* (input: {
    readonly reservationId: string;
    readonly model: string;
    readonly estimatedInputTokens: number;
    readonly estimatedOutputTokens?: number | undefined;
    readonly assistantId?: AssistantId | undefined;
  }) {
    const gasto = yield* JocaGasto;
    const priced = calculateThirdPartyCost("gemini", input.model, {
      inputTokens: input.estimatedInputTokens,
      outputTokens: input.estimatedOutputTokens ?? 1000,
    });
    return yield* gasto.reserveBudget({
      reservationId: input.reservationId,
      feature: "screen",
      // Upload, processing and analysis may take longer than the five minutes a call gets.
      ttlMs: 10 * 60 * 1000,
      // A model without a known price still holds one cent.
      estimatedMicros: priced?.micros ?? 10_000n,
      assistantId: input.assistantId,
    });
  },
);

/** Regista uma preparação de gravação de ecrã (Gemini pago à parte, Antigravity no plano, ou local grátis). */
export const registarGastoDoEcra = Effect.fn("JocaGasto.registarGastoDoEcra")(function* (
  input: GastoDoEcraInput,
) {
  const gasto = yield* JocaGasto;
  const billing = input.via === "local" ? "free" : input.via === "antigravity" ? "plan" : "paid";
  const record = {
    usageId: input.usageId,
    feature: "screen" as const,
    billing,
    provider: input.via,
    model: input.model,
    ...(input.assistantId === undefined ? {} : { assistantId: input.assistantId }),
    ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
    units: {
      ...(input.inputTokens === undefined ? {} : { inputTokens: input.inputTokens }),
      ...(input.cachedInputTokens === undefined
        ? {}
        : { cachedInputTokens: input.cachedInputTokens }),
      ...(input.outputTokens === undefined ? {} : { outputTokens: input.outputTokens }),
      ...(input.images === undefined ? {} : { images: input.images }),
      ...(input.durationMs === undefined ? {} : { durationMs: input.durationMs }),
    },
  } as const;
  const effect =
    input.reservationId !== undefined
      ? gasto.commitReservation(input.reservationId, record)
      : gasto.recordUsage(record);
  yield* effect.pipe(
    Effect.catchCause((cause) => Effect.logWarning("Could not record screen spend", { cause })),
  );
});
