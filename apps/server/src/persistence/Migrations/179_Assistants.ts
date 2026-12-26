import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** The assistants of this machine. Instructions and memory are files in `workspace_root`. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE assistants (
      assistant_id          TEXT PRIMARY KEY,
      name                  TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
      state                 TEXT NOT NULL CHECK (state IN ('creating', 'ready', 'deleting')),
      origin                TEXT NOT NULL CHECK (origin IN ('created', 'legacy', 'restored')),
      workspace_root        TEXT NOT NULL,
      project_id            TEXT,
      main_thread_id        TEXT,
      image_json            TEXT,
      voice_json            TEXT,
      model_selection_json  TEXT,
      proactivity_json      TEXT,
      revision              INTEGER NOT NULL DEFAULT 1,
      created_at            TEXT NOT NULL,
      updated_at            TEXT NOT NULL,
      CHECK (state <> 'ready' OR (project_id IS NOT NULL AND main_thread_id IS NOT NULL))
    )
  `;
  yield* sql`
    CREATE UNIQUE INDEX idx_assistants_workspace ON assistants(workspace_root)
  `;
  yield* sql`
    CREATE UNIQUE INDEX idx_assistants_project   ON assistants(project_id)     WHERE project_id IS NOT NULL
  `;
  yield* sql`
    CREATE UNIQUE INDEX idx_assistants_main      ON assistants(main_thread_id) WHERE main_thread_id IS NOT NULL
  `;
  yield* sql`
    CREATE UNIQUE INDEX idx_assistants_legacy    ON assistants(origin)         WHERE origin = 'legacy'
  `;
});
