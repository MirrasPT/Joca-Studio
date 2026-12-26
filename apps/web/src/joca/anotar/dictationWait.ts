// JOCA: U5 — «Add to chat» com uma nota a ditar espera pelo ditado (decisão do dono), com prazo (Lei 1).

import {
  voiceInputBlocksSubmission,
  type VoiceInputState,
} from "@t3tools/client-runtime/voice-input";

// The longest answer the voice flow already waits for: cloud transcription
// (packages/client-runtime/src/voice-input/environment.ts:143).
export const DICTATION_SUBMIT_TIMEOUT_MS = 130_000;

export type DictationOutcome =
  | { readonly kind: "done" }
  | { readonly kind: "failed"; readonly error: string }
  | { readonly kind: "timeout" }
  | { readonly kind: "cancelled" };

interface NoteDictation {
  readonly state: VoiceInputState;
  readonly stop: () => unknown;
}

/** The notes of one layer report their dictation here; sending waits until none is busy. */
export function createDictationBoard() {
  const notes = new Map<string, NoteDictation>();
  let waiting: {
    readonly ids: Set<string>;
    readonly stopped: Set<string>;
    error: string | null;
    readonly finish: (outcome: DictationOutcome) => void;
    readonly outcome: Promise<DictationOutcome>;
  } | null = null;

  const check = () => {
    if (!waiting) return;
    for (const id of waiting.ids) {
      const note = notes.get(id);
      if (note && voiceInputBlocksSubmission(note.state)) {
        // A note still preparing reaches recording later; it is stopped then.
        if (note.state.phase === "recording" && !waiting.stopped.has(id)) {
          waiting.stopped.add(id);
          void note.stop();
        }
        continue;
      }
      if (note?.state.phase === "error") waiting.error ??= note.state.error ?? "Dictation failed.";
      waiting.ids.delete(id);
    }
    if (waiting.ids.size > 0) return;
    waiting.finish(
      waiting.error === null ? { kind: "done" } : { kind: "failed", error: waiting.error },
    );
  };

  return {
    /** `null` when the note leaves the layer. */
    report(id: string, note: NoteDictation | null) {
      if (note) notes.set(id, note);
      else notes.delete(id);
      check();
    },
    /** Finishes every busy dictation and resolves once their text landed, failed, or the deadline passed. */
    wait(timeoutMs = DICTATION_SUBMIT_TIMEOUT_MS): Promise<DictationOutcome> {
      if (waiting) return waiting.outcome;
      const ids = new Set(
        Array.from(notes)
          .filter(([, note]) => voiceInputBlocksSubmission(note.state))
          .map(([id]) => id),
      );
      if (ids.size === 0) return Promise.resolve({ kind: "done" });
      let finish!: (outcome: DictationOutcome) => void;
      const outcome = new Promise<DictationOutcome>((resolve) => {
        const timer = setTimeout(() => finish({ kind: "timeout" }), timeoutMs);
        finish = (value) => {
          clearTimeout(timer);
          waiting = null;
          resolve(value);
        };
      });
      waiting = { ids, stopped: new Set(), error: null, finish, outcome };
      check();
      return outcome;
    },
    /** Escape while sending waits: the send is dropped and the notes keep their text (owner decision). */
    cancel() {
      waiting?.finish({ kind: "cancelled" });
    },
  };
}

export type DictationBoard = ReturnType<typeof createDictationBoard>;
