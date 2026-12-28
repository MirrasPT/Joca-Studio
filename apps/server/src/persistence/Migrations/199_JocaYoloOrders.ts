import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** What the owner said of each message that another chat, a routine or a machine wrote to a chat in YOLO mode. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE joca_yolo_orders (
      message_id   TEXT PRIMARY KEY,
      thread_id    TEXT NOT NULL,
      confirmed    INTEGER NOT NULL,
      answered_at  TEXT NOT NULL
    )
  `;
});
