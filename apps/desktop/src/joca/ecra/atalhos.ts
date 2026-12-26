/** What the two screen recording shortcuts do in the main process. No Electron, to be tested. */
import type { JocaShortcutFired } from "@t3tools/contracts";

export function criarAtalhosDoEcra(input: {
  /** The recording going on, if there is one. */
  readonly ativa: () => {
    readonly sessionId: string;
    readonly tracker: { readonly mark: () => void };
  } | null;
  /** Brings the app to the front: that is where the choice and the review are. */
  readonly revelar: () => void;
}) {
  let aAcabar: string | null = null;
  return {
    aoAtalho: ({ command, phase }: Pick<JocaShortcutFired, "command" | "phase">): void => {
      // Letting go, or the keys being changed while held, never starts or ends anything.
      if (phase !== "down") return;
      const ativa = input.ativa();
      if (command === "joca.screen.mark") ativa?.tracker.mark();
      else if (command === "joca.screen.record") {
        // Coming to the front now would end up in the video: the page stops first.
        if (ativa) aAcabar = ativa.sessionId;
        else input.revelar();
      }
    },
    acabou: (sessionId: string): void => {
      if (aAcabar !== sessionId) return;
      aAcabar = null;
      input.revelar();
    },
  };
}
