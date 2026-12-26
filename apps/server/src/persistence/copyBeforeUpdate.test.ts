import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import { BUILD_MIGRATION_HEAD, runMigrations } from "./Migrations.ts";

const head = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ id: number }>`
    SELECT max(migration_id) AS id FROM effect_sql_migrations
  `;
  return row?.id;
});
const chats = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return (yield* sql<{ id: string }>`
    SELECT thread_id AS id FROM orchestration_v2_projection_threads
  `).map((row) => row.id);
});

it.effect("an update to assistants keeps the data and one copy from before it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    // A quote in the folder's name must not end the SQL string.
    const folder = path.join(yield* fs.makeTempDirectoryScoped(), "it's here");
    yield* fs.makeDirectory(folder);
    const copies = path.join(folder, "antes-de-atualizar");
    const open = (file: string) =>
      Effect.provide(NodeSqliteClient.layer({ filename: file }), { local: true });
    const database = path.join(folder, "statev2.sqlite");

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 178 });
      assert.isFalse(yield* fs.exists(copies));
      yield* sql`
        INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, payload_json
        ) VALUES ('thread-1', 'p', 'T', 'x', 'y', 'z', '2026', '2026', '{}')
      `;
    }).pipe(open(database));
    // What a start that was cut short leaves behind.
    yield* fs.makeDirectory(copies);
    yield* fs.writeFileString(path.join(copies, "statev2-178.sqlite.partial"), "cut short");

    yield* Effect.gen(function* () {
      yield* runMigrations();
      assert.equal(yield* head, BUILD_MIGRATION_HEAD);
      assert.deepEqual(yield* chats, ["thread-1"]);
    }).pipe(open(database));
    assert.deepEqual(yield* fs.readDirectory(copies), ["statev2-178.sqlite"]);
    yield* Effect.gen(function* () {
      assert.equal(yield* head, 178);
      assert.deepEqual(yield* chats, ["thread-1"]);
    }).pipe(open(path.join(copies, "statev2-178.sqlite")));

    // The second start has nothing to update, so the copy is not replaced.
    yield* fs.remove(path.join(copies, "statev2-178.sqlite"));
    assert.deepEqual(yield* runMigrations().pipe(open(database)), []);
    assert.deepEqual(yield* fs.readDirectory(copies), []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("when the copy cannot be saved, nothing is updated", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* fs.makeTempDirectoryScoped();
    yield* Effect.gen(function* () {
      yield* runMigrations({ toMigrationInclusive: 178 });
      yield* fs.writeFileString(path.join(folder, "antes-de-atualizar"), "a file in the way");
      const error = yield* Effect.flip(runMigrations());
      assert.include(error.message, "Nothing was updated.");
      assert.equal(yield* head, 178);
    }).pipe(
      Effect.provide(NodeSqliteClient.layer({ filename: path.join(folder, "statev2.sqlite") })),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
