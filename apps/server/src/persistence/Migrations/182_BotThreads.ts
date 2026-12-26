import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Finds the bots a chat or an assistant launched, and rebuilds 176's active shell index with
// $.bot.* so thread lists tell bots from chats without parsing payloads.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP INDEX IF EXISTS orchestration_v2_projection_threads_active_shell_idx`;
  yield* sql`
    CREATE INDEX orchestration_v2_projection_threads_active_shell_idx
    ON orchestration_v2_projection_threads(
      updated_at,
      thread_id,
      project_id,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.lineage.relationshipToParent') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.lineage.parentThreadId') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.lineage.rootThreadId') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.lineage.sideChat') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.lineage.workflowStep') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.delegatedFrom.environmentId') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.delegatedFrom.threadId') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.delegatedFrom.title') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.bot.launcher.threadId') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.bot.assistantId') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.bot.promotedAt') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.settledOverride') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.settledAt') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.pinnedAt') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.pinOrderKey') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.snoozedUntil') END,
      CASE WHEN json_valid(payload_json) THEN json_type(payload_json, '$.pullRequests[0]') END
    )
    WHERE deleted_at IS NULL AND archived_at IS NULL
  `;
  yield* sql`
    CREATE INDEX orchestration_v2_projection_threads_bot_launcher_idx
    ON orchestration_v2_projection_threads(CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.bot.launcher.threadId') END)
    WHERE CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.bot.launcher.threadId') END IS NOT NULL
  `;
  yield* sql`
    CREATE INDEX orchestration_v2_projection_threads_bot_assistant_idx
    ON orchestration_v2_projection_threads(CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.bot.assistantId') END)
    WHERE CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.bot.assistantId') END IS NOT NULL
  `;
});
