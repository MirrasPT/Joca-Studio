/** What the owner allowed «always in this chat», as it is kept: only the owner's click writes here. */
import {
  type EnvironmentId,
  type JocaChatFamily,
  JocaChatPermission,
  type ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { Lingua } from "../gasto/frases.ts";
import { fraseDaFamilia } from "./familia.ts";

const Guardada = Schema.Struct({
  id: JocaChatPermission.fields.id,
  threadId: JocaChatPermission.fields.threadId,
  threadEnvironmentId: JocaChatPermission.fields.threadEnvironmentId,
  chat: Schema.String,
  kind: Schema.String,
  folder: Schema.String,
  grantedAt: JocaChatPermission.fields.grantedAt,
});
type Guardada = typeof Guardada.Type;
const lerGuardadas = Schema.decodeUnknownEffect(Schema.Array(Guardada));

export const abrirSempreNoChat = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;

  const colunas = sql`
    grant_id AS id, thread_id AS "threadId", thread_environment_id AS "threadEnvironmentId",
    chat_name AS chat, family AS kind, folder, granted_at AS "grantedAt"
  `;
  /** A chat deleted here has nothing allowed any more, even before `limpar` runs. */
  const deChatApagado = sql`
    thread_environment_id IS NULL AND EXISTS (
      SELECT 1 FROM orchestration_v2_projection_threads AS t
      WHERE t.thread_id = joca_chat_permissions.thread_id AND t.deleted_at IS NOT NULL
    )
  `;

  /** `ambiente`: the machine the chat is on; null: this one. */
  const de = (threadId: ThreadId, ambiente: EnvironmentId | null) =>
    sql`
      SELECT ${colunas} FROM joca_chat_permissions
      WHERE thread_id = ${threadId} AND thread_environment_id IS ${ambiente}
        AND NOT (${deChatApagado})
      ORDER BY granted_at, grant_id
    `.pipe(
      Effect.flatMap(lerGuardadas),
      Effect.map((linhas) => linhas.map(({ kind, folder }): JocaChatFamily => ({ kind, folder }))),
    );

  const todas = (lingua: Lingua) =>
    sql`
      SELECT ${colunas} FROM joca_chat_permissions WHERE NOT (${deChatApagado})
      ORDER BY granted_at DESC, grant_id
    `.pipe(
      Effect.flatMap(lerGuardadas),
      Effect.map((linhas) =>
        linhas.map(({ kind, folder, ...linha }): JocaChatPermission => ({
          ...linha,
          phrase: fraseDaFamilia({ kind, folder }, lingua),
        })),
      ),
    );

  const guardar = Effect.fnUntraced(function* (input: {
    readonly threadId: ThreadId;
    readonly ambiente: EnvironmentId | null;
    readonly chat: string;
    readonly familias: ReadonlyArray<JocaChatFamily>;
    readonly by: string;
    readonly momento: string;
  }) {
    const { threadId, ambiente, chat, familias, by, momento } = input;
    for (const { kind, folder } of familias) {
      yield* sql`
        DELETE FROM joca_chat_permissions
        WHERE thread_id = ${threadId} AND thread_environment_id IS ${ambiente}
          AND family = ${kind} AND folder = ${folder}
      `;
      yield* sql`
        INSERT INTO joca_chat_permissions (
          grant_id, thread_id, thread_environment_id, chat_name, family, folder, granted_by, granted_at
        ) VALUES (
          ${yield* random.uuidV4().pipe(Effect.orDie)}, ${threadId}, ${ambiente},
          ${chat.slice(0, 200)}, ${kind}, ${folder}, ${by}, ${momento}
        )
      `;
    }
  });

  /** Undefined when it was already taken back. */
  const retirar = (id: string) =>
    sql`DELETE FROM joca_chat_permissions WHERE grant_id = ${id} RETURNING ${colunas}`.pipe(
      Effect.flatMap(lerGuardadas),
      Effect.map(([linha]): Guardada | undefined => linha),
    );

  const limpar = sql`DELETE FROM joca_chat_permissions WHERE ${deChatApagado}`;

  return { de, todas, guardar, retirar, limpar };
});
