/**
 * «Stop everything», pressed on an assistant's own machine, also stops what it does on this one.
 * Registered in a module, like `politica.ts`: the links to other machines are built after the
 * permissions.
 */
import type { AssistantId, EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

/** null: that machine did not say. */
export type ParouLonge = (
  casa: EnvironmentId,
  assistantId: AssistantId,
) => Effect.Effect<boolean | null>;

let perguntar: ParouLonge | undefined;

export const definirParouLonge = (novo: ParouLonge | undefined): void => {
  perguntar = novo;
};

export const parouLonge: ParouLonge = (casa, assistantId) =>
  perguntar?.(casa, assistantId) ?? Effect.succeed(null);
