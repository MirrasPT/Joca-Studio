import * as Schema from "effect/Schema";

/** Why a request went out untranslated: the chosen model is not on this machine, or no usable answer. */
export const JocaTranslationProblem = Schema.Literals(["model", "unavailable"]);
export type JocaTranslationProblem = typeof JocaTranslationProblem.Type;
