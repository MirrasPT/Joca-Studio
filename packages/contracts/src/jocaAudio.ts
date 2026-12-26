import * as Schema from "effect/Schema";

import { EnvironmentId, NonNegativeInt, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInteractionMode, RuntimeMode } from "./providerPolicy.ts";
import {
  JocaSpeechCleanupChatContext,
  SpeechPostProcessingOptions,
  SpeechTranscriptionOptions,
} from "./speech.ts";

const Ref = TrimmedNonEmptyString.check(Schema.isMaxLength(512));

/** Fixed when the recording starts, so leaving the chat never moves its audio. */
export const JocaAudioTarget = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("thread"),
    environmentId: EnvironmentId,
    threadId: ThreadId,
    draftId: Schema.optionalKey(Ref),
  }),
  Schema.Struct({
    kind: Schema.Literal("draft"),
    environmentId: EnvironmentId,
    draftId: Ref,
  }),
  Schema.Struct({
    kind: Schema.Literal("note"),
    environmentId: EnvironmentId,
    resourceRef: Ref,
    noteId: Ref,
  }),
  Schema.Struct({ kind: Schema.Literal("external"), deviceId: Ref, focusToken: Ref }),
]);
export type JocaAudioTarget = typeof JocaAudioTarget.Type;

export const JocaAudioState = Schema.Literals([
  "capturing",
  "saved",
  "uploading",
  "received",
  "queued",
  "transcribing",
  "preparing",
  "ready",
  "delivered",
  "failed",
  "cancelled",
  "draft",
]);
export type JocaAudioState = typeof JocaAudioState.Type;

/**
 * `send` posts the text, `draft` leaves it in the composer, `review` and `paste` wait for the
 * client that asked for them.
 */
export const JocaAudioIntent = Schema.Literals(["send", "draft", "review", "paste"]);
export type JocaAudioIntent = typeof JocaAudioIntent.Type;

const JobId = Schema.String.check(Schema.isUUID());
const identity = {
  /** Made by the recorder. Sending the same one again never makes a second message. */
  jobId: JobId,
  target: JocaAudioTarget,
  /** When the recording started, in ms. Orders the audios of one chat across devices. */
  sequence: NonNegativeInt,
  source: Schema.Literals(["dictation", "external", "recording", "live", "control", "note"]),
};

/** The text on each side of the dictated words, with the spaces between them. */
export const JocaAudioWritten = Schema.Struct({
  before: Schema.String.check(Schema.isMaxLength(100_000)),
  after: Schema.String.check(Schema.isMaxLength(100_000)),
});
export type JocaAudioWritten = typeof JocaAudioWritten.Type;

/** How the composer would have sent it: as the chat has it when absent. */
const delivery = {
  modelSelection: Schema.optionalKey(ModelSelection),
  steer: Schema.optionalKey(Schema.Boolean),
  runtimeMode: Schema.optionalKey(RuntimeMode),
  interactionMode: Schema.optionalKey(ProviderInteractionMode),
  /** When the recording started, by the chat machine's clock. Absent while that is unknown. */
  saidAt: Schema.optionalKey(NonNegativeInt),
  /** The device the person spoke to, as they know it. */
  device: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
};

export const JocaAudioRecording = Schema.Struct({
  ...identity,
  intent: JocaAudioIntent,
  translatorMode: Schema.optionalKey(Schema.Literals(["auto", "button", "off"])),
  assetRef: Ref,
  videoRef: Schema.optionalKey(Ref),
  timelineRef: Schema.optionalKey(Ref),
  timestamps: Schema.optionalKey(Schema.Literals(["none", "word"])),
  encoding: Schema.Literals(["float32", "pcm16", "m4a"]),
  byteLength: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1024 * 1024 * 1024 })),
  options: SpeechTranscriptionOptions,
  cleanup: Schema.NullOr(SpeechPostProcessingOptions),
  ...delivery,
  /** What was already in the composer when the person pressed Send. It goes in the same message. */
  written: Schema.optionalKey(JocaAudioWritten),
});
export type JocaAudioRecording = typeof JocaAudioRecording.Type;

/** What the cleanup model may read about the chat. Kept in memory only, never stored. */
export const JocaAudioCleanupContext = Schema.Struct({
  draft: Schema.optionalKey(
    Schema.Struct({
      text: Schema.String.check(Schema.isMaxLength(8_000)),
      selection: Schema.Struct({ start: Schema.Number, end: Schema.Number }),
    }),
  ),
  chat: Schema.optionalKey(JocaSpeechCleanupChatContext),
});
export type JocaAudioCleanupContext = typeof JocaAudioCleanupContext.Type;

export const JOCA_AUDIO_CHUNK_BYTES = 192 * 1024;
const AudioChunk = Schema.String.check(Schema.isMaxLength((JOCA_AUDIO_CHUNK_BYTES * 4) / 3));

/** One chunk of a recording. Only the reply to the last one says `received`. */
export const JocaAudioEnqueue = Schema.Struct({
  ...JocaAudioRecording.fields,
  offset: NonNegativeInt,
  data: AudioChunk,
  context: Schema.optionalKey(JocaAudioCleanupContext),
});
export type JocaAudioEnqueue = typeof JocaAudioEnqueue.Type;

export const JocaAudioWord = Schema.Struct({
  text: Schema.String,
  t0Ms: Schema.Number,
  t1Ms: Schema.Number,
});
export type JocaAudioWord = typeof JocaAudioWord.Type;

const JocaAudioOutcome = Schema.Literals(["sent", "draft", "pasted", "copied", "reviewed"]);

/** `joca.audio.changed`: where one audio stands. A higher `revision` wins. */
export const JocaAudioChanged = Schema.Struct({
  ...identity,
  revision: NonNegativeInt,
  state: JocaAudioState,
  intent: JocaAudioIntent,
  encoding: JocaAudioRecording.fields.encoding,
  byteLength: NonNegativeInt,
  receivedBytes: NonNegativeInt,
  errorCode: Schema.optionalKey(
    Schema.Literals(["transcription", "no-speech", "cleanup", "delivery", "storage"]),
  ),
  /** It goes with something the person had typed, which must never get stuck in it. */
  hasWritten: Schema.optionalKey(Schema.Boolean),
  /** The person let the chat's next audios go ahead of this one. */
  skipped: Schema.optionalKey(Schema.Boolean),
  delivering: Schema.optionalKey(Schema.Boolean),
  /** A connected client took the delivery to another machine, so only clients may finish it. */
  claimed: Schema.optionalKey(Schema.Boolean),
  /**
   * Why a finished text is not in its chat yet. `connection` is tried again by itself; `link` and
   * `access` wait for one of the person's own devices, or for a broader link between the machines.
   * `agent` is a mode change the chat only takes once its agent stops.
   */
  waitingFor: Schema.optionalKey(Schema.Literals(["connection", "link", "access", "agent"])),
  /** A delivery got no answer, so the text may be in the chat already. */
  maybeSent: Schema.optionalKey(Schema.Boolean),
  /** The person was told this one had been waiting for a long time. */
  reminded: Schema.optionalKey(Schema.Boolean),
  receiptId: Schema.optionalKey(Ref),
  outcome: Schema.optionalKey(JocaAudioOutcome),
});
export type JocaAudioChanged = typeof JocaAudioChanged.Type;

/** `reset` replaces everything the client knew with every unfinished audio. */
export const JocaAudioUpdate = Schema.Struct({
  reset: Schema.Boolean,
  jobs: Schema.Array(JocaAudioChanged),
});
export type JocaAudioUpdate = typeof JocaAudioUpdate.Type;

export const JocaAudioDetails = Schema.Struct({
  ...JocaAudioChanged.fields,
  original: Schema.optionalKey(Schema.String),
  cleaned: Schema.optionalKey(Schema.String),
  words: Schema.optionalKey(Schema.Array(JocaAudioWord)),
  ...delivery,
  written: Schema.optionalKey(JocaAudioWritten),
});
export type JocaAudioDetails = typeof JocaAudioDetails.Type;

export const JocaAudioGetInput = Schema.Struct({ jobId: JobId });
export type JocaAudioGetInput = typeof JocaAudioGetInput.Type;

export const JocaAudioSubscribeInput = Schema.Struct({ afterRevision: NonNegativeInt });
export type JocaAudioSubscribeInput = typeof JocaAudioSubscribeInput.Type;

export const JocaAudioReadInput = Schema.Struct({ jobId: JobId, offset: NonNegativeInt });
export type JocaAudioReadInput = typeof JocaAudioReadInput.Type;
/** The stored chunk at `offset`; `next` is null after the last one. */
export const JocaAudioReadResult = Schema.Struct({
  data: AudioChunk,
  next: Schema.NullOr(NonNegativeInt),
});
export type JocaAudioReadResult = typeof JocaAudioReadResult.Type;

export const JocaAudioAction = Schema.Struct({
  jobId: JobId,
  /**
   * `claim`, `release` and `fail` belong to a client delivering to another machine. A receipt on
   * `send` or `draft` says it already did; on `cancel`, who takes back what was typed. `keep`
   * answers a draft without words: the client has nowhere to put the recording, so it stays here.
   */
  action: Schema.Literals([
    "cancel",
    "keep",
    "retry",
    "draft",
    "skip",
    "remind",
    "send",
    "claim",
    "release",
    "fail",
  ]),
  expectedRevision: NonNegativeInt,
  receiptId: Schema.optionalKey(Ref),
  outcome: Schema.optionalKey(JocaAudioOutcome),
  waitingFor: Schema.optionalKey(Schema.Literal("agent")),
});
export type JocaAudioAction = typeof JocaAudioAction.Type;

/** The finished text of an audio on another machine, for a chat on this one. */
export const JocaAudioPost = Schema.Struct({
  threadId: ThreadId,
  text: Schema.String,
  jobId: JobId,
  /** When it was said, by this machine's clock. A mode given after that stands; unknown, no gain. */
  saidAt: Schema.optionalKey(NonNegativeInt),
  modelSelection: delivery.modelSelection,
  steer: delivery.steer,
  runtimeMode: delivery.runtimeMode,
  interactionMode: delivery.interactionMode,
});
export type JocaAudioPost = typeof JocaAudioPost.Type;

export const JocaAudioPosted = Schema.Struct({
  /**
   * `refused` is the chat's answer, never a lost connection; `gone` is a deleted chat; `busy` waits
   * for the agent to stop.
   */
  status: Schema.Literals(["sent", "refused", "gone", "busy"]),
  messageId: Schema.optionalKey(Schema.String),
});
export type JocaAudioPosted = typeof JocaAudioPosted.Type;

/**
 * The message an audio becomes, and the command that posts it: the same wherever, and however
 * often, it is sent. The chat's machine keeps a refusal under the id for good, so only a refusal
 * it has on record moves on to the next one.
 */
export const jocaAudioMessageId = (jobId: string, refusals = 0) =>
  refusals === 0 ? `joca-audio:${jobId}` : `joca-audio:${jobId}:${refusals}`;

export class JocaAudioError extends Schema.TaggedError<JocaAudioError>()("JocaAudioError", {
  reason: Schema.Literals(["conflict", "invalid", "missing", "unavailable", "storage"]),
}) {
  override get message() {
    switch (this.reason) {
      case "conflict":
        return "This audio changed meanwhile.";
      case "invalid":
        return "This audio can't do that now.";
      case "missing":
        return "This audio is no longer here.";
      case "unavailable":
        return "This audio's chat isn't available.";
      case "storage":
        return "This machine couldn't save the audio.";
    }
  }
}
