/**
 * The chats in YOLO mode, where only payments ask. Only the owner's click writes here. The mode is
 * kept with the chat, on the machine it runs on, and never by its agent's access mode: agents
 * choose that one for the chats they open, and a machine from before would not know the name.
 */
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { Lingua } from "../gasto/frases.ts";
import { abrirOrdens, type Elo, type ModoYolo } from "./ordens.ts";

export const fraseDoYolo = (lingua: Lingua): string =>
  lingua === "pt"
    ? "Modo YOLO: só os pagamentos são perguntados"
    : "YOLO mode: only payments are asked about";

/** How far up a chat is looked for: a bot of a subagent of a bot, and so on. */
const MAX_NIVEIS = 12;

/** `$.bot` or `$.lineage` of who a chat works for; a promoted bot and a forked chat are their own. */
export const abrirYolo = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  /** From this chat up to the one that launched them all. */
  const cadeia = (threadId: ThreadId) => sql<Elo>`
    WITH RECURSIVE acima (thread_id, nivel) AS (
      SELECT ${threadId}, 0
      UNION ALL
      SELECT
        CASE
          WHEN json_type(t.payload_json, '$.bot') IS 'object' THEN
            CASE WHEN json_extract(t.payload_json, '$.bot.promotedAt') IS NULL
                AND json_extract(t.payload_json, '$.bot.launcher.environmentId') IS NULL
              THEN json_extract(t.payload_json, '$.bot.launcher.threadId') END
          WHEN json_extract(t.payload_json, '$.lineage.relationshipToParent') = 'subagent'
            THEN json_extract(t.payload_json, '$.lineage.parentThreadId')
        END,
        acima.nivel + 1
      FROM acima JOIN orchestration_v2_projection_threads AS t ON t.thread_id = acima.thread_id
      WHERE acima.nivel < ${MAX_NIVEIS}
    )
    SELECT
      t.thread_id AS "threadId", y.thread_id IS NOT NULL AS ligado,
      CASE WHEN json_extract(t.payload_json, '$.bot.promotedAt') IS NULL
        THEN json_extract(t.payload_json, '$.bot.launcher.environmentId') END AS longe,
      json_extract(t.payload_json, '$.bot.launcher.threadId') AS lancador
    FROM acima JOIN orchestration_v2_projection_threads AS t
      ON t.thread_id = acima.thread_id AND t.deleted_at IS NULL
    LEFT JOIN joca_chat_yolo AS y ON y.thread_id = t.thread_id AND y.turned_off_at IS NULL
    ORDER BY acima.nivel
  `;

  const ordens = yield* abrirOrdens(cadeia);

  /**
   * How the mode stands in this chat, or in one it works for, in the turn that goes on now. A chat
   * that cannot be read is not in it: it asks, as always.
   */
  const modo = (threadId: ThreadId): Effect.Effect<ModoYolo> =>
    ordens.modo(threadId).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not tell whether a chat is in YOLO mode; it asks", {
          threadId,
          cause,
        }).pipe(Effect.as({ tipo: "nao" } as const)),
      ),
    );
  const em = (threadId: ThreadId) => modo(threadId).pipe(Effect.map(({ tipo }) => tipo === "sim"));

  /**
   * The chat on `casa` that this one works for, when a chat there launched it or one above it. Only
   * that machine knows whether it is in the mode. Undefined while someone else rules this one.
   */
  const lancadorEm = Effect.fnUntraced(
    function* (threadId: ThreadId, casa: EnvironmentId) {
      const elo = (yield* cadeia(threadId)).find(({ longe }) => longe === casa);
      if (elo === undefined || !(yield* ordens.soDoLancador(threadId))) return undefined;
      return elo.lancador ?? undefined;
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not tell who rules a chat; it asks", { cause }).pipe(
        Effect.as(undefined),
      ),
    ),
  );

  const ligados = sql<{ readonly threadId: ThreadId; readonly chat: string; readonly em: string }>`
    SELECT y.thread_id AS "threadId", t.title AS chat, y.turned_on_at AS em
    FROM joca_chat_yolo AS y
    JOIN orchestration_v2_projection_threads AS t ON t.thread_id = y.thread_id
    WHERE y.turned_off_at IS NULL AND t.deleted_at IS NULL
    ORDER BY y.turned_on_at DESC, y.thread_id
  `;

  /** The owner has seen what the mode does. */
  const visto = sql<{ readonly n: number }>`SELECT COUNT(*) AS n FROM joca_chat_yolo`.pipe(
    Effect.map(([linha]) => (linha?.n ?? 0) > 0),
  );

  /** The chat's name when that changed something; undefined when there is no such chat. */
  const mudar = Effect.fnUntraced(function* (input: {
    readonly threadId: ThreadId;
    readonly ligar: boolean;
    readonly by: string;
    readonly momento: string;
  }) {
    const { threadId, ligar, by, momento } = input;
    const [chat] = yield* sql<{ readonly titulo: string }>`
      SELECT title AS titulo FROM orchestration_v2_projection_threads
      WHERE thread_id = ${threadId} AND deleted_at IS NULL
    `;
    if (chat === undefined) return undefined;
    const mudadas = ligar
      ? yield* sql`
          INSERT INTO joca_chat_yolo (thread_id, turned_on_by, turned_on_at)
          VALUES (${threadId}, ${by}, ${momento})
          ON CONFLICT (thread_id) DO UPDATE
            SET turned_on_by = excluded.turned_on_by, turned_on_at = excluded.turned_on_at,
              turned_off_at = NULL
            WHERE turned_off_at IS NOT NULL
          RETURNING thread_id
        `
      : yield* sql`
          UPDATE joca_chat_yolo SET turned_off_at = ${momento}
          WHERE thread_id = ${threadId} AND turned_off_at IS NULL
          RETURNING thread_id
        `;
    return { titulo: chat.titulo, mudou: mudadas.length > 0 };
  });

  return { em, modo, ordens, lancadorEm, ligados, visto, mudar };
});
