/**
 * What limits an assistant's turn before it starts. Registered in a module, like the rules' brake
 * (`travaoRegisto.ts`): the runtime policy is below the orchestrator, which these services need.
 * Types and a slot only: importing a service here closes an import cycle; `politicaLayer.ts` fills it.
 */
import type {
  JocaPermissionError,
  ProviderInstanceId,
  RuntimeMode,
  ThreadId,
} from "@t3tools/contracts";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

import type { MensagemQueChega } from "../assistentes/deQuemFala.ts";

export interface LimitesDoTurno {
  /** Bots and routines do not start while everything is stopped; the person can still talk. */
  readonly parado: boolean;
  readonly maxRuntimeMode: RuntimeMode;
  readonly environment: Record<string, Redacted.Redacted<string>>;
}

export type PoliticaDosAssistentes = (
  threadId: ThreadId,
  driver: string,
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

/** Whether this chat answers to an assistant: a provider's own card there allows one thing, once. */
export type DeUmAssistente = (threadId: ThreadId) => Effect.Effect<boolean>;

let doAssistente: DeUmAssistente | undefined;

export const definirDeUmAssistente = (novo: DeUmAssistente | undefined): void => {
  doAssistente = novo;
};

export const deUmAssistente = (): DeUmAssistente | undefined => doAssistente;

/** Whether an assistant, its bot or its routine is behind a message. In doubt, one is. */
export type MandaUmAssistente = (mensagem: MensagemQueChega) => Effect.Effect<boolean>;

let manda: MandaUmAssistente | undefined;

export const definirMandaUmAssistente = (novo: MandaUmAssistente | undefined): void => {
  manda = novo;
};

export const mandaUmAssistente = (): MandaUmAssistente | undefined => manda;

/** Whether an assistant may run on this provider instance; for who cannot see the registry. */
export type InstanciaServe = (instanceId: ProviderInstanceId) => Effect.Effect<boolean>;

let serve: InstanciaServe | undefined;

export const definirInstanciaServe = (nova: InstanciaServe | undefined): void => {
  serve = nova;
};

export const instanciaServe = (): InstanciaServe | undefined => serve;
