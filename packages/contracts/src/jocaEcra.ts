/** Contracts for screen recording with voice, selection, unified message output and recovery. */
import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  PositiveInt,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { OrchestrationV2ThreadLaunchInput } from "./orchestrationV2.ts";
import { SpeechAudioEncoding, SpeechTranscriptionOptions } from "./speech.ts";

/** Antigravity is only ever used when the person picks it. */
export const JocaScreenPreparationPolicy = Schema.Literals([
  "gemini-if-connected",
  "antigravity",
  "local",
]);
export type JocaScreenPreparationPolicy = typeof JocaScreenPreparationPolicy.Type;

export const JocaScreenSourceKind = Schema.Literals(["screen", "window", "region"]);
export type JocaScreenSourceKind = typeof JocaScreenSourceKind.Type;

export const JocaScreenBounds = Schema.Struct({
  x: Schema.Int,
  y: Schema.Int,
  width: PositiveInt,
  height: PositiveInt,
});
export type JocaScreenBounds = typeof JocaScreenBounds.Type;

export const JocaScreenSource = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  name: Schema.String.check(Schema.isMaxLength(300)),
  kind: Schema.Literals(["screen", "window"]),
  displayId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(100))),
  bounds: Schema.optionalKey(JocaScreenBounds),
  scaleFactor: Schema.optionalKey(Schema.Finite),
  thumbnailDataUrl: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2_000_000))),
});
export type JocaScreenSource = typeof JocaScreenSource.Type;

/** Shared by Recording and Wave-3 Live (`joca.screen.selectionChanged`). */
export const JocaScreenSelection = Schema.Struct({
  sessionId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  surfaceId: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  kind: JocaScreenSourceKind,
  label: Schema.String.check(Schema.isMaxLength(300)),
  region: JocaScreenBounds,
  scale: Schema.Finite,
  revision: NonNegativeInt,
});
export type JocaScreenSelection = typeof JocaScreenSelection.Type;

/** Shared by Recording, Live and Control (`joca.screen.moment`). Normalized 0..1 coordinates. */
export const JocaScreenMomentEvent = Schema.Struct({
  sessionId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  atMs: NonNegativeInt,
  frameRef: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
  cropRef: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
  x: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  y: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  elementRef: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
});
export type JocaScreenMomentEvent = typeof JocaScreenMomentEvent.Type;

export const JocaScreenCommand = Schema.Literals([
  "start",
  "pause",
  "resume",
  "stop",
  "send",
  "cancel",
]);
export type JocaScreenCommand = typeof JocaScreenCommand.Type;

export const JocaScreenSessionPhase = Schema.Literals([
  "idle",
  "picking",
  "recording",
  "paused",
  "reviewing",
  "preparing",
  "failed",
]);
export type JocaScreenSessionPhase = typeof JocaScreenSessionPhase.Type;

export const JocaScreenSessionState = Schema.Struct({
  sessionId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  phase: JocaScreenSessionPhase,
  selection: Schema.NullOr(JocaScreenSelection),
  elapsedMs: NonNegativeInt,
  paused: Schema.Boolean,
  revision: NonNegativeInt,
  action: Schema.optionalKey(JocaScreenCommand),
  error: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(400))),
});
export type JocaScreenSessionState = typeof JocaScreenSessionState.Type;

export const JocaScreenElementBounds = Schema.Struct({
  x: Schema.Int,
  y: Schema.Int,
  width: NonNegativeInt,
  height: NonNegativeInt,
});
export type JocaScreenElementBounds = typeof JocaScreenElementBounds.Type;

export const JocaScreenRawElement = Schema.Struct({
  selector: Schema.optionalKey(Schema.NullOr(Schema.String)),
  role: Schema.optionalKey(Schema.NullOr(Schema.String)),
  text: Schema.optionalKey(Schema.NullOr(Schema.String)),
  app: Schema.optionalKey(Schema.NullOr(Schema.String)),
  windowTitle: Schema.optionalKey(Schema.NullOr(Schema.String)),
  bounds: Schema.optionalKey(Schema.NullOr(JocaScreenElementBounds)),
});
export type JocaScreenRawElement = typeof JocaScreenRawElement.Type;

export const JocaScreenMouseSample = Schema.Struct({
  tMs: NonNegativeInt,
  x: Schema.Int,
  y: Schema.Int,
  element: Schema.optionalKey(Schema.NullOr(JocaScreenRawElement)),
});
export type JocaScreenMouseSample = typeof JocaScreenMouseSample.Type;

export const JocaScreenMouseClick = Schema.Struct({
  tMs: NonNegativeInt,
  x: Schema.Int,
  y: Schema.Int,
  button: Schema.optionalKey(Schema.Literals(["left", "right", "middle"])),
  element: Schema.optionalKey(Schema.NullOr(JocaScreenRawElement)),
  /** Only for a drag: when the button was let go. */
  upMs: Schema.optionalKey(NonNegativeInt),
  /** Not a click: the person pressed the shortcut that marks a moment. */
  mark: Schema.optionalKey(Schema.Boolean),
});
export type JocaScreenMouseClick = typeof JocaScreenMouseClick.Type;

export const JocaScreenTimeline = Schema.Struct({
  width: PositiveInt,
  height: PositiveInt,
  durationMs: NonNegativeInt,
  appName: Schema.optionalKey(Schema.String),
  windowTitle: Schema.optionalKey(Schema.String),
  pageUrl: Schema.optionalKey(Schema.String),
  samples: Schema.Array(JocaScreenMouseSample),
  clicks: Schema.Array(JocaScreenMouseClick),
});
export type JocaScreenTimeline = typeof JocaScreenTimeline.Type;

export const JocaScreenVia = Schema.Literals(["local", "gemini", "antigravity"]);
export type JocaScreenVia = typeof JocaScreenVia.Type;

export const JocaScreenMomentReason = Schema.Literals([
  "deitico",
  "clique",
  "paragem",
  "mudanca_ecra",
  "modelo_video",
  "marca",
]);
export type JocaScreenMomentReason = typeof JocaScreenMomentReason.Type;

export const JocaScreenImageFile = Schema.Struct({
  path: Schema.String,
  attachmentId: Schema.optionalKey(Schema.String),
  mimeType: Schema.String,
  largura: PositiveInt,
  altura: PositiveInt,
  bytes: NonNegativeInt,
});
export type JocaScreenImageFile = typeof JocaScreenImageFile.Type;

export const JocaScreenTranscriptSegment = Schema.Struct({
  id: Schema.String,
  t0Ms: NonNegativeInt,
  t1Ms: NonNegativeInt,
  texto: Schema.String,
  momentosIds: Schema.Array(Schema.String),
});
export type JocaScreenTranscriptSegment = typeof JocaScreenTranscriptSegment.Type;

export const JocaScreenTranscriptWord = Schema.Struct({
  palavra: Schema.String,
  t0Ms: NonNegativeInt,
  t1Ms: NonNegativeInt,
});
export type JocaScreenTranscriptWord = typeof JocaScreenTranscriptWord.Type;

export const JocaScreenMomentElement = Schema.Struct({
  app: Schema.String,
  janela: Schema.String,
  seletor: Schema.NullOr(Schema.String),
  papel: Schema.NullOr(Schema.String),
  texto: Schema.NullOr(Schema.String),
  bounds: Schema.NullOr(JocaScreenElementBounds),
});
export type JocaScreenMomentElement = typeof JocaScreenMomentElement.Type;

export const JocaScreenMoment = Schema.Struct({
  id: Schema.String,
  timestampMs: NonNegativeInt,
  timestampLabel: Schema.String.check(Schema.isPattern(/^[0-9]{2}:[0-9]{2}$/)),
  motivos: Schema.Array(JocaScreenMomentReason),
  palavraDeitica: Schema.optionalKey(Schema.NullOr(Schema.String)),
  frase: Schema.String,
  descricao: Schema.String,
  /** Null when the mouse was not followed; a click may still be known by its time. */
  cursor: Schema.NullOr(
    Schema.Struct({
      x: Schema.Int,
      y: Schema.Int,
      clique: Schema.Boolean,
    }),
  ),
  elemento: Schema.optionalKey(Schema.NullOr(JocaScreenMomentElement)),
  imagens: Schema.Struct({
    inteira: JocaScreenImageFile,
    /** Missing when nobody knows where the mouse was. */
    perto: Schema.optionalKey(JocaScreenImageFile),
  }),
});
export type JocaScreenMoment = typeof JocaScreenMoment.Type;

export const JocaScreenChatBlock = Schema.Union([
  Schema.Struct({
    tipo: Schema.Literal("texto"),
    texto: Schema.String,
  }),
  Schema.Struct({
    tipo: Schema.Literal("imagem"),
    momentoId: Schema.String,
    variante: Schema.Literals(["inteira", "perto"]),
    path: Schema.String,
    attachmentId: Schema.optionalKey(Schema.String),
    legenda: Schema.String,
  }),
]);
export type JocaScreenChatBlock = typeof JocaScreenChatBlock.Type;

export const JocaScreenRecordingMessage = Schema.Struct({
  versao: Schema.Literal(1),
  via: JocaScreenVia,
  modelo: Schema.String,
  gravacao: Schema.Struct({
    videoPath: Schema.String,
    videoAttachmentId: Schema.optionalKey(Schema.String),
    duracaoMs: NonNegativeInt,
    largura: PositiveInt,
    altura: PositiveInt,
    tamanhoBytes: NonNegativeInt,
    appOrigem: Schema.optionalKey(Schema.String),
    tituloJanela: Schema.optionalKey(Schema.String),
    pageUrl: Schema.optionalKey(Schema.String),
  }),
  transcricao: Schema.Struct({
    lingua: Schema.String,
    texto: Schema.String,
    textoOriginal: Schema.optionalKey(Schema.String),
    segmentos: Schema.Array(JocaScreenTranscriptSegment),
    palavras: Schema.optionalKey(Schema.Array(JocaScreenTranscriptWord)),
  }),
  momentos: Schema.Array(JocaScreenMoment),
  mensagemChat: Schema.Struct({
    textoComMarcas: Schema.String,
    blocos: Schema.Array(JocaScreenChatBlock),
    videoAnexo: Schema.Struct({
      path: Schema.String,
      attachmentId: Schema.optionalKey(Schema.String),
      mimeType: Schema.String,
      bytes: NonNegativeInt,
    }),
  }),
});
export type JocaScreenRecordingMessage = typeof JocaScreenRecordingMessage.Type;

export const JocaScreenRecordStatus = Schema.Literals([
  "capturing",
  "reviewing",
  "preparing",
  "ready",
  "sent",
  "failed",
  "deleted",
]);
export type JocaScreenRecordStatus = typeof JocaScreenRecordStatus.Type;

export const JocaScreenRecord = Schema.Struct({
  recordingId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  threadId: Schema.NullOr(ThreadId),
  messageId: Schema.NullOr(MessageId),
  status: JocaScreenRecordStatus,
  policy: JocaScreenPreparationPolicy,
  videoAttachmentId: Schema.NullOr(Schema.String),
  trimStartMs: NonNegativeInt,
  trimEndMs: Schema.NullOr(NonNegativeInt),
  message: Schema.NullOr(JocaScreenRecordingMessage),
  fallbackReason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  error: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type JocaScreenRecord = typeof JocaScreenRecord.Type;

export const JocaScreenTranscript = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(120_000)),
  words: Schema.Array(JocaScreenTranscriptWord).check(Schema.isMaxLength(20_000)),
});
export type JocaScreenTranscript = typeof JocaScreenTranscript.Type;

export const JocaScreenTranscribeInput = Schema.Struct({
  /** A pending upload with 16 kHz mono 16-bit samples. It is deleted once read. */
  audioRef: TrimmedNonEmptyString.check(Schema.isMaxLength(2048)),
  speechOptions: Schema.optionalKey(SpeechTranscriptionOptions),
});
export type JocaScreenTranscribeInput = typeof JocaScreenTranscribeInput.Type;

export const JocaScreenCancelInput = Schema.Struct({
  jobId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
});
export type JocaScreenCancelInput = typeof JocaScreenCancelInput.Type;

/** Matches `fronteiras.md` §4 `joca.screenPrepare({jobId,videoRef,timelineRef,policy})` plus rich inputs. */
/** What a chat that has no message yet needs to start with the recording as its first one. */
export const JocaScreenNewChat = Schema.Struct({
  projectId: OrchestrationV2ThreadLaunchInput.fields.projectId,
  modelSelection: OrchestrationV2ThreadLaunchInput.fields.modelSelection,
  runtimeMode: OrchestrationV2ThreadLaunchInput.fields.runtimeMode,
  interactionMode: OrchestrationV2ThreadLaunchInput.fields.interactionMode,
  workspaceStrategy: OrchestrationV2ThreadLaunchInput.fields.workspaceStrategy,
  group: OrchestrationV2ThreadLaunchInput.fields.group,
});
export type JocaScreenNewChat = typeof JocaScreenNewChat.Type;

export const JocaScreenPrepareInput = Schema.Struct({
  jobId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  threadId: Schema.optionalKey(ThreadId),
  /** Attachment id or local recording file reference. */
  videoRef: TrimmedNonEmptyString.check(Schema.isMaxLength(2048)),
  /** Timeline reference id or inline JSON serialized timeline. */
  timelineRef: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4_000_000))),
  timeline: Schema.optionalKey(JocaScreenTimeline),
  audioRef: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
  audioEncoding: Schema.optionalKey(SpeechAudioEncoding),
  policy: JocaScreenPreparationPolicy,
  trimStartMs: Schema.optionalKey(NonNegativeInt),
  trimEndMs: Schema.optionalKey(NonNegativeInt),
  language: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(20))),
  speechOptions: Schema.optionalKey(SpeechTranscriptionOptions),
  /** What `joca.screenTranscribe` heard in the uncut recording, so it is not transcribed twice. */
  transcript: Schema.optionalKey(JocaScreenTranscript),
  editedTranscript: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(120_000))),
  /** The person chose to send even though the voice could not become text. */
  allowWithoutTranscript: Schema.optionalKey(Schema.Boolean),
  /** The language of the texts written around the recording, such as `pt-PT`. */
  textLanguage: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(20))),
  sendToThread: Schema.optionalKey(Schema.Boolean),
  modelSelection: Schema.optionalKey(ModelSelection),
  /** Used only while the server does not know `threadId`. */
  newChat: Schema.optionalKey(JocaScreenNewChat),
});
export type JocaScreenPrepareInput = typeof JocaScreenPrepareInput.Type;

export const JocaScreenPrepareResult = Schema.Struct({
  recordingId: TrimmedNonEmptyString,
  moments: Schema.Array(JocaScreenMoment),
  transcriptRef: Schema.String,
  message: JocaScreenRecordingMessage,
  sentMessageId: Schema.NullOr(MessageId),
  fallbackReason: Schema.NullOr(Schema.String),
});
export type JocaScreenPrepareResult = typeof JocaScreenPrepareResult.Type;

export const JocaScreenGetInput = Schema.Struct({
  recordingId: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
  messageId: Schema.optionalKey(MessageId),
});
export type JocaScreenGetInput = typeof JocaScreenGetInput.Type;

export const JocaScreenListInput = Schema.Struct({
  threadId: ThreadId,
});
export type JocaScreenListInput = typeof JocaScreenListInput.Type;

export const JocaScreenListResult = Schema.Struct({
  recordings: Schema.Array(JocaScreenRecord),
});
export type JocaScreenListResult = typeof JocaScreenListResult.Type;

export const JocaScreenDeleteInput = Schema.Struct({
  recordingId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
});
export type JocaScreenDeleteInput = typeof JocaScreenDeleteInput.Type;

/** FFmpeg on the machine that prepares recordings: its own, or the one downloaded from here. */
export const JocaScreenVideoTool = Schema.Struct({
  state: Schema.Literals(["system", "downloaded", "downloading", "missing", "unsupported"]),
  /** Size of the download, 0 when this machine has none to offer. */
  totalBytes: NonNegativeInt,
  downloadedBytes: NonNegativeInt,
  /** Why the last download stopped. */
  problem: Schema.NullOr(Schema.Literals(["connection", "disk", "file"])),
});
export type JocaScreenVideoTool = typeof JocaScreenVideoTool.Type;

export const JocaScreenVideoToolInput = Schema.Struct({
  action: Schema.Literals(["download", "cancel", "remove"]),
});
export type JocaScreenVideoToolInput = typeof JocaScreenVideoToolInput.Type;

export const JocaScreenStatusResult = Schema.Struct({
  geminiConnected: Schema.Boolean,
  antigravityAvailable: Schema.Boolean,
  videoTool: JocaScreenVideoTool,
});
export type JocaScreenStatusResult = typeof JocaScreenStatusResult.Type;

export class JocaScreenError extends Schema.TaggedError<JocaScreenError>()("JocaScreenError", {
  reason: Schema.Literals([
    "not-found",
    "invalid",
    "unavailable",
    "busy",
    "cancelled",
    "io",
    "storage",
    "transcription",
    "video-tool",
  ]),
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

/** Desktop recoverable draft left on disk if the app was terminated mid-recording. */
export const JocaDesktopRecoverableRecording = Schema.Struct({
  sessionId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  threadId: Schema.NullOr(Schema.String),
  videoPath: Schema.String,
  audioPath: Schema.NullOr(Schema.String),
  timelinePath: Schema.NullOr(Schema.String),
  durationMs: NonNegativeInt,
  width: PositiveInt,
  height: PositiveInt,
  bytes: NonNegativeInt,
  mimeType: Schema.String,
  updatedAt: IsoDateTime,
  label: Schema.optionalKey(Schema.String),
});
export type JocaDesktopRecoverableRecording = typeof JocaDesktopRecoverableRecording.Type;
