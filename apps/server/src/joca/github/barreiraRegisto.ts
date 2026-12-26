/**
 * The second barrier, in Git itself: a `pre-push` hook in the Git settings of the agents' processes
 * asks this server about every branch a push is about to change. Registered in a module, like the
 * rule it serves (`regraRegisto.ts`): the runtime policy that hands it out is below the services.
 */
import type { ThreadId } from "@t3tools/contracts";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

export interface BarreiraDoGit {
  /** What the processes of this chat's agent get in their environment. */
  readonly ambiente: (threadId: ThreadId) => Record<string, Redacted.Redacted<string>>;
  /** Whether this chat's agent works with the hook, so what its text hides is seen there. */
  readonly vigia: (threadId: ThreadId) => Effect.Effect<boolean>;
  /** Why the hook does not run, for the person to see; null while it does. */
  readonly desligada: Effect.Effect<BarreiraDesligada | null>;
}

/** Since when Git runs hooks named in its settings. */
export const GIT_COM_GANCHOS = "2.54";

export interface BarreiraDesligada {
  /** The Git that does not take it; null when something else kept it from starting. */
  readonly versao: string | null;
}

let barreira: BarreiraDoGit | undefined;

export const definirBarreiraDoGit = (nova: BarreiraDoGit | undefined): void => {
  barreira = nova;
};

export const barreiraDoGit = (): BarreiraDoGit | undefined => barreira;
