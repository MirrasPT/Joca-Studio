import {
  IsoDateTime,
  type JocaScreenPreparationPolicy,
  type JocaScreenRecord,
  JocaScreenRecordingMessage,
  type JocaScreenRecordStatus,
  JocaScreenTimeline,
  MessageId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodeMessage = Schema.decodeUnknownOption(Schema.fromJsonString(JocaScreenRecordingMessage));
const encodeMessage = Schema.encodeSync(Schema.fromJsonString(JocaScreenRecordingMessage));
const encodeTimeline = Schema.encodeSync(Schema.fromJsonString(JocaScreenTimeline));

interface ScreenRecordingRow {
  readonly recording_id: string;
  readonly thread_id: string | null;
  readonly message_id: string | null;
  readonly status: JocaScreenRecordStatus;
  readonly policy: JocaScreenPreparationPolicy;
  readonly video_attachment_id: string | null;
  readonly timeline_json: string | null;
  readonly trim_start_ms: number;
  readonly trim_end_ms: number | null;
  readonly result_json: string | null;
  readonly fallback_reason: string | null;
  readonly error: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

function rowToRecord(row: ScreenRecordingRow): JocaScreenRecord {
  const decodedMsg = row.result_json ? decodeMessage(row.result_json) : undefined;
  return {
    recordingId: row.recording_id,
    threadId: row.thread_id ? ThreadId.make(row.thread_id) : null,
    messageId: row.message_id ? MessageId.make(row.message_id) : null,
    status: row.status,
    policy: row.policy,
    videoAttachmentId: row.video_attachment_id,
    trimStartMs: Math.max(0, row.trim_start_ms),
    trimEndMs: row.trim_end_ms,
    message: decodedMsg?._tag === "Some" ? decodedMsg.value : null,
    fallbackReason: row.fallback_reason,
    error: row.error,
    createdAt: IsoDateTime.make(row.created_at),
    updatedAt: IsoDateTime.make(row.updated_at),
  };
}

export interface UpsertScreenRecording {
  readonly recordingId: string;
  readonly threadId: ThreadId | null;
  readonly messageId: MessageId | null;
  readonly status: JocaScreenRecordStatus;
  readonly policy: JocaScreenPreparationPolicy;
  readonly videoAttachmentId: string | null;
  readonly timeline: JocaScreenTimeline | null;
  readonly trimStartMs: number;
  readonly trimEndMs: number | null;
  readonly message: JocaScreenRecordingMessage | null;
  readonly fallbackReason: string | null;
  readonly error: string | null;
}

export interface RawScreenRecordingRow {
  readonly recordingId: string;
  readonly threadId: string | null;
  readonly videoAttachmentId: string | null;
  readonly momentAttachmentIds: ReadonlyArray<string>;
}

function extractRawCleanupInfo(row: ScreenRecordingRow): RawScreenRecordingRow {
  const decodedMsg = row.result_json ? decodeMessage(row.result_json) : undefined;
  const momentAttachmentIds: Array<string> = [];
  if (decodedMsg?._tag === "Some") {
    for (const m of decodedMsg.value.momentos) {
      if (m.imagens.inteira.attachmentId) momentAttachmentIds.push(m.imagens.inteira.attachmentId);
      if (m.imagens.perto?.attachmentId) momentAttachmentIds.push(m.imagens.perto.attachmentId);
    }
  }
  return {
    recordingId: row.recording_id,
    threadId: row.thread_id,
    videoAttachmentId: row.video_attachment_id,
    momentAttachmentIds,
  };
}

export const makeScreenStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const getRawById = Effect.fn("JocaEcraStore.getRawById")(function* (recordingId: string) {
    const [row] = yield* sql<ScreenRecordingRow>`
      SELECT * FROM joca_screen_recordings WHERE recording_id = ${recordingId}
    `;
    return row ? extractRawCleanupInfo(row) : null;
  });

  const getById = Effect.fn("JocaEcraStore.getById")(function* (recordingId: string) {
    const [row] = yield* sql<ScreenRecordingRow>`
      SELECT * FROM joca_screen_recordings WHERE recording_id = ${recordingId}
    `;
    return row ? rowToRecord(row) : null;
  });

  const getByMessageId = Effect.fn("JocaEcraStore.getByMessageId")(function* (
    messageId: MessageId,
  ) {
    const [row] = yield* sql<ScreenRecordingRow>`
      SELECT * FROM joca_screen_recordings
      WHERE message_id = ${messageId} AND status <> 'deleted'
      ORDER BY updated_at DESC
      LIMIT 1
    `;
    return row ? rowToRecord(row) : null;
  });

  const listByThread = Effect.fn("JocaEcraStore.listByThread")(function* (threadId: ThreadId) {
    const rows = yield* sql<ScreenRecordingRow>`
      SELECT * FROM joca_screen_recordings
      WHERE thread_id = ${threadId} AND status <> 'deleted'
      ORDER BY created_at DESC
      LIMIT 50
    `;
    return rows.map(rowToRecord);
  });

  const upsert = Effect.fn("JocaEcraStore.upsert")(function* (input: UpsertScreenRecording) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const existing = yield* getById(input.recordingId);
    const createdAt = existing?.createdAt ?? now;
    const timelineJson = input.timeline ? encodeTimeline(input.timeline) : null;
    const resultJson = input.message ? encodeMessage(input.message) : null;

    if (existing) {
      yield* sql`
        UPDATE joca_screen_recordings
        SET thread_id = ${input.threadId},
            message_id = ${input.messageId},
            status = ${input.status},
            policy = ${input.policy},
            video_attachment_id = ${input.videoAttachmentId},
            timeline_json = ${timelineJson},
            trim_start_ms = ${input.trimStartMs},
            trim_end_ms = ${input.trimEndMs},
            result_json = ${resultJson},
            fallback_reason = ${input.fallbackReason},
            error = ${input.error},
            updated_at = ${now}
        WHERE recording_id = ${input.recordingId}
      `;
    } else {
      yield* sql`
        INSERT INTO joca_screen_recordings (
          recording_id, thread_id, message_id, status, policy,
          video_attachment_id, timeline_json,
          trim_start_ms, trim_end_ms, result_json, fallback_reason,
          error, created_at, updated_at
        ) VALUES (
          ${input.recordingId}, ${input.threadId}, ${input.messageId}, ${input.status}, ${input.policy},
          ${input.videoAttachmentId}, ${timelineJson},
          ${input.trimStartMs}, ${input.trimEndMs}, ${resultJson}, ${input.fallbackReason},
          ${input.error}, ${createdAt}, ${now}
        )
      `;
    }
    return (yield* getById(input.recordingId))!;
  });

  const deleteById = Effect.fn("JocaEcraStore.deleteById")(function* (recordingId: string) {
    const raw = yield* getRawById(recordingId);
    if (!raw) return null;
    yield* sql`DELETE FROM joca_screen_recordings WHERE recording_id = ${recordingId}`;
    return raw;
  });

  const deleteForThread = Effect.fn("JocaEcraStore.deleteForThread")(function* (
    threadId: ThreadId,
  ) {
    const rows = yield* sql<ScreenRecordingRow>`
      SELECT * FROM joca_screen_recordings WHERE thread_id = ${threadId}
    `;
    const items = rows.map(extractRawCleanupInfo);
    if (items.length > 0) {
      yield* sql`DELETE FROM joca_screen_recordings WHERE thread_id = ${threadId}`;
    }
    return items;
  });

  const failInterrupted = sql`
    UPDATE joca_screen_recordings
    SET status = 'failed', timeline_json = NULL, error = 'The server stopped while preparing it.'
    WHERE status = 'preparing'
  `;

  return {
    getById,
    getByMessageId,
    listByThread,
    failInterrupted,
    upsert,
    deleteById,
    deleteForThread,
  };
});
export type ScreenStore = Effect.Success<typeof makeScreenStore>;
