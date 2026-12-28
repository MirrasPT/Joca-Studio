import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** The chats the owner put in YOLO mode, and whether a request that waits is asked about there too. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Turning it off keeps the row: it says that the owner already knows what the mode does.
  yield* sql`
    CREATE TABLE joca_chat_yolo (
      thread_id      TEXT PRIMARY KEY,
      turned_on_by   TEXT NOT NULL,
      turned_on_at   TEXT NOT NULL,
      turned_off_at  TEXT
    )
  `;
  // Null: from before, when nobody looked.
  yield* sql`ALTER TABLE assistant_permission_requests ADD COLUMN yolo_asks INTEGER`;
});
