import {
  type JocaAudioAction,
  JocaAudioChanged,
  type JocaAudioEnqueue,
  JocaAudioError,
  JocaAudioRecording,
  type JocaAudioUpdate,
  JocaAudioWord,
} from "@t3tools/contracts";
import { jocaAudiosNextInLine } from "@t3tools/shared/jocaAudio";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

const Transcript = Schema.Struct({
  original: Schema.String,
  words: Schema.optionalKey(Schema.Array(JocaAudioWord)),
});
export type Transcript = typeof Transcript.Type;

const decodeRecording = Schema.decodeUnknownEffect(Schema.fromJsonString(JocaAudioRecording));
const encodeRecording = Schema.encodeSync(Schema.fromJsonString(JocaAudioRecording));
const decodeStatus = Schema.decodeUnknownEffect(Schema.fromJsonString(JocaAudioChanged));
const encodeStatus = Schema.encodeSync(Schema.fromJsonString(JocaAudioChanged));
const decodeTranscript = Schema.decodeUnknownEffect(Schema.fromJsonString(Transcript));
const encodeTranscript = Schema.encodeSync(Schema.fromJsonString(Transcript));

/** A finished audio keeps only its status, so a repeated upload finds it and sends nothing. */
const FINISHED_KEPT_MS = 60 * 24 * 60 * 60 * 1000;

interface Row {
  readonly job_id: string;
  readonly recording: string | null;
  readonly status: string;
  readonly transcript: string | null;
  readonly prepared: string | null;
}

export interface Job {
  /** Null once finished. */
  readonly recording: JocaAudioRecording | null;
  readonly status: JocaAudioChanged;
  readonly transcript: Transcript | null;
  readonly prepared: string | null;
}

const decodeJob = Effect.fn("AudioStore.decodeJob")(function* (row: Row) {
  return {
    status: yield* decodeStatus(row.status),
    recording: row.recording === null ? null : yield* decodeRecording(row.recording),
    // A decoding error quotes the value, and dictated words never go to the log.
    transcript:
      row.transcript === null
        ? null
        : yield* decodeTranscript(row.transcript).pipe(Effect.mapError(() => fail("storage"))),
    prepared: row.prepared,
  } satisfies Job;
});

const fail = (reason: JocaAudioError["reason"]) => new JocaAudioError({ reason });

/** Drops what a new state makes untrue. */
const cleared = ({
  errorCode: _errorCode,
  skipped: _skipped,
  delivering: _delivering,
  claimed: _claimed,
  waitingFor: _waitingFor,
  maybeSent: _maybeSent,
  ...status
}: JocaAudioChanged): JocaAudioChanged => status;

/** What the person, or the client delivering for them, may do with an audio. */
function applyAction(job: Job, input: JocaAudioAction): Job | JocaAudioError["reason"] {
  const { status } = job;
  const { state, intent, target } = status;
  const to = (next: JocaAudioChanged): Job => ({ ...job, status: next });
  if (job.recording === null) return "missing";
  if (input.action === "claim") {
    if (state !== "ready" || intent !== "send" || (status.delivering && !status.claimed))
      return "conflict";
    return to({ ...status, delivering: true, claimed: true });
  }
  if (input.action === "fail") {
    if (!status.claimed) return "invalid";
    return to({ ...cleared(status), state: "failed", errorCode: "delivery" });
  }
  if (input.action === "release") {
    if (!status.claimed) return "invalid";
    const { delivering: _delivering, claimed: _claimed, ...rest } = status;
    return to(
      input.waitingFor
        ? { ...rest, waitingFor: input.waitingFor }
        : { ...rest, waitingFor: "connection", maybeSent: true },
    );
  }
  if (input.action === "remind") return to({ ...status, reminded: true });
  if (input.action === "skip") {
    // Only what can be stuck for long: the rest finishes or fails by itself.
    if (state !== "failed" && state !== "uploading" && !(state === "ready" && intent === "send"))
      return "invalid";
    return to({ ...status, skipped: true });
  }
  const isWordless = job.transcript === null && job.prepared === null;
  if (input.action === "keep") {
    if (state !== "draft" || !isWordless || input.receiptId === undefined) return "invalid";
    const { written: _written, ...recording } = job.recording;
    const errorCode = status.errorCode ?? "transcription";
    const kept = { ...cleared(status), state: "failed", errorCode, skipped: true } as const;
    return { ...to({ ...kept, receiptId: input.receiptId }), recording };
  }
  if (input.receiptId !== undefined && input.outcome !== undefined) {
    const expected =
      (input.action === "draft" && state === "draft" && input.outcome === "draft") ||
      (input.action === "send" &&
        ((status.claimed === true && input.outcome === "sent") ||
          (state === "ready" && intent === "review" && input.outcome === "reviewed") ||
          (state === "ready" &&
            intent === "paste" &&
            (input.outcome === "pasted" || input.outcome === "copied"))));
    if (!expected) return "invalid";
    return to({
      ...cleared(status),
      state: "delivered",
      receiptId: input.receiptId,
      outcome: input.outcome,
    });
  }
  if (input.outcome !== undefined || (input.receiptId !== undefined && input.action !== "cancel"))
    return "invalid";
  // The message may already be in the chat, so taking it back could lose or repeat it.
  if (status.delivering) return "conflict";
  if (input.action === "cancel")
    return to({
      ...cleared(status),
      state: "cancelled",
      ...(input.receiptId === undefined ? {} : { receiptId: input.receiptId }),
    });
  if (state === "uploading") return "invalid";
  // A draft of words that may be in the chat already would become a second message.
  if (status.maybeSent) return "conflict";
  if (input.action === "retry" && state !== "failed") return "invalid";
  const nextIntent = input.action === "retry" ? intent : input.action;
  if (nextIntent === "send" && target.kind !== "thread") return "invalid";
  // Without words there is nothing to wait for: the person gets back what they had typed.
  if (input.action === "draft" && state === "failed" && isWordless) {
    const { errorCode } = status;
    return to({
      ...cleared(status),
      intent: "draft",
      state: "draft",
      ...(errorCode ? { errorCode } : {}),
    });
  }
  const resumed =
    state === "failed" || state === "draft"
      ? job.prepared !== null
        ? "ready"
        : job.transcript !== null
          ? "preparing"
          : "queued"
      : state;
  return to({ ...cleared(status), intent: nextIntent, state: resumed });
}

export const makeStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const written = yield* PubSub.sliding<void>(1);
  /** Stored rows this version can't read. They stay where they are and hold back nothing. */
  const unreadable = new Set<string>();

  const get = Effect.fn("AudioStore.get")(function* (jobId: string) {
    const [row] = yield* sql<Row>`SELECT * FROM joca_audio WHERE job_id = ${jobId}`;
    return row ? yield* decodeJob(row) : null;
  });

  const pending = Effect.gen(function* () {
    const rows = yield* sql<Row>`
      SELECT * FROM joca_audio WHERE finished_at IS NULL ORDER BY arrival
    `;
    const jobs: Array<Job> = [];
    for (const row of rows) {
      const job = yield* Effect.option(decodeJob(row));
      if (Option.isSome(job)) jobs.push(job.value);
      else if (!unreadable.has(row.job_id)) {
        unreadable.add(row.job_id);
        yield* Effect.logError("A Joca audio could not be read and was set aside", {
          jobId: row.job_id,
        });
      }
    }
    return jobs;
  });

  const write = Effect.fn("AudioStore.write")(function* (job: Job, isNew: boolean) {
    const [last] = yield* sql<{ readonly revision: number | null }>`
      SELECT MAX(revision) AS revision FROM joca_audio
    `;
    const { hasWritten: _hasWritten, ...latest } = job.status;
    const status: JocaAudioChanged = {
      ...latest,
      revision: (last?.revision ?? 0) + 1,
      ...(job.recording?.written ? { hasWritten: true } : {}),
    };
    const finished = status.state === "cancelled" || status.state === "delivered";
    const now = yield* Clock.currentTimeMillis;
    const row = {
      job_id: status.jobId,
      revision: status.revision,
      state: status.state,
      finished_at: finished ? now : null,
      recording: finished || job.recording === null ? null : encodeRecording(job.recording),
      status: encodeStatus(status),
      transcript: finished || job.transcript === null ? null : encodeTranscript(job.transcript),
      prepared: finished ? null : job.prepared,
    };
    if (isNew) yield* sql`INSERT INTO joca_audio ${sql.insert(row)}`;
    else
      yield* sql`UPDATE joca_audio SET ${sql.update(row, ["job_id"])} WHERE job_id = ${status.jobId}`;
    if (finished) yield* sql`DELETE FROM joca_audio_chunks WHERE job_id = ${status.jobId}`;
    return status;
  });

  const committed = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    sql.withTransaction(effect).pipe(Effect.tap(() => PubSub.publish(written, undefined)));

  /** Changes an unfinished audio from what is stored now; `null` leaves it alone. */
  const update = (jobId: string, change: (job: Job) => Job | null) =>
    committed(
      Effect.gen(function* () {
        const job = yield* get(jobId);
        const next = job?.recording ? change(job) : null;
        return next ? { ...next, status: yield* write(next, false) } : null;
      }),
    );

  const enqueue = (input: JocaAudioEnqueue) =>
    committed(
      Effect.gen(function* () {
        const { offset, data, context: _context, ...recording } = input;
        const { jobId, target, source, intent, sequence, encoding, byteLength } = recording;
        const found = yield* get(jobId);
        if (found && (!found.recording || found.status.state !== "uploading")) return found.status;
        if (found?.recording && encodeRecording(found.recording) !== encodeRecording(recording))
          return yield* fail("conflict");
        const received = found?.status.receivedBytes ?? 0;
        // A repeated chunk is already here; the reply says where to go on from.
        if (found && offset < received) return found.status;
        const bytes = Base64.decode(data);
        if (Result.isFailure(bytes)) return yield* fail("invalid");
        const end = offset + bytes.success.byteLength;
        const sampleBytes = encoding === "float32" ? 4 : encoding === "pcm16" ? 2 : 1;
        if (
          offset !== received ||
          bytes.success.byteLength === 0 ||
          end > byteLength ||
          byteLength % sampleBytes !== 0
        )
          return yield* fail("invalid");
        yield* sql`INSERT INTO joca_audio_chunks ${sql.insert({
          job_id: jobId,
          offset_bytes: offset,
          data: bytes.success,
        })}`;
        return yield* write(
          {
            recording,
            transcript: null,
            prepared: null,
            status: {
              jobId,
              target,
              source,
              intent,
              sequence,
              encoding,
              byteLength,
              revision: 0,
              receivedBytes: end,
              state: end === byteLength ? "received" : "uploading",
              ...(found?.status.skipped ? { skipped: true } : {}),
              ...(found?.status.reminded ? { reminded: true } : {}),
            },
          },
          found === null,
        );
      }),
    );

  const action = (input: JocaAudioAction) =>
    committed(
      Effect.gen(function* () {
        const job = yield* get(input.jobId);
        if (!job) return yield* fail("missing");
        if (job.status.revision !== input.expectedRevision) return yield* fail("conflict");
        if (
          input.action === "claim" &&
          !jocaAudiosNextInLine((yield* pending).map(({ status }) => status)).has(input.jobId)
        )
          return yield* fail("conflict");
        const next = applyAction(job, input);
        if (typeof next === "string") return yield* fail(next);
        return yield* write(next, false);
      }),
    );

  const bytes = Effect.fn("AudioStore.bytes")(function* (recording: JocaAudioRecording) {
    const rows = yield* sql<{ readonly data: Uint8Array }>`
      SELECT data FROM joca_audio_chunks WHERE job_id = ${recording.jobId} ORDER BY offset_bytes
    `;
    const whole = new Uint8Array(recording.byteLength);
    let at = 0;
    for (const { data } of rows) {
      whole.set(data, at);
      at += data.byteLength;
    }
    return at === recording.byteLength ? whole : yield* fail("storage");
  });

  const read = Effect.fn("AudioStore.read")(function* (jobId: string, offset: number) {
    const [row] = yield* sql<{ readonly data: Uint8Array }>`
      SELECT data FROM joca_audio_chunks WHERE job_id = ${jobId} AND offset_bytes = ${offset}
    `;
    if (!row) return yield* fail("missing");
    const next = offset + row.data.byteLength;
    const [following] = yield* sql`
      SELECT 1 FROM joca_audio_chunks WHERE job_id = ${jobId} AND offset_bytes = ${next}
    `;
    return { data: Base64.encode(row.data), next: following ? next : null };
  });

  const changesAfter = Effect.fn("AudioStore.changesAfter")(function* (revision: number) {
    const rows = yield* sql<{ readonly status: string }>`
      SELECT status FROM joca_audio WHERE revision > ${revision} ORDER BY revision
    `;
    const jobs = yield* Effect.forEach(rows, (row) => Effect.option(decodeStatus(row.status)));
    return jobs.flatMap(Option.toArray);
  });

  const lastRevision = sql<{ readonly revision: number | null }>`
    SELECT MAX(revision) AS revision FROM joca_audio
  `.pipe(Effect.map(([row]) => row?.revision ?? 0));

  /** Starts with every unfinished audio, then follows each change. */
  const updates = Stream.unwrap(
    Effect.gen(function* () {
      const signals = yield* PubSub.subscribe(written);
      let cursor = yield* lastRevision;
      const first: JocaAudioUpdate = {
        reset: true,
        jobs: (yield* pending).map(({ status }) => status),
      };
      const following = Stream.fromSubscription(signals).pipe(
        Stream.mapEffect(() => changesAfter(cursor)),
        Stream.filter((jobs) => jobs.length > 0),
        Stream.map((jobs): JocaAudioUpdate => {
          cursor = jobs.at(-1)!.revision;
          return { reset: false, jobs };
        }),
      );
      return Stream.concat(Stream.succeed(first), following);
    }),
  );

  const prune = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    // The newest revision stays, so a client's cursor never runs ahead of the table.
    yield* sql`
      DELETE FROM joca_audio
      WHERE finished_at < ${now - FINISHED_KEPT_MS}
        AND revision < (SELECT MAX(revision) FROM joca_audio)
    `;
  });

  return { get, pending, update, enqueue, action, bytes, read, updates, prune };
});
export type AudioStore = Effect.Success<typeof makeStore>;
