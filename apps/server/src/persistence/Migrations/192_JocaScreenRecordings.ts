import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE joca_screen_recordings (
      recording_id TEXT PRIMARY KEY,
      thread_id TEXT,
      message_id TEXT,
      status TEXT NOT NULL CHECK (
        status IN ('capturing', 'reviewing', 'preparing', 'ready', 'sent', 'failed', 'deleted')
      ),
      policy TEXT NOT NULL CHECK (policy IN ('gemini-if-connected', 'antigravity', 'local')),
      video_attachment_id TEXT,
      timeline_json TEXT,
      trim_start_ms INTEGER NOT NULL DEFAULT 0,
      trim_end_ms INTEGER,
      result_json TEXT,
      fallback_reason TEXT,
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX idx_joca_screen_recordings_thread
      ON joca_screen_recordings(thread_id, created_at)
      WHERE thread_id IS NOT NULL
  `;
  yield* sql`
    CREATE INDEX idx_joca_screen_recordings_message
      ON joca_screen_recordings(message_id)
      WHERE message_id IS NOT NULL
  `;
});
