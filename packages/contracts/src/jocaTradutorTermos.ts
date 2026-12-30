import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/** Two spellings with the same key are the same words. */
export const jocaTermKey = (text: string): string =>
  text.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");

export const JOCA_TERM_TEXT_MAX = 100;
export const JOCA_TERM_MEANING_MAX = 300;
export const JOCA_TERMS_MAX = 500;
export const JOCA_TRANSLATOR_INSTRUCTIONS_MAX = 2_000;

/** How the person says something, what it is called and, in their own words, what it means. */
export const JocaTranslatorTerm = Schema.Struct({
  said: TrimmedNonEmptyString.check(Schema.isMaxLength(JOCA_TERM_TEXT_MAX)),
  term: TrimmedNonEmptyString.check(Schema.isMaxLength(JOCA_TERM_TEXT_MAX)),
  meaning: Schema.optionalKey(
    TrimmedNonEmptyString.check(Schema.isMaxLength(JOCA_TERM_MEANING_MAX)),
  ),
});
export type JocaTranslatorTerm = typeof JocaTranslatorTerm.Type;

export const JocaTranslatorTerms = Schema.Array(JocaTranslatorTerm).check(
  Schema.isMaxLength(JOCA_TERMS_MAX),
  Schema.makeFilter(
    (terms) =>
      new Set(terms.map(({ said }) => jocaTermKey(said))).size === terms.length ||
      "Each `said` can appear only once.",
  ),
);
