import type { TurnTokenUsage } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import type { ModelAccount } from "./modelAccount.ts";

/** What one text generation used, as its provider reports it. `inputTokens` includes the cached ones. */
export type TextGenerationUse = Pick<
  TurnTokenUsage,
  "inputTokens" | "outputTokens" | "cachedInputTokens" | "costUsd" | "account"
>;

/** Runners report here what a generation used, or `null` once they know the provider charged nothing. */
export const TextGenerationMeter = Context.Reference<(use: TextGenerationUse | null) => void>(
  "t3/provider-core/server/textGenerationMeter",
  { defaultValue: () => () => undefined },
);

/**
 * Runners that only learn what pays for the model once connected ask here before sending anything.
 * False: the monthly cap leaves no room, so nothing may be sent.
 */
export const TextGenerationGate = Context.Reference<
  (account: ModelAccount | undefined) => Effect.Effect<boolean>
>("t3/provider-core/server/textGenerationGate", {
  defaultValue: () => () => Effect.succeed(true),
});
