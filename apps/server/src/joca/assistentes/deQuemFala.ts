import {
  type MessageId,
  type OrchestrationV2ConversationMessage,
  ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

/** What says who is behind a message, whatever brings it to the chat: as it is sent, or as it is kept. */
export type MensagemQueChega = {
  readonly threadId: ThreadId;
  readonly messageId?: MessageId;
} & Partial<
  Pick<
    OrchestrationV2ConversationMessage,
    | "id"
    | "createdBy"
    | "creationSource"
    | "context"
    | "senderThreadId"
    | "linkedSender"
    | "scheduledTaskId"
    | "notification"
    | "delegatedCompletion"
  >
>;

/** A chat at one moment, or in one of its turns: whoever ruled it then is behind what came of it. */
export const Ponto = Schema.Struct({
  threadId: ThreadId,
  /** Null: now. */
  quando: Schema.NullOr(Schema.String),
  /** Of the turn that began at `quando`; null: whatever was going on then. */
  ordinal: Schema.NullOr(Schema.Int),
});
export type Ponto = typeof Ponto.Type;

/** Who is behind a message the app names itself. */
export type DonoDaForma =
  /** The person, whose words or press the server writes in their name. */
  | "pessoa"
  /** Whoever ruled the turn of the request that the rest of the name is the id of. */
  | "pedido"
  /** Whoever ruled the turn before: the person's answer to what that chat asked. */
  | "turno"
  /** Whoever its own fields, or those of its turn, lead to: `origensDe`, `fiosQueFalam`. */
  | "campos"
  /** Nobody known, so it may be any assistant that was ever in that chat. */
  | "ninguem";

/**
 * Every way such a name begins. One that is not here counts as `ninguem`, and a test looks for
 * them in the code, so that a new one is told here before it is used.
 */
export const FORMAS_DE_MENSAGEM: Readonly<Record<string, DonoDaForma>> = {
  "joca-audio:": "pessoa",
  "joca-correction:": "pessoa",
  "joca-screen-": "pessoa",
  "joca-skill:": "pessoa",
  // The engine explains a refusal under this name too.
  "approval-feedback:": "pedido",
  "async-answer:": "pedido",
  // Only what no assistant ruled asks by those rules; an assistant asks by its permissions.
  "joca-reg:": "turno",
  "limit-resume:": "campos",
  "message:delegated-task-question:": "campos",
  "message:delegated-task:": "campos",
  "message:dropped-steer:": "campos",
  "message:joca-bot:": "campos",
  "message:launch-notice:": "campos",
  "message:link-request:": "campos",
  "message:mcp:": "campos",
  "message:remote-question:": "campos",
  "message:restart-continuation:": "campos",
  "scheduled-task-message:": "campos",
  "idle-compact:": "ninguem",
  "idle-save:": "ninguem",
  "joca-chefe:resumo:": "ninguem",
  "joca-cofre-espera:": "ninguem",
  "joca-cofre:": "ninguem",
  "joca-ligacao:": "ninguem",
  "joca-permissoes:": "ninguem",
  "joca-rotinas:continua:": "ninguem",
  "joca-rotinas:evento:": "ninguem",
  "message:handoff-failed:": "ninguem",
  "message:pr-watch:": "ninguem",
  "message:provider:": "ninguem",
};

/** Whether a name begins in one of the ways that are of this owner. */
const temForma = (
  sql: SqlClient.SqlClient,
  id: Statement.Fragment | string | null,
  dono: DonoDaForma,
): Statement.Fragment =>
  sql.or(
    Object.entries(FORMAS_DE_MENSAGEM)
      .filter(([, deste]) => deste === dono)
      .map(([forma]) => sql`substr(COALESCE(${id}, ''), 1, ${forma.length}) = ${forma}`),
  );

/** Said by the app itself, and nobody else: it adds no one to those who ruled the chat until then. */
export const doTurnoAntes = (
  sql: SqlClient.SqlClient,
  id: Statement.Fragment | string | null,
  payload: Statement.Fragment | string,
): Statement.Fragment => sql`(
  ${temForma(sql, id, "turno")}
  AND json_extract(${payload}, '$.createdBy') IS 'system'
  AND json_extract(${payload}, '$.creationSource') IS 'server'
)`;

/** What the person wrote themselves. `id`: the message's, `payload`: its `payload_json`. */
export const daPessoa = (
  sql: SqlClient.SqlClient,
  id: Statement.Fragment | string | null,
  payload: Statement.Fragment | string,
): Statement.Fragment => sql`(
  NOT ${temForma(sql, id, "pedido")}
  AND json_extract(${payload}, '$.createdBy') IS 'user'
  AND (
    COALESCE(json_extract(${payload}, '$.creationSource'), '') IN ('web', 'mobile')
    OR (
      json_extract(${payload}, '$.creationSource') IS 'server'
      AND ${temForma(sql, id, "pessoa")}
    )
  )
  -- The person only pressed send: the words are a guest's.
  AND json_extract(${payload}, '$.context.guest') IS NULL
  AND COALESCE(
    json_extract(${payload}, '$.senderThreadId'),
    json_extract(${payload}, '$.linkedSender'),
    json_extract(${payload}, '$.scheduledTaskId'),
    json_extract(${payload}, '$.notification')
  ) IS NULL
)`;

/**
 * Where a message nobody wrote just then comes from, as a JSON list of `Ponto`: the turn that began
 * the work it brings back, asked what is now answered or was cut short, and the chat a task
 * was scheduled in. `turno`: the `payload_json` of the turn it opens. This is the one place that
 * knows; a new way of opening a turn is told here.
 */
export const origensDe = (
  sql: SqlClient.SqlClient,
  id: Statement.Fragment | string | null,
  payload: Statement.Fragment | string,
  turno: Statement.Fragment | string,
): Statement.Fragment => sql`(
  SELECT json_group_array(json_object(
    'threadId', o.thread_id, 'quando', o.quando, 'ordinal', o.ordinal
  )) FROM (
    SELECT o.thread_id, o.ordinal,
      COALESCE(json_extract(o.payload_json, '$.startedAt'), o.requested_at) AS quando
    FROM orchestration_v2_projection_runs AS o WHERE o.run_id IN (
      SELECT json_extract(${payload}, '$.notification.sourceRunId')
      UNION SELECT json_extract(${payload}, '$.delegatedCompletion.parentRunId')
      UNION SELECT json_extract(${turno}, '$.restartContinuationOfRunId')
      UNION SELECT json_extract(${turno}, '$.usageLimitContinuationOfRunId')
      UNION SELECT json_extract(${turno}, '$.manualContinuationOfRunId')
      UNION SELECT s.run_id FROM orchestration_v2_projection_subagents AS s
        WHERE s.subagent_id IN (${tarefasDe(sql, payload)})
      UNION SELECT n.run_id FROM orchestration_v2_projection_runtime_requests AS q
        JOIN orchestration_v2_projection_nodes AS n USING (node_id)
        WHERE ${temForma(sql, id, "pedido")}
          AND q.runtime_request_id = substr(${id}, instr(${id}, ':') + 1)
    )
    UNION ALL
    SELECT json_extract(t.created_from_json, '$.threadId'), NULL, t.created_at
    FROM scheduled_tasks AS t
    WHERE t.task_id = json_extract(${payload}, '$.scheduledTaskId')
      AND json_extract(t.created_from_json, '$.threadId') IS NOT NULL
      AND json_extract(t.created_from_json, '$.environmentId') IS NULL
  ) AS o
)`;

/** The delegated tasks a message is about. */
const tarefasDe = (sql: SqlClient.SqlClient, payload: Statement.Fragment | string) => sql`
  SELECT value FROM json_each(COALESCE(
    json_extract(${payload}, '$.delegatedCompletion.taskIds'),
    json_extract(${payload}, '$.notification.source.taskIds'),
    '[]'
  ))
`;

/** It names a chat or a task of this machine, which may be gone since: then nobody answers for it. */
export const nomeiaDaqui = (
  sql: SqlClient.SqlClient,
  payload: Statement.Fragment | string,
): Statement.Fragment => sql`(
  (
    COALESCE(
      json_extract(${payload}, '$.notification.source.childThreadId'),
      json_extract(${payload}, '$.notification.source.launchedThreadId')
    ) IS NOT NULL
    OR EXISTS (${tarefasDe(sql, payload)})
  )
  AND NOT EXISTS (
    SELECT 1 FROM json_each(COALESCE(json_extract(${payload}, '$.notification.threads'), '[]'))
    WHERE json_extract(value, '$.environmentId') IS NOT NULL
  )
)`;

/**
 * The chats whose work a message brings back, as a JSON list, from its `payload_json`: delegated
 * tasks and launched chats say nothing of their own there but where to read it. Only those here.
 */
export const fiosQueFalam = (
  sql: SqlClient.SqlClient,
  payload: Statement.Fragment | string,
): Statement.Fragment => sql`(
  SELECT json_group_array(f.thread_id) FROM orchestration_v2_projection_threads AS f
  WHERE f.thread_id IN (
    SELECT s.child_thread_id FROM orchestration_v2_projection_subagents AS s
    WHERE s.subagent_id IN (${tarefasDe(sql, payload)})
    UNION SELECT json_extract(${payload}, '$.notification.source.childThreadId')
    UNION SELECT json_extract(${payload}, '$.notification.source.launchedThreadId')
    UNION SELECT json_extract(value, '$.threadId')
      FROM json_each(COALESCE(json_extract(${payload}, '$.notification.threads'), '[]'))
      WHERE json_extract(value, '$.environmentId') IS NULL
  )
)`;
