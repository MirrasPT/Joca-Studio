import { OrchestrationV2PendingBackgroundTask, RunId, ThreadId } from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import type { TrabalhoAcabado } from "./pedidos.ts";

export interface BotGuardado {
  readonly threadId: ThreadId;
  readonly launcherThreadId: ThreadId;
}

/**
 * Bots nobody promoted, by the chat that launched them here. The expressions are spelled as in
 * migration 182, or SQLite would not use its partial index.
 */
export const botsVivos = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  filtro: { readonly lancadores?: ReadonlyArray<ThreadId>; readonly arquivados: boolean },
) {
  if (filtro.lancadores?.length === 0) return [];
  const lancador = sql.literal(
    "CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.bot.launcher.threadId') END",
  );
  const rows = yield* sql<{ readonly threadId: string; readonly launcherThreadId: string }>`
    SELECT thread_id AS "threadId", ${lancador} AS "launcherThreadId"
    FROM orchestration_v2_projection_threads
    WHERE ${lancador} IS NOT NULL
      ${
        filtro.lancadores === undefined
          ? sql``
          : sql`AND ${lancador} IN ${sql.in(filtro.lancadores)}
              AND json_extract(payload_json, '$.bot.launcher.environmentId') IS NULL`
      }
      AND json_extract(payload_json, '$.bot.promotedAt') IS NULL
      AND deleted_at IS NULL
      ${filtro.arquivados ? sql`` : sql`AND archived_at IS NULL`}
    ORDER BY thread_id
  `;
  return rows.map((row): BotGuardado => ({
    threadId: ThreadId.make(row.threadId),
    launcherThreadId: ThreadId.make(row.launcherThreadId),
  }));
});

const campo = (sql: SqlClient.SqlClient, caminho: string) =>
  sql.literal(`json_extract(payload_json, '${caminho}')`);
const LANCADOR =
  "CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.bot.launcher.threadId') END";

/**
 * The bots that may still owe a result: every live one, and those archived or made a chat since
 * `desde`, which the person can do before their answer was handed over. `lancador` narrows it to
 * those that chat launched here.
 */
export const botsPorEntregar = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  desde: string,
  lancador?: ThreadId,
) {
  const rows = yield* sql<{ readonly threadId: string }>`
    SELECT thread_id AS "threadId" FROM orchestration_v2_projection_threads
    WHERE ${sql.literal(LANCADOR)} IS NOT NULL
      ${
        lancador === undefined
          ? sql``
          : sql`AND ${sql.literal(LANCADOR)} = ${lancador}
              AND ${campo(sql, "$.bot.launcher.environmentId")} IS NULL`
      }
      AND deleted_at IS NULL
      AND (archived_at IS NULL OR archived_at >= ${desde})
      AND (${campo(sql, "$.bot.promotedAt")} IS NULL OR ${campo(sql, "$.bot.promotedAt")} >= ${desde})
    ORDER BY thread_id
  `;
  return rows.map((row) => ThreadId.make(row.threadId));
});

const lerTarefas = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Array(OrchestrationV2PendingBackgroundTask)),
);

/**
 * When each piece of awaited background work of a chat left its list, and the run that launched it.
 * Nothing else says so: the end of a command that reaches a turn at work leaves no message. Events
 * older than a day may be gone.
 */
export const trabalhosAcabados = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  threadId: ThreadId,
) {
  const listas = yield* sql<{
    readonly fio: string;
    readonly em: string;
    readonly runId: string | null;
    readonly tarefas: string;
  }>`
    SELECT fio, em, run_id AS "runId", tarefas FROM (
      SELECT sequence, occurred_at AS em, fio, run_id, tarefas,
        lag(tarefas) OVER (PARTITION BY fio ORDER BY sequence) AS antes
      FROM (
        SELECT sequence, occurred_at, json_extract(payload_json, '$.id') AS fio,
          json_extract(metadata_json, '$.runId') AS run_id,
          COALESCE(json_extract(payload_json, '$.pendingBackgroundTasks'), '[]') AS tarefas
        FROM orchestration_events
        WHERE aggregate_kind = 'thread' AND stream_id = ${threadId}
          AND event_type = 'provider-thread.updated'
      )
    )
    WHERE tarefas IS NOT antes
    ORDER BY sequence
  `;
  const acabados: Array<TrabalhoAcabado> = [];
  const porFio = new Map<
    string,
    ReadonlyMap<string, { readonly lancou: string | null; readonly esperado: boolean }>
  >();
  for (const { fio, em, runId, tarefas } of listas) {
    const antes = porFio.get(fio);
    // The run a task first appeared under, as the projection stamps it.
    const agora = new Map(
      (yield* lerTarefas(tarefas)).map((tarefa) => [
        tarefa.taskId,
        {
          lancou: tarefa.runId ?? antes?.get(tarefa.taskId)?.lancou ?? runId,
          esperado: backgroundWorkHoldsCompletion([tarefa]),
        },
      ]),
    );
    for (const [taskId, { lancou, esperado }] of antes ?? []) {
      // The end of a dev server nobody waited for is no news to the launcher.
      if (!esperado || lancou === null || agora.has(taskId)) continue;
      acabados.push({ runId: RunId.make(lancou), acabouEm: DateTime.makeUnsafe(em) });
    }
    porFio.set(fio, agora);
  }
  return acabados;
});

/** The live bots a linked machine launched here, for one that lost the reply to its launch. */
export const botsLancadosDe = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  environmentId: string,
) {
  const rows = yield* sql<{
    readonly threadId: string;
    readonly launcherThreadId: string;
    readonly title: string;
    readonly assistantId: string | null;
  }>`
    SELECT thread_id AS "threadId", ${sql.literal(LANCADOR)} AS "launcherThreadId",
      ${campo(sql, "$.title")} AS "title", ${campo(sql, "$.bot.assistantId")} AS "assistantId"
    FROM orchestration_v2_projection_threads
    WHERE ${sql.literal(LANCADOR)} IS NOT NULL
      AND ${campo(sql, "$.bot.launcher.environmentId")} = ${environmentId}
      AND deleted_at IS NULL AND archived_at IS NULL
      AND ${campo(sql, "$.bot.promotedAt")} IS NULL
    ORDER BY ${campo(sql, "$.bot.launchedAt")} DESC
    LIMIT 200
  `;
  return rows.map((row) => ({
    threadId: ThreadId.make(row.threadId),
    launcherThreadId: ThreadId.make(row.launcherThreadId),
    title: row.title,
    ofAssistant: row.assistantId !== null,
  }));
});

/** How many turns back who asked is looked for. */
const TURNOS_MAX = 50;

const soDaRotina: (
  sql: SqlClient.SqlClient,
  chat: string,
  janela: readonly [de: string, ate: string],
  vistos: ReadonlySet<string>,
) => Effect.Effect<boolean, SqlError> = Effect.fnUntraced(function* (sql, chat, [de, ate], vistos) {
  if (vistos.has(chat)) return false;
  const [bot] = yield* sql<{ readonly pai: string | null }>`
    SELECT CASE WHEN ${campo(sql, "$.bot.promotedAt")} IS NULL
        AND ${campo(sql, "$.bot.launcher.environmentId")} IS NULL
      THEN ${campo(sql, "$.bot.launcher.threadId")} END AS "pai"
    FROM orchestration_v2_projection_threads WHERE thread_id = ${chat}
  `;
  const pai = bot?.pai ?? null;
  // One still in the queue has launched nothing yet.
  const turnos = yield* sql<{
    readonly id: string;
    readonly comecou: string;
    readonly abriu: string;
    readonly continua: string | null;
  }>`
    SELECT run_id AS "id", ${campo(sql, "$.startedAt")} AS "comecou",
      ${campo(sql, "$.userMessageId")} AS "abriu",
      COALESCE(
        ${campo(sql, "$.restartContinuationOfRunId")},
        ${campo(sql, "$.manualContinuationOfRunId")},
        ${campo(sql, "$.usageLimitContinuationOfRunId")}
      ) AS "continua"
    FROM orchestration_v2_projection_runs
    WHERE thread_id = ${chat} AND ${campo(sql, "$.startedAt")} <= ${ate}
    ORDER BY ordinal DESC LIMIT ${TURNOS_MAX}
  `;
  const eDaRotina = Effect.fnUntraced(function* (inicio: number) {
    let n = inicio;
    while (n < turnos.length) {
      const { id, abriu, continua } = turnos[n]!;
      const mensagens = yield* sql<{
        readonly em: string;
        readonly rotina: string | null;
        readonly createdBy: string | null;
        readonly aviso: number;
        readonly remetente: string | null;
        readonly lancou: string | null;
      }>`
        SELECT created_at AS "em", ${campo(sql, "$.scheduledTaskId")} AS "rotina",
          ${campo(sql, "$.createdBy")} AS "createdBy",
          ${campo(sql, "$.notification")} IS NOT NULL AS "aviso",
          ${campo(sql, "$.senderThreadId")} AS "remetente",
          COALESCE(
            ${campo(sql, "$.notification.sourceRunId")},
            ${campo(sql, "$.delegatedCompletion.parentRunId")}
          ) AS "lancou"
        FROM orchestration_v2_projection_messages
        WHERE message_id = ${abriu} OR (run_id = ${id} AND created_at <= ${ate})
      `;
      if (mensagens.some((m) => m.rotina === null && m.createdBy === "user" && m.aviso !== 1)) {
        return false;
      }
      const doPai = pai === null ? [] : mensagens.filter((m) => m.remetente === pai);
      for (const { em } of doPai) {
        if (!(yield* soDaRotina(sql, pai!, [em, em], new Set([...vistos, chat])))) return false;
      }
      if (doPai.length > 0 || mensagens.some((m) => m.rotina !== null)) return true;
      const origem = continua ?? mensagens.find((m) => m.lancou !== null)?.lancou;
      // Where it comes from is not known: the turn before may be a routine's and this one not.
      n = turnos.findIndex((turno, i) => i > n && turno.id === origem);
      if (n === -1) return false;
    }
    return false;
  });
  const antes = turnos.findIndex(({ comecou }) => comecou <= de);
  const ultimo = antes === -1 ? turnos.length - 1 : antes;
  for (let n = 0; n <= ultimo; n++) {
    if (!(yield* eDaRotina(n))) return false;
  }
  return turnos.length > 0;
});

/**
 * Whether everything the chat was answering in `janela` came from a routine, and none of it from the
 * person. A wake goes on with the turn that launched what it brings, and a bot was asked by the chat
 * above it. The two ends are the same when the moment is known exactly.
 */
export const pedidoDeRotina = (
  sql: SqlClient.SqlClient,
  threadId: ThreadId,
  janela: readonly [de: string, ate: string],
) =>
  soDaRotina(sql, threadId, janela, new Set()).pipe(
    // Taken for the person's: a result too many in the chat rather than one they never hear of.
    Effect.catch((cause) =>
      Effect.logWarning("Could not tell who asked for a bot's work", { cause }).pipe(
        Effect.as(false),
      ),
    ),
  );
