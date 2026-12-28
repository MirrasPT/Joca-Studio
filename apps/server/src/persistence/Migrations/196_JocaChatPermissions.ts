import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** What the owner allowed «always in this chat», by kind of action and folder. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The chat may be on another machine, so it is no reference: `varrer` drops what was deleted here.
  yield* sql`
    CREATE TABLE joca_chat_permissions (
      grant_id               TEXT PRIMARY KEY,
      thread_id              TEXT NOT NULL,
      thread_environment_id  TEXT,
      chat_name              TEXT NOT NULL,
      family                 TEXT NOT NULL CHECK (length(family) BETWEEN 1 AND 300),
      folder                 TEXT NOT NULL,
      granted_by             TEXT NOT NULL,
      granted_at             TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX idx_joca_chat_permissions_thread ON joca_chat_permissions(thread_id)
  `;
  yield* sql`ALTER TABLE assistant_permission_requests ADD COLUMN chat_always_json TEXT`;
});
