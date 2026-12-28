// JOCA: ROT — a porta das rotinas, registada pelo trabalhador do JOCA. Sem registo, as tarefas
// agendadas do T3 correm como sempre. Um módulo, e não um serviço, para não criar um ciclo de
// camadas: o trabalhador precisa do ScheduledTaskService.
import type { ScheduledTaskId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type { DecisaoDaPorta, PortaDasRotinas } from "./tipos.ts";

export const SEGUIR: Effect.Effect<DecisaoDaPorta> = Effect.succeed({ _tag: "Seguir" });

export const JOCA_OCUPADO = "JOCA ocupado";
export const LIMITE_POR_HORA = "limite por hora";
export const MUDOU_DE_COMPUTADOR = "mudou de computador";
export const SEM_SABER_SE_CHEGOU = "sem saber se chegou";

let porta: PortaDasRotinas | undefined;

export const definirPortaDasRotinas = (nova: PortaDasRotinas | undefined): void => {
  porta = nova;
};

type AoGravarTarefa = (id: ScheduledTaskId) => Effect.Effect<void>;
let aoGravar: AoGravarTarefa | undefined;

/** Told of every task saved, by the form or by an agent: from then on its access mode was chosen. */
export const definirAoGravarTarefa = (novo: AoGravarTarefa | undefined): void => {
  aoGravar = novo;
};

export const aoGravarTarefa = (id: ScheduledTaskId): Effect.Effect<void> =>
  aoGravar?.(id) ?? Effect.void;

/** For whoever pressed «Run now»: why no run started, and what to do about it. */
export const porqueNaoCorreu = (motivo: string): string => {
  switch (motivo) {
    case JOCA_OCUPADO:
      return "The assistant is busy in its chat. It runs on its own as soon as that ends.";
    case LIMITE_POR_HORA:
      return "It didn't run: it reached its limit of runs per hour. Try again later, or raise the limit.";
    case MUDOU_DE_COMPUTADOR:
      return "It didn't run: this assistant moved to another computer and is stopped here. Turn it on from its page to run it here.";
    case SEM_SABER_SE_CHEGOU:
      return "It didn't run: it isn't known whether this assistant arrived on another computer, so it is stopped here. Check there, or turn it on from its page to run it here.";
    case "parada":
      return "It didn't run: it already reached the end you set for it. Change when it stops to run it again.";
    case "nada novo":
    case "nada a dizer":
      return "It checked, and there was nothing new. No need to do anything.";
    default:
      return "It checked, and the result is already in its last run. No need to do anything.";
  }
};

export const portaDasRotinas = (): PortaDasRotinas | undefined => porta;
