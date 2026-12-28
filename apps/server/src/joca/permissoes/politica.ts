/**
 * What an assistant's turn starts with, besides its chat's access mode. Registered in a module, like
 * the vault's brake (`travaoRegisto.ts`): the runtime policy is below the orchestrator, which these
 * services need. Types and a slot only: importing a service here closes an import cycle;
 * `politicaLayer.ts` fills it.
 */
import type { JocaPermissionError, ThreadId } from "@t3tools/contracts";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

export interface LimitesDoTurno {
  /** Nothing of an assistant starts while everything is stopped, also when the person writes to it. */
  readonly parado: boolean;
  readonly environment: Record<string, Redacted.Redacted<string>>;
}

export type PoliticaDosAssistentes = (
  threadId: ThreadId,
) => Effect.Effect<LimitesDoTurno | null, JocaPermissionError>;

let politica: PoliticaDosAssistentes | undefined;

export const definirPoliticaDosAssistentes = (nova: PoliticaDosAssistentes | undefined): void => {
  politica = nova;
};

export const politicaDosAssistentes = (): PoliticaDosAssistentes | undefined => politica;

/** Everything is stopped and this chat answers to an assistant: nothing of it goes out. */
export type ParadoPara = (threadId: ThreadId) => Effect.Effect<boolean, JocaPermissionError>;

let parado: ParadoPara | undefined;

export const definirParadoPara = (novo: ParadoPara | undefined): void => {
  parado = novo;
};

export const paradoPara = (): ParadoPara | undefined => parado;
