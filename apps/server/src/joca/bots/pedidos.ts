import type {
  EnvironmentId,
  MessageId,
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { isAutomaticIdleMessage } from "../../orchestration-v2/IdleCompaction.ts";
import { isAwaitedWork } from "../../orchestration-v2/RestartBackgroundNote.ts";
import { eDaRotina } from "../assistente/rotinas/dono.ts";

export interface Lancador {
  /** Null: this machine. */
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId;
}

export interface Pedido {
  readonly id: RunId | MessageId;
  /** Whose request it is. Only the launcher's own go back to it. */
  readonly de: "lancador" | "pessoa" | "rotina" | "outro";
  readonly pedidaEm: DateTime.Utc;
  /** The last run that answered it. What the bot said before that was on the way there. */
  resposta: OrchestrationV2Run;
}

/** Background work that ended, by the run that launched it. */
export interface TrabalhoAcabado {
  readonly runId: RunId;
  readonly acabouEm: DateTime.Utc;
}

type Mensagem = Pick<
  OrchestrationV2ConversationMessage,
  | "attachments"
  | "createdAt"
  | "createdBy"
  | "creationSource"
  | "delegatedCompletion"
  | "id"
  | "idleCompaction"
  | "linkedSender"
  | "notification"
  | "role"
  | "runId"
  | "scheduledTaskId"
  | "senderThreadId"
  | "text"
>;

/** The run a chat was on at `instante`: the one that launched what was launched then. */
export const execucaoEm = (
  runs: ReadonlyArray<OrchestrationV2Run>,
  instante: string,
): RunId | undefined => {
  const em = Date.parse(instante);
  return runs
    .filter((run) => run.startedAt !== null && DateTime.toEpochMillis(run.startedAt) <= em)
    .toSorted((a, b) => a.ordinal - b.ordinal)
    .at(-1)?.id;
};

/**
 * Which requests each run of a bot answers: all those whose messages or work reached it, whether they
 * opened it, came in halfway or were taken over after a restart. When that cannot be told, it counts
 * as the launcher's: a result too many rather than one nobody hears of.
 */
export function quemPediu(input: {
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  readonly mensagens: ReadonlyArray<Mensagem>;
  readonly lancador: Lancador;
  readonly temRotina: boolean;
  /** When the bot became a chat of its own; null while it is a bot. */
  readonly promovidoEm: string | null;
  readonly acabados: ReadonlyArray<TrabalhoAcabado>;
}): {
  readonly pedidos: ReadonlyArray<Pedido>;
  readonly doTurno: ReadonlyMap<RunId, ReadonlySet<Pedido>>;
} {
  const { lancador, mensagens, promovidoEm } = input;
  const pedidos: Array<Pedido> = [];
  const doTurno = new Map<RunId, ReadonlySet<Pedido>>();
  const porId = new Map(input.runs.map((run) => [run.id, run]));
  const doLancador = (mensagem: Mensagem) =>
    lancador.environmentId === null
      ? mensagem.senderThreadId === lancador.threadId
      : mensagem.linkedSender?.environmentId === lancador.environmentId &&
        mensagem.linkedSender.threadId === lancador.threadId;
  const eAviso = (mensagem: Mensagem) =>
    mensagem.notification !== undefined || mensagem.delegatedCompletion !== undefined;
  /** Runs of the app's own save or compaction: however they end, they answer nobody. */
  const daApp = new Set<RunId>();
  let anterior: OrchestrationV2Run | undefined;
  for (const run of input.runs.toSorted((a, b) => a.ordinal - b.ordinal)) {
    if (run.status === "rolled_back") continue;
    const abriu = mensagens.find((mensagem) => mensagem.id === run.userMessageId);
    const continua =
      run.restartContinuationOfRunId ??
      run.manualContinuationOfRunId ??
      run.usageLimitContinuationOfRunId;
    // Unless someone else wrote into it, or into what went on from it after a restart.
    if (
      ((abriu !== undefined && isAutomaticIdleMessage(abriu)) ||
        (continua !== undefined && daApp.has(continua))) &&
      !mensagens.some((mensagem) => mensagem !== abriu && mensagem.runId === run.id)
    ) {
      daApp.add(run.id);
      continue;
    }
    const daRotina = eDaRotina(abriu, input.temRotina);
    // Taken out of the queue unread, or held there until a person looks: whatever it would have
    // carried on with stands as it was.
    if (
      abriu !== undefined &&
      eAviso(abriu) &&
      !daRotina &&
      continua === undefined &&
      ((run.status === "cancelled" && run.startedAt === null) ||
        (run.status === "queued" && run.queueHeld === true))
    ) {
      continue;
    }
    const dele = new Set<Pedido>();
    const receber = (outros: Iterable<Pedido> | undefined) => {
      for (const pedido of outros ?? []) dele.add(pedido);
    };
    const novo = (de: Pedido["de"], { id, em }: { id: Pedido["id"]; em: DateTime.Utc }) => {
      const pedido: Pedido = { id, de, pedidaEm: em, resposta: run };
      pedidos.push(pedido);
      dele.add(pedido);
    };
    const oTurno = { id: run.id, em: run.requestedAt };
    const doAnterior = anterior && doTurno.get(anterior.id);

    if (continua !== undefined) receber(doTurno.get(continua) ?? doAnterior);
    else if (daRotina) novo("rotina", oTurno);
    else if (abriu !== undefined && doLancador(abriu)) novo("lancador", oTurno);
    else if (abriu !== undefined && !eAviso(abriu)) {
      if (abriu.createdBy === "user") {
        // Written into the launcher's work before it was done, so it is part of it.
        const interrompeu =
          anterior !== undefined &&
          anterior.status !== "completed" &&
          (anterior.completedAt === null ||
            DateTime.isLessThan(abriu.createdAt, anterior.completedAt)) &&
          [...(doAnterior ?? [])].some(({ de }) => de === "lancador");
        if (interrompeu) receber(doAnterior);
        else novo("pessoa", oTurno);
      } else if (
        abriu.senderThreadId !== undefined ||
        abriu.linkedSender !== undefined ||
        (promovidoEm !== null && DateTime.toEpochMillis(run.requestedAt) > Date.parse(promovidoEm))
      ) {
        novo("outro", oTurno);
      }
    }
    for (const mensagem of mensagens) {
      if (mensagem !== abriu && mensagem.runId !== run.id) continue;
      if (doLancador(mensagem)) {
        if (mensagem !== abriu) novo("lancador", { id: mensagem.id, em: mensagem.createdAt });
      } else if (eAviso(mensagem) && !eDaRotina(mensagem, input.temRotina)) {
        const lancou =
          mensagem.delegatedCompletion?.parentRunId ?? mensagem.notification?.sourceRunId;
        const ultimo = pedidos.findLast(({ de }) => de === "lancador");
        receber(
          (lancou === undefined ? undefined : doTurno.get(lancou)) ??
            (ultimo === undefined ? doAnterior : [ultimo]),
        );
      }
    }
    // Work a restart cut off is noted on the last run before it, whoever launched it.
    const cortada = continua === undefined ? anterior : porId.get(continua);
    for (const trabalho of cortada?.restartCancelledBackgroundWork ?? []) {
      if (trabalho.runId !== undefined && isAwaitedWork(trabalho)) {
        receber(doTurno.get(trabalho.runId));
      }
    }
    // Some work ends inside a turn and leaves no message.
    for (const { runId, acabouEm } of input.acabados) {
      if (
        run.startedAt !== null &&
        DateTime.isGreaterThanOrEqualTo(acabouEm, run.startedAt) &&
        (run.completedAt === null || DateTime.isLessThanOrEqualTo(acabouEm, run.completedAt))
      ) {
        receber(doTurno.get(runId));
      }
    }
    if (dele.size === 0) receber(doAnterior);
    if (dele.size === 0) novo("lancador", oTurno);
    for (const pedido of dele) pedido.resposta = run;
    doTurno.set(run.id, dele);
    anterior = run;
  }
  return { pedidos, doTurno };
}
