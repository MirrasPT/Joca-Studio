import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE joca_audio (
      arrival INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL UNIQUE,
      revision INTEGER NOT NULL UNIQUE,
      state TEXT NOT NULL,
      finished_at INTEGER,
      recording TEXT,
      status TEXT NOT NULL,
      transcript TEXT,
      prepared TEXT
    )
  `;
  yield* sql`
    CREATE INDEX joca_audio_pending ON joca_audio(arrival) WHERE finished_at IS NULL
  `;
  yield* sql`
    CREATE INDEX joca_audio_finished ON joca_audio(finished_at) WHERE finished_at IS NOT NULL
  `;
  yield* sql`
    CREATE TABLE joca_audio_chunks (
      job_id TEXT NOT NULL,
      offset_bytes INTEGER NOT NULL,
      data BLOB NOT NULL,
      PRIMARY KEY (job_id, offset_bytes)
    )
  `;
});
