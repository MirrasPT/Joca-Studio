import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Which assistant a scheduled task belongs to, and the runs missed while the app was closed. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE scheduled_tasks ADD COLUMN assistant_id TEXT
  `;
  yield* sql`
    ALTER TABLE scheduled_tasks ADD COLUMN assistant_delivery TEXT
      CHECK (assistant_delivery IS NULL OR assistant_delivery IN ('message','bot'))
  `;
  yield* sql`
    CREATE INDEX idx_scheduled_tasks_assistant ON scheduled_tasks(assistant_id)
      WHERE assistant_id IS NOT NULL
  `;
  yield* sql`
    CREATE TABLE scheduled_task_missed_runs (
      task_id       TEXT PRIMARY KEY,
      assistant_id  TEXT NOT NULL,
      first_due_at  TEXT NOT NULL,
      last_due_at   TEXT NOT NULL,
      missed_count  INTEGER NOT NULL CHECK (missed_count >= 1),
      notice_id     TEXT,
      decision      TEXT CHECK (decision IN ('run','dismiss')),
      decided_by    TEXT,
      decided_at    TEXT,
      created_at    TEXT NOT NULL,
      updated_at    TEXT NOT NULL
    )
  `;
});
