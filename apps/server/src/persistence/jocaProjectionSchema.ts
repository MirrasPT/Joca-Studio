// JOCA: MULTI-PC — fork columns stay outside the numbered ledger: the migrator skips every id
// up to the highest recorded, so a fork id would collide with the next upstream migration.
// Nullable and additive: older builds name their columns and leave these alone.
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

const LINKED_PROJECT_COLUMN = "linked_project_json";

const projectionProjectColumns = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(projection_projects)`;
  return columns.map((column) => column.name);
});

/** True when the projects table exists and still lacks a fork column. */
export const jocaProjectionSchemaPending = Effect.fn("jocaProjectionSchemaPending")(function* () {
  const columns = yield* projectionProjectColumns;
  return columns.length > 0 && !columns.includes(LINKED_PROJECT_COLUMN);
});

export const ensureJocaProjectionSchema = Effect.fn("ensureJocaProjectionSchema")(function* () {
  if (!(yield* jocaProjectionSchemaPending())) return;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE projection_projects ADD COLUMN linked_project_json TEXT`;
});
