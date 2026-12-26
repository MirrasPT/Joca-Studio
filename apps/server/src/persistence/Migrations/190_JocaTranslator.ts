import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE joca_translator_chats (
    thread_id TEXT PRIMARY KEY,
    mode TEXT NOT NULL CHECK(mode IN ('auto','button','off'))
  )`;
  yield* sql`CREATE TABLE joca_translator_terms (term TEXT PRIMARY KEY)`;
  yield* sql`CREATE TABLE joca_translator_corrections (
    project_id TEXT NOT NULL,
    said_key TEXT NOT NULL,
    said TEXT NOT NULL,
    correction TEXT NOT NULL,
    PRIMARY KEY(project_id, said_key)
  )`;
  // Used by the search for waiting messages only while both spell the same condition. json_valid keeps
  // a message with a malformed payload migratable, as the other payload indexes do.
  yield* sql`CREATE INDEX joca_translator_waiting_idx
    ON orchestration_v2_projection_messages(thread_id)
    WHERE CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.context.jocaRequest.state') END = 'preparing'`;
});
