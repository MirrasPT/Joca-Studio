import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** How far the import of the assistant that predates this table got. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE assistant_imports (
      source        TEXT PRIMARY KEY CHECK (source = 'legacy-home'),
      assistant_id  TEXT NOT NULL,
      step          TEXT NOT NULL CHECK (step IN
                      ('backup','identity','memory','permissions','routines','settings','verify','done')),
      backup_dir    TEXT NOT NULL,
      checks_json   TEXT,
      error         TEXT,
      started_at    TEXT NOT NULL,
      updated_at    TEXT NOT NULL,
      finished_at   TEXT
    )
  `;
});
