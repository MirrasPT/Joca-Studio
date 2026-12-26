import {
  isOrchestrationV2WorkActive,
  JocaBotError,
  type OrchestrationV2BotOrigin,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
  RUN_STOPPED_BY_USER_REASON,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { oQueFicouLigado } from "@t3tools/shared/jocaBots";
import {
  backgroundWorkHoldsCompletion,
  derivePendingBackgroundWork,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { botsPorEntregar, trabalhosAcabados } from "./consulta.ts";
import { execucaoEm, type Pedido, quemPediu, type TrabalhoAcabado } from "./pedidos.ts";
import { JocaBotsRemotos, porAcabarFora } from "./remotos.ts";

const TEXTO_MAX = 4_000;

const FINAIS = new Set(["completed", "interrupted", "failed", "cancelled"] as const);
export type Desfecho = typeof FINAIS extends Set<infer S> ? S : never;
export const eDesfecho = (status: string): status is Desfecho =>
  (FINAIS as ReadonlySet<string>).has(status);

export interface FimDoBot {
  readonly runId: RunId;
  readonly outcome: Desfecho;
}

/** The bot's last run, once it and the work it waits for ended; null before that. */
export const fimDoBot = (shell: OrchestrationV2ThreadShell): FimDoBot | null =>
  shell.latestRunId !== null &&
  shell.activeRunId === null &&
  !backgroundWorkHoldsCompletion(shell.pendingBackgroundTasks ?? []) &&
  eDesfecho(shell.status)
    ? { runId: shell.latestRunId, outcome: shell.status }
    : null;

export interface ResultadoDoBot {
  readonly runId: RunId;
  readonly outcome: Desfecho;
  /** When its launcher asked for what it answers, oldest first. One answer can serve several. */
  readonly pedidas: readonly [DateTime.Utc, ...ReadonlyArray<DateTime.Utc>];
  /** The person stopped it, not an agent and not a restart. */
  readonly paradoPelaPessoa: boolean;
}

/** A restart ends a run some moments before it schedules what goes on from it. */
const ESPERA_DO_REINICIO_MS = 60_000;

interface Falha {
  readonly message: string;
}

/** Whether a result of a bot on this machine was dealt with already: handed over, or told to the person. */
export type Resolvido = (resultado: {
  readonly launcherThreadId: ThreadId;
  readonly threadId: ThreadId;
  readonly runId: RunId;
}) => Effect.Effect<boolean, Falha>;

// One per process: the engine knows it, and a linked machine asks from another layer. Until the
// engine is up nothing counts as dealt with, so no answer goes out too early.
let resolvidoPeloMotor: Resolvido = () => Effect.succeed(false);
export const resolvido: Resolvido = (resultado) => resolvidoPeloMotor(resultado);
export const definirResolvido = (novo: Resolvido) => {
  resolvidoPeloMotor = novo;
};

interface Devido {
  /** The results of what its launcher asked for, oldest first. */
  readonly resultados: ReadonlyArray<ResultadoDoBot>;
  /** When each request of its launcher that is not finished yet was made. */
  readonly porAcabar: ReadonlyArray<DateTime.Utc>;
  /** What it left running and is not waiting for, such as a dev server. */
  readonly ligado: ReadonlyArray<string>;
}

/** Work launched before the turn at work now. A shell lists none while a turn runs. */
const trabalhoPendente = Effect.fnUntraced(function* (shell: OrchestrationV2ThreadShell) {
  const { activeRunId } = shell;
  if (activeRunId === null) return shell.pendingBackgroundTasks ?? [];
  const threads = yield* ThreadManagementService;
  const { thread, runs, providerThreads, turnItems } = yield* threads.getThreadRecords(
    shell.id,
    ["runs", "providerThreads", "turnItems"],
    {
      turnItemTypes: ["command_execution", "dynamic_tool", "subagent"],
      turnItemStatuses: ["pending", "running", "waiting"],
    },
  );
  return derivePendingBackgroundWork({
    latestRun: { id: activeRunId, ordinal: 0, status: "completed" },
    providerThreads,
    turnItems,
    activeProviderThreadId: thread.activeProviderThreadId,
    hasActiveRun: false,
    runs,
    pullRequests: thread.pullRequests,
  }).filter((tarefa) => tarefa.runId !== activeRunId);
});

/**
 * What the bot owes its launcher. A request is not finished while anything it waits for is still at
 * work or has not come back: what the bot said meanwhile is not its answer. A dev server it left
 * running is no such wait. A bot made a chat still owes what it was doing at that moment.
 */
export const resultadosDoBot: (
  shell: OrchestrationV2ThreadShell & { readonly bot: OrchestrationV2BotOrigin },
  temRotina: boolean,
  resolvido: Resolvido,
  validadeMs?: number,
) => Effect.Effect<Devido, Falha, ThreadManagementService | SqlClient.SqlClient | JocaBotsRemotos> =
  Effect.fn("JocaBots.resultadosDoBot")(function* (
    shell,
    temRotina,
    resolvido,
    validadeMs = Infinity,
  ) {
    const threads = yield* ThreadManagementService;
    const sql = yield* SqlClient.SqlClient;
    const remotos = yield* JocaBotsRemotos;
    const agora = yield* DateTime.now;
    const agoraMs = DateTime.toEpochMillis(agora);
    const desde = Number.isFinite(validadeMs)
      ? DateTime.formatIso(DateTime.subtract(agora, { milliseconds: validadeMs }))
      : "";
    // Before the runs: a result handed over in between is then already in one of them.
    const pedidasAosDeBaixo: Array<DateTime.Utc> = [];
    for (const id of yield* botsPorEntregar(sql, desde, shell.id)) {
      const filho = yield* threads.getThreadShell(id);
      if (filho?.bot === undefined || filho.deletedAt !== null) continue;
      const devido = yield* resultadosDoBot(
        { ...filho, bot: filho.bot },
        false,
        resolvido,
        validadeMs,
      );
      pedidasAosDeBaixo.push(...devido.porAcabar);
      for (const { runId, pedidas } of devido.resultados) {
        if (yield* resolvido({ launcherThreadId: shell.id, threadId: id, runId })) continue;
        pedidasAosDeBaixo.push(...pedidas);
      }
    }
    const { runs, messages, turnItems, subagents } = yield* threads.getThreadRecords(
      shell.id,
      ["runs", "messages", "turnItems", "subagents"],
      { messageRoles: ["user"], turnItemTypes: ["run_interrupt_request"] },
    );
    const { promotedAt, launcher } = shell.bot;
    const ler = (acabados: ReadonlyArray<TrabalhoAcabado>) => {
      const lido = quemPediu({
        runs,
        mensagens: messages,
        lancador: launcher,
        temRotina,
        promovidoEm: promotedAt,
        acabados: [
          ...acabados,
          ...subagents.flatMap(({ runId, completedAt }) =>
            runId === null || completedAt === null ? [] : [{ runId, acabouEm: completedAt }],
          ),
        ],
      });
      return { ...lido, doLancador: lido.pedidos.filter(({ de }) => de === "lancador") };
    };
    const ultima = Math.max(0, ...runs.map((run) => run.ordinal));
    let { doTurno, doLancador } = ler([]);
    const resultados: Array<ResultadoDoBot> = [];
    const porAcabar: Array<DateTime.Utc> = [];
    // Reads the chat's events, so only when a later run may have got the end of some work.
    if (doLancador.some(({ resposta }) => resposta.ordinal < ultima)) {
      ({ doTurno, doLancador } = ler(yield* trabalhosAcabados(sql, shell.id)));
    }
    const ultimo = doLancador.at(-1);
    if (ultimo === undefined) return { resultados, porAcabar, ligado: [] };
    const pendentes = yield* trabalhoPendente(shell);

    const abertos = new Set<Pedido>();
    /** Work of a run nobody can name counts for the launcher's last request. */
    const abrir = (runId: RunId | null | undefined) => {
      for (const pedido of (runId && doTurno.get(runId)) || [ultimo]) abertos.add(pedido);
    };
    for (const tarefa of pendentes) {
      if (backgroundWorkHoldsCompletion([tarefa])) abrir(tarefa.runId);
    }
    for (const tarefa of subagents) {
      const dona = runs.find((run) => run.id === tarefa.runId);
      if (
        tarefa.origin === "app_owned" &&
        dona !== undefined &&
        (dona.delegatedCompletion?.disposition ?? "open") === "open" &&
        (isOrchestrationV2WorkActive(tarefa.status) ||
          tarefa.completionDelivery?.state === "pending")
      ) {
        abrir(dona.id);
      }
    }
    for (const bot of yield* remotos.listar) {
      if (bot.launcherThreadId !== shell.id || !porAcabarFora(bot)) continue;
      // Later results answer later requests, and which one is not known here.
      abrir(
        bot.lastRunId === undefined ? execucaoEm(runs, bot.launchedAt ?? bot.changedAt) : undefined,
      );
    }
    for (const pedida of pedidasAosDeBaixo) abrir(execucaoEm(runs, DateTime.formatIso(pedida)));

    const prontos = new Map<OrchestrationV2Run, Array<DateTime.Utc>>();
    for (const pedido of doLancador) {
      const { resposta: run, pedidaEm } = pedido;
      if (promotedAt !== null && DateTime.toEpochMillis(pedidaEm) > Date.parse(promotedAt)) {
        continue;
      }
      if (!eDesfecho(run.status) || abertos.has(pedido)) {
        porAcabar.push(pedidaEm);
        continue;
      }
      const pedidas = prontos.get(run);
      if (pedidas === undefined) prontos.set(run, [pedidaEm]);
      else pedidas.push(pedidaEm);
    }
    for (const [run, [primeira, ...outras]] of [...prontos].toSorted(
      ([a], [b]) => a.ordinal - b.ordinal,
    )) {
      if (primeira === undefined || !eDesfecho(run.status)) continue;
      if (
        run.completedAt !== null &&
        agoraMs - DateTime.toEpochMillis(run.completedAt) > validadeMs
      ) {
        continue;
      }
      // A later turn only goes to the launcher when it answers this too. That one was handed over
      // already, even if the events that told them apart are gone.
      let jaRespondido = false;
      for (const depois of runs) {
        if (depois.ordinal <= run.ordinal || prontos.has(depois) || jaRespondido) continue;
        const dele = [...(doTurno.get(depois.id) ?? [])];
        if (!eDesfecho(depois.status) || dele.some(({ de }) => de === "lancador")) continue;
        jaRespondido = yield* resolvido({
          launcherThreadId: launcher.threadId,
          threadId: shell.id,
          runId: depois.id,
        });
      }
      if (jaRespondido) continue;
      const paragem = turnItems.find(
        (item) =>
          item.type === "run_interrupt_request" &&
          item.runId === run.id &&
          item.status !== "cancelled",
      );
      const recomeca =
        run.ordinal === ultima &&
        ((run.status === "interrupted" &&
          paragem === undefined &&
          run.completedAt !== null &&
          agoraMs - DateTime.toEpochMillis(run.completedAt) < ESPERA_DO_REINICIO_MS) ||
          (yield* threads.restartMayContinue(run)));
      if (recomeca) {
        porAcabar.push(primeira, ...outras);
        continue;
      }
      resultados.push({
        runId: run.id,
        outcome: run.status,
        pedidas: [primeira, ...outras],
        paradoPelaPessoa:
          paragem?.type === "run_interrupt_request" &&
          paragem.stoppedBy === undefined &&
          paragem.message === RUN_STOPPED_BY_USER_REASON,
      });
    }
    return {
      resultados,
      porAcabar,
      ligado: oQueFicouLigado({ pendingBackgroundTasks: pendentes }),
    };
  });

/** The last thing the bot said in that run, cut to what its launcher needs to go on. */
export const textoFinal = Effect.fn("JocaBots.textoFinal")(function* (
  threadId: ThreadId,
  runId: RunId,
) {
  const threads = yield* ThreadManagementService;
  const { messages } = yield* threads
    .getThreadRecords(threadId, ["messages"], {
      messageRunIds: [runId],
      messageRoles: ["assistant"],
    })
    .pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("A bot's answer could not be read", { threadId, cause }),
      ),
      Effect.mapError(
        () => new JocaBotError({ reason: "io", detail: "Could not read what the bot answered." }),
      ),
    );
  const texto =
    messages
      // One still marked as streaming is the answer too: a turn can end before its last write.
      .filter((message) => message.role === "assistant" && message.text.trim() !== "")
      .toSorted((a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt))
      .at(-1)
      ?.text.trim() ?? "";
  return texto.length <= TEXTO_MAX ? texto : `${texto.slice(0, TEXTO_MAX - 1).toWellFormed()}…`;
});
