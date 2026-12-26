import type { JocaAudioChanged, JocaAudioRecording, JocaAudioTarget } from "@t3tools/contracts";
import {
  jocaAudiosNextInLine,
  jocaAudioTranscriptionLimitMs,
  jocaAudioWords,
} from "@t3tools/shared/jocaAudio";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import type { AudioStore, Job, Transcript } from "./store.ts";

type Stage = "transcribe" | "prepare" | "deliver";

/** Why a step gave up, for the log; the person sees which step it was. */
export class AudioStepError extends Schema.TaggedError<AudioStepError>()("AudioStepError", {
  cause: Schema.Defect(),
}) {}

class NoSpeech extends Schema.TaggedError<NoSpeech>()("NoSpeech", {}) {}

/** What became of one delivery. Only `refused` needs the person. */
export type Delivery =
  | { readonly status: "sent"; readonly messageId: string }
  | { readonly status: "refused" }
  /** The chat was deleted, and its audios go with it. */
  | { readonly status: "gone" }
  | {
      readonly status: "waiting";
      readonly waitingFor: NonNullable<JocaAudioChanged["waitingFor"]>;
      /** The text left and no answer came. */
      readonly maybeSent: boolean;
    };

export interface AudioSteps {
  /** Cleanup runs on this machine's own model, which takes one text at a time. */
  readonly cleansLocally: Effect.Effect<boolean>;
  readonly transcribe: (
    recording: JocaAudioRecording,
    bytes: Uint8Array,
  ) => Effect.Effect<Transcript, AudioStepError>;
  readonly prepare: (
    recording: JocaAudioRecording,
    original: string,
  ) => Effect.Effect<string, AudioStepError>;
  /** Whether this machine can post there itself. A connected client delivers the rest. */
  readonly canDeliver: (target: JocaAudioTarget) => Effect.Effect<boolean>;
  /** How long a connected client has to take a delivery to another machine first. */
  readonly clientGrace: (target: JocaAudioTarget) => number;
  /** Repeating it for the same audio must not post twice. */
  readonly deliver: (
    recording: JocaAudioRecording,
    text: string,
  ) => Effect.Effect<Delivery, AudioStepError>;
}

/** Longer than a client waits for its own answer, so it has had its chance to say. */
const CLAIM_LAPSES_MS = 90_000;
const FIRST_RETRY_MS = 15_000;
const LAST_RETRY_MS = 5 * 60_000;

/** The names only: a cause may quote the words, and those never go to the log. */
function why(error: unknown): string {
  const names: Array<string> = [];
  for (let at = error; typeof at === "object" && at !== null && names.length < 8;) {
    names.push(String("_tag" in at ? at._tag : at.constructor.name));
    at = "cause" in at ? at.cause : null;
  }
  return names.join(" < ");
}

/** What can start now. `jobs` are in order of arrival. */
function nextJobs(
  jobs: ReadonlyArray<Job>,
  active: ReadonlyMap<string, Stage>,
  cleansLocally: boolean,
  mayDeliver: (status: JocaAudioChanged) => boolean,
): ReadonlyArray<{ readonly job: Job; readonly stage: Stage }> {
  const running = [...active.values()];
  let transcriberFree = !running.includes("transcribe");
  let cleanupSlots =
    (cleansLocally ? 1 : 3) - running.filter((stage) => stage === "prepare").length;
  const heads = jocaAudiosNextInLine(jobs.map(({ status }) => status));
  const starts: Array<{ job: Job; stage: Stage }> = [];
  for (const job of jobs) {
    const { state, jobId, intent } = job.status;
    if (active.has(jobId)) continue;
    if (state === "received" || state === "queued" || state === "transcribing") {
      if (transcriberFree) starts.push({ job, stage: "transcribe" });
      transcriberFree = false;
    } else if (state === "preparing" && cleanupSlots > 0) {
      starts.push({ job, stage: "prepare" });
      cleanupSlots -= 1;
    } else if (
      state === "ready" &&
      mayDeliver(job.status) &&
      heads.has(jobId) &&
      (intent === "send" || intent === "draft")
    ) {
      starts.push({ job, stage: "deliver" });
    }
  }
  return starts;
}

export const makeWorker = Effect.fn("JocaAudio.makeWorker")(function* (
  store: AudioStore,
  steps: AudioSteps,
  scope: Scope.Scope,
) {
  const active = new Map<string, Stage>();
  const claims = new Map<string, { readonly revision: number; readonly since: number }>();
  const retries = new Map<string, { readonly tries: number; readonly at: number }>();
  const fibers = new Map<string, Fiber.Fiber<void>>();
  const signals = yield* Queue.dropping<void>(1);
  const wake = Effect.asVoid(Queue.offer(signals, undefined));

  const transcribe = Effect.fn("JocaAudio.transcribeJob")(function* (
    jobId: string,
    recording: JocaAudioRecording,
  ) {
    const started = yield* store.update(jobId, (job) => ({
      ...job,
      status: { ...job.status, state: "transcribing" },
    }));
    if (!started) return;
    const transcript = yield* steps
      .transcribe(recording, yield* store.bytes(recording))
      .pipe(Effect.timeout(jocaAudioTranscriptionLimitMs(recording.byteLength)));
    if (!transcript.original.trim()) return yield* new NoSpeech();
    yield* store.update(jobId, (job) => ({
      ...job,
      transcript,
      status: { ...job.status, state: "preparing" },
    }));
  });

  const prepare = Effect.fn("JocaAudio.prepareJob")(function* (
    jobId: string,
    recording: JocaAudioRecording,
    original: string,
  ) {
    const cleaned = yield* steps.prepare(recording, original).pipe(
      Effect.timeout("60 seconds"),
      Effect.catch((cause) =>
        Effect.logWarning("Joca audio cleanup failed; the words go as they were said", {
          jobId,
          why: why(cause),
        }).pipe(Effect.as(null)),
      ),
    );
    yield* store.update(jobId, (job) => ({
      ...job,
      prepared: cleaned?.trim() ? cleaned : jocaAudioWords(recording.written, original),
      status: {
        ...job.status,
        state: "ready",
        ...(cleaned === null ? { errorCode: "cleanup" as const } : {}),
      },
    }));
  });

  const deliver = Effect.fn("JocaAudio.deliverJob")(function* (
    jobId: string,
    recording: JocaAudioRecording,
  ) {
    const { target } = recording;
    const latest = yield* store.get(jobId);
    if (latest?.status.state !== "ready") return;
    const { revision } = latest.status;
    if (latest.status.intent === "draft") {
      yield* store.update(jobId, (job) =>
        job.status.state === "ready" && job.status.intent === "draft"
          ? { ...job, status: { ...job.status, state: "draft" } }
          : null,
      );
      return;
    }
    const grace = steps.clientGrace(target);
    // An attempt cut short by a restart is ours to repeat; no client took it.
    if (grace > 0 && !latest.status.delivering) yield* Effect.sleep(grace);
    if (!(yield* steps.canDeliver(target))) {
      yield* store.update(jobId, (job) =>
        job.status.state === "ready" && !job.status.delivering && !job.status.waitingFor
          ? { ...job, status: { ...job.status, waitingFor: "link" } }
          : null,
      );
      return;
    }
    const taken = yield* store.update(jobId, ({ status, ...job }) => {
      // A claim still as it was when it lapsed is ours; a newer one belongs to its client.
      if (status.state !== "ready" || status.intent !== "send") return null;
      if (status.claimed && status.revision !== revision) return null;
      const { claimed: _claimed, waitingFor: _waitingFor, ...rest } = status;
      return { ...job, status: { ...rest, delivering: true } };
    });
    if (!taken || taken.prepared === null) return;
    const delivery = yield* steps.deliver(recording, taken.prepared).pipe(
      Effect.timeoutOrElse({
        duration: "60 seconds",
        orElse: () =>
          Effect.succeed<Delivery>({
            status: "waiting",
            waitingFor: "connection",
            maybeSent: true,
          }),
      }),
    );
    if (delivery.status === "waiting") {
      const agent = delivery.waitingFor === "agent";
      const tries = agent ? 0 : (retries.get(jobId)?.tries ?? 0) + 1;
      const wait = agent
        ? FIRST_RETRY_MS
        : Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** (tries - 1));
      retries.set(jobId, { tries, at: (yield* Clock.currentTimeMillis) + wait });
    } else retries.delete(jobId);
    yield* store.update(jobId, ({ status: { delivering: _delivering, ...status }, ...job }) => {
      switch (delivery.status) {
        case "waiting": {
          const { waitingFor, maybeSent } = delivery;
          return {
            ...job,
            status: { ...status, waitingFor, ...(maybeSent ? { maybeSent } : {}) },
          };
        }
        case "gone":
          return { ...job, status: { ...status, state: "cancelled" } };
        case "refused": {
          const { maybeSent: _maybeSent, ...rest } = status;
          return { ...job, status: { ...rest, state: "failed", errorCode: "delivery" } };
        }
        case "sent": {
          const { errorCode: _errorCode, maybeSent: _maybeSent, ...rest } = status;
          return {
            ...job,
            status: {
              ...rest,
              state: "delivered",
              receiptId: delivery.messageId,
              outcome: "sent",
            },
          };
        }
      }
    });
  });

  const process = Effect.fn("JocaAudio.process")(function* (job: Job, stage: Stage) {
    const { recording, status } = job;
    const { jobId } = status;
    if (!recording) return;
    const run = Effect.gen(function* () {
      if (stage === "transcribe") yield* transcribe(jobId, recording);
      else if (stage === "prepare")
        yield* prepare(jobId, recording, job.transcript?.original ?? "");
      else yield* deliver(jobId, recording);
    });
    yield* run.pipe(
      Effect.catch((error) =>
        Effect.logWarning("Joca audio stopped", { jobId, stage, why: why(error) }).pipe(
          Effect.andThen(
            store.update(jobId, ({ status: { delivering: _delivering, ...latest }, ...rest }) => ({
              ...rest,
              status: {
                ...latest,
                state: "failed",
                // Silence has nothing to deliver, so the chat does not wait for it.
                ...(error._tag === "NoSpeech" ? { skipped: true } : {}),
                errorCode:
                  error._tag === "NoSpeech"
                    ? "no-speech"
                    : stage === "deliver"
                      ? "delivery"
                      : stage === "transcribe"
                        ? "transcription"
                        : "storage",
              },
            })),
          ),
        ),
      ),
    );
  });

  const scan = Effect.gen(function* () {
    const jobs = yield* store.pending;
    if (jobs.length === 0) return;
    const now = yield* Clock.currentTimeMillis;
    const waiting = new Set(jobs.map(({ status }) => status.jobId));
    for (const known of [claims, retries])
      for (const jobId of known.keys()) if (!waiting.has(jobId)) known.delete(jobId);
    const mayDeliver = ({ jobId, claimed, revision }: JocaAudioChanged) => {
      if (!claimed) return now >= (retries.get(jobId)?.at ?? 0);
      const claim = claims.get(jobId);
      if (claim?.revision === revision) return now - claim.since >= CLAIM_LAPSES_MS;
      claims.set(jobId, { revision, since: now });
      return false;
    };
    const cleansLocally =
      jobs.some(({ status }) => status.state === "preparing") && (yield* steps.cleansLocally);
    for (const { job, stage } of nextJobs(jobs, active, cleansLocally, mayDeliver)) {
      const { jobId } = job.status;
      active.set(jobId, stage);
      const fiber = yield* process(job, stage).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("Joca audio could not save its progress", { jobId, stage, cause }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            active.delete(jobId);
            fibers.delete(jobId);
          }).pipe(Effect.andThen(wake)),
        ),
        Effect.forkIn(scope),
      );
      if (active.has(jobId)) fibers.set(jobId, fiber);
    }
  });

  /** Looks again on every change, and now and then in case one was missed. */
  const run = scan.pipe(
    Effect.catchCause((cause) => Effect.logError("Joca audio could not read its queue", { cause })),
    Effect.andThen(Queue.take(signals).pipe(Effect.timeoutOption("15 seconds"))),
    Effect.forever,
  );

  /** Frees the engine from an audio nobody wants any more. */
  const interrupt = (jobId: string) =>
    Effect.suspend(() => {
      const fiber = fibers.get(jobId);
      return fiber ? Effect.asVoid(Effect.forkIn(Fiber.interrupt(fiber), scope)) : Effect.void;
    });

  return { run, wake, interrupt };
});
