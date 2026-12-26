// oxlint-disable effecttsgo/node-builtin-import -- joins the recording work directory path
import * as NodePath from "node:path";

import type { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import {
  parseThreadSegmentFromAttachmentId,
  resolveAttachmentPathById,
  toSafeThreadAttachmentSegment,
} from "../../attachmentStore.ts";
import * as ServerConfig from "../../config.ts";
import { removeSoon } from "./apagar.ts";
import { makeScreenStore } from "./store.ts";

function safeIdSegment(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 96) || "rec";
}

/**
 * Deletes every screen recording row, attachment file and temp folder belonging to `threadId`.
 * Safe to invoke even on databases that have not yet run migration 192.
 */
export const cleanupScreenRecordingsForThread = Effect.fn(
  "JocaEcra.cleanupScreenRecordingsForThread",
)(function* (
  threadId: ThreadId,
  configOverride?: Pick<ServerConfig.ServerConfig["Service"], "stateDir" | "attachmentsDir">,
) {
  const sqlOption = yield* Effect.serviceOption(SqlClient.SqlClient);
  if (Option.isNone(sqlOption)) return;
  const configOption = configOverride
    ? Option.some(configOverride)
    : yield* Effect.serviceOption(ServerConfig.ServerConfig);
  if (Option.isNone(configOption)) return;
  const config = configOption.value;
  const sql = sqlOption.value;
  const [table] = yield* sql<{ readonly name: string }>`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'joca_screen_recordings'
  `;
  if (!table) return;

  const store = yield* makeScreenStore.pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const removed = yield* store.deleteForThread(threadId);
  const recordingsRoot = NodePath.join(config.stateDir, "joca-ecra");

  const expectedSegment = toSafeThreadAttachmentSegment(threadId);
  for (const item of removed) {
    const attachmentIds = [
      ...(item.videoAttachmentId ? [item.videoAttachmentId] : []),
      ...item.momentAttachmentIds,
    ];
    for (const attachmentId of attachmentIds) {
      if (expectedSegment && parseThreadSegmentFromAttachmentId(attachmentId) !== expectedSegment) {
        continue;
      }
      const p = resolveAttachmentPathById({
        attachmentsDir: config.attachmentsDir,
        attachmentId,
      });
      if (p) removeSoon(p);
    }
    removeSoon(NodePath.join(recordingsRoot, safeIdSegment(item.recordingId)));
  }
});
