import { jocaTermKey, JocaTranslatorTerm } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

export interface JocaTermDraft {
  readonly said: string;
  readonly term: string;
  readonly meaning: string;
}
export const EMPTY_TERM: JocaTermDraft = { said: "", term: "", meaning: "" };

const isTerm = Schema.is(JocaTranslatorTerm);
/** What was typed as a term, or `null` while it cannot be one. */
export function termOfDraft(draft: JocaTermDraft): JocaTranslatorTerm | null {
  const [said, term, meaning] = [draft.said, draft.term, draft.meaning].map((text) =>
    text.replace(/\s+/g, " ").trim(),
  );
  const made = { said, term, ...(meaning ? { meaning } : {}) };
  return isTerm(made) ? made : null;
}

/** The list with `term`: where `editing` was, over one said the same way, or first when it is new. */
export function withTerm(
  terms: ReadonlyArray<JocaTranslatorTerm>,
  term: JocaTranslatorTerm,
  editing: string | null = null,
): ReadonlyArray<JocaTranslatorTerm> {
  const key = jocaTermKey(term.said);
  const place = editing === null ? key : jocaTermKey(editing);
  const others = terms.filter(({ said }) => jocaTermKey(said) !== key || key === place);
  const at = others.findIndex(({ said }) => jocaTermKey(said) === place);
  return at < 0 ? [term, ...others] : others.with(at, term);
}

export const withoutTerm = (terms: ReadonlyArray<JocaTranslatorTerm>, said: string) =>
  terms.filter((term) => jocaTermKey(term.said) !== jocaTermKey(said));
