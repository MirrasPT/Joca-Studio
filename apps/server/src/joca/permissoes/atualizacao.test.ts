import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../../persistence/Migrations.ts";

/** Every row of every table, but the list of migrations. */
const tudo = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tabelas = yield* sql<{ name: string }>`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
      AND name <> 'effect_sql_migrations' ORDER BY name
  `;
  const linhas: Record<string, ReadonlyArray<object>> = {};
  for (const { name } of tabelas) linhas[name] = yield* sql`SELECT * FROM ${sql(name)}`;
  return linhas;
});

const semear = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO assistants (assistant_id, name, state, origin, workspace_root, project_id, main_thread_id, created_at, updated_at)
    VALUES ('a1', 'Bia', 'ready', 'created', '/x', 'p', 't1', '2026', '2026')
  `;
  yield* sql`
    INSERT INTO assistant_permissions
      (permission_id, assistant_id, capability, target, effect, source, granted_by, granted_at)
    VALUES ('p1', 'a1', 'publish', '*', 'deny', 'settings', 's', '2026')
  `;
  yield* sql`
    INSERT INTO assistant_permission_requests
      (request_id, assistant_id, thread_id, capability, target, tool, call_key, description,
       reason, state, created_at, expires_at)
    VALUES ('q1', 'a1', 't1', 'publish', '*', 'Bash', 'k', 'd', 'permission', 'open', '2026', '2027')
  `;
  yield* sql`
    INSERT INTO orchestration_v2_projection_threads (
      thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
      created_at, updated_at, payload_json
    ) VALUES ('t1', 'p', 'T', 'x', 'y', 'z', '2026', '2026', '{}')
  `;
});

// The tables of the permissions stay although nothing reads them: 1.1.3 has to open this database.
it.effect.each([194, 196, 198, 199])(
  "the update from %s keeps every row of the permissions, and a second start changes nothing",
  (de) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const filename = `${yield* fs.makeTempDirectoryScoped()}/statev2.sqlite`;
      const abrir = Effect.provide(NodeSqliteClient.layer({ filename }), { local: true });

      const antes = yield* Effect.gen(function* () {
        yield* runMigrations({ toMigrationInclusive: de });
        yield* semear;
        const sql = yield* SqlClient.SqlClient;
        if (de >= 196) {
          yield* sql`
            INSERT INTO joca_chat_permissions
              (grant_id, thread_id, chat_name, family, folder, granted_by, granted_at)
            VALUES ('g1', 't1', 'T', 'publish', '/x', 's', '2026')
          `;
        }
        if (de >= 198) {
          yield* sql`INSERT INTO joca_chat_yolo VALUES ('t1', 's', '2026', NULL)`;
          yield* sql`UPDATE assistant_permission_requests SET yolo_asks = 1`;
        }
        if (de >= 199) yield* sql`INSERT INTO joca_yolo_orders VALUES ('m1', 't1', 1, '2026')`;
        return yield* tudo;
      }).pipe(abrir);

      const depois = yield* Effect.gen(function* () {
        yield* runMigrations();
        const agora = yield* tudo;
        for (const [tabela, linhas] of Object.entries(antes)) {
          assert.lengthOf(agora[tabela]!, linhas.length, tabela);
          linhas.forEach((linha, i) => {
            const la = agora[tabela]![i] as Record<string, unknown>;
            const mesmas = Object.keys(linha).map((coluna) => [coluna, la[coluna]]);
            assert.deepEqual(Object.fromEntries(mesmas), { ...linha }, tabela);
          });
        }
        return agora;
      }).pipe(abrir);

      yield* Effect.gen(function* () {
        assert.deepEqual(yield* runMigrations(), []);
        assert.deepEqual(yield* tudo, depois);
      }).pipe(abrir);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
