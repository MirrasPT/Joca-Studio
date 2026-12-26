import type { JocaAudioWritten } from "@t3tools/contracts";

import { resolveTranscriptCommit } from "../voice-input/controller.ts";

export interface TypedDraft {
  readonly text: string;
  readonly selection: { readonly start: number; readonly end: number };
}

/** The draft as it was at Send, split where the dictated words go. */
export function jocaAudioWritten(
  started: TypedDraft,
  sent: TypedDraft,
  locale: string,
): JocaAudioWritten | undefined {
  if (!sent.text.trim()) return undefined;
  const placed = (word: string) => {
    const owner = { ownerKey: "" };
    const result = resolveTranscriptCommit(
      { ...owner, ...started },
      { ...owner, ...sent },
      word,
      locale,
    );
    return result.kind === "commit" ? result.text : "";
  };
  // Two stand-ins for the words: the texts part exactly where they go.
  const [one, other] = [placed("a"), placed("b")];
  let at = 0;
  while (at < one.length && one[at] === other[at]) at += 1;
  return { before: one.slice(0, at), after: one.slice(at + 1) };
}

/**
 * Whether the box already opens with this text, on lines of its own. Only asked after a restart:
 * a "sim" inside "simples" is another word, and must still come back.
 */
export const jocaAudioAlreadyBack = (box: string, text: string): boolean =>
  `${box}\n`.startsWith(`${text}\n`);

/** What was typed after Send, or null when the draft was changed in another way. */
export const typedSince = (sent: string, now: string): string | null =>
  now.startsWith(sent) ? now.slice(sent.length) : null;
