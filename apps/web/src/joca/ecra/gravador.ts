/**
 * Screen + microphone recorder with unified monotonic clock and bounded-memory chunk streaming.
 * On Desktop, every 2-second MediaRecorder chunk is flushed straight to disk via `ponteDoEcra`
 * so a 10-minute recording stays in O(1) RAM and survives a sudden app kill.
 */
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { publishJocaScreenSelection } from "@t3tools/client-runtime/state/joca-ecra";
import {
  atomCommandFailureMessage,
  isAtomCommandOutcomeUnknown,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  JocaScreenError,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  type ClientSettings,
  type EnvironmentId,
  type JocaScreenBounds,
  type JocaScreenNewChat,
  type JocaScreenPreparationPolicy,
  type JocaScreenPrepareResult,
  type JocaScreenSelection,
  type JocaScreenTimeline,
  type JocaScreenTranscript,
  type JocaScreenTranscriptWord,
  type ModelSelection,
  type SpeechCustomWords,
  type SpeechTranscriptionOptions,
  type ThreadId,
} from "@t3tools/contracts";
import { createJocaScreenClock } from "@t3tools/shared/jocaEcraClock";
import { resolveSpeechVocabulary } from "@t3tools/shared/speech";
import * as Schema from "effect/Schema";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { chooseRecordingMicrophone } from "~/speech/browserMicrophones";
import { requestMicrophone } from "~/speech/requestMicrophone";
import { attachmentEnvironment } from "~/state/attachments";
import { readPreparedConnection } from "~/state/session";
import { setJocaScreenRecordingActive, screenCommands } from "./estado";
import { ponteDoEcra, type ScreenRecordingLabels } from "./ponte";
import { captureVoice, VOICE_BYTES_PER_MS, type VoiceCapture } from "./voz";

const CHUNK_TIMESLICE_MS = 2000;
const TARGET_FPS = 15;
/** A minimized window may never send a picture. */
const FIRST_PICTURE_WAIT_MS = 5_000;
/** A picture shows the screen as it was a moment before: 130 to 230 ms measured on Windows. */
const CAPTURE_DELAY_MS = 180;
// ~500 kbps video + 64 kbps audio (~4.2 MB/min) keeps a full 10-minute recording under 46 MB.
const TARGET_VIDEO_BPS = 500_000;
const TARGET_AUDIO_BPS = 64_000;
const MAX_CAPTURE_WIDTH = 1920;
const MAX_CAPTURE_HEIGHT = 1080;

/** Auto-stop ceiling safely under the 50 MB chat attachment cap (`PROVIDER_SEND_TURN_MAX_FILE_BYTES`). */
export const SCREEN_RECORDING_MAX_BYTES = 46 * 1024 * 1024;
/** Early warning threshold (~2–2.5 minutes before hitting 46 MB at ~4.2 MB/min). */
export const SCREEN_RECORDING_WARN_BYTES = 36 * 1024 * 1024;

/** Why a recording did not go out. The host says each one in the person's language. */
const ScreenSendProblem = Schema.Literals([
  "unreachable",
  "transcription",
  "voice-model",
  "video-tool",
  "cancelled",
  "too-large",
  "other",
]);
export type ScreenSendProblem = typeof ScreenSendProblem.Type;

export class ScreenSendError extends Schema.TaggedError<ScreenSendError>()("ScreenSendError", {
  problem: ScreenSendProblem,
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

export const isScreenSendError = Schema.is(ScreenSendError);

export const screenSendError = (problem: ScreenSendProblem, detail: string, cause?: unknown) =>
  new ScreenSendError({ problem, detail, ...(cause === undefined ? {} : { cause }) });

const isJocaScreenError = Schema.is(JocaScreenError);

function commandProblem(
  result: Parameters<typeof isAtomCommandOutcomeUnknown>[0] &
    Parameters<typeof squashAtomCommandFailure>[0],
): ScreenSendError {
  const error = squashAtomCommandFailure(result);
  const detail = atomCommandFailureMessage(result);
  if (isJocaScreenError(error)) {
    const { reason } = error;
    return screenSendError(
      reason === "transcription" || reason === "video-tool" || reason === "cancelled"
        ? reason
        : "other",
      detail,
      error,
    );
  }
  return screenSendError(
    isAtomCommandOutcomeUnknown(result) ? "unreachable" : "other",
    detail,
    error,
  );
}

export interface RecordingSizeLimits {
  readonly warnBytes: number;
  readonly maxBytes: number;
}

export function createRecordingSizeGuard(
  limits: RecordingSizeLimits = {
    warnBytes: SCREEN_RECORDING_WARN_BYTES,
    maxBytes: SCREEN_RECORDING_MAX_BYTES,
  },
) {
  let recordedBytes = 0;
  let warned = false;
  let reached = false;
  return {
    addChunk(chunkBytes: number): {
      readonly recordedBytes: number;
      readonly triggerWarning: boolean;
      readonly triggerLimit: boolean;
    } {
      recordedBytes += Math.max(0, chunkBytes);
      const triggerWarning = !warned && recordedBytes >= limits.warnBytes;
      if (triggerWarning) warned = true;
      const triggerLimit = !reached && recordedBytes >= limits.maxBytes;
      if (triggerLimit) reached = true;
      return { recordedBytes, triggerWarning, triggerLimit };
    },
    currentBytes(): number {
      return recordedBytes;
    },
  };
}

/** Builds `SpeechTranscriptionOptions` from the user's real voice settings (never hardcoding "pt"). */
export function buildScreenSpeechOptions(
  settings: Pick<
    ClientSettings,
    | "speechLanguage"
    | "speechTranslateToEnglish"
    | "speechCustomWords"
    | "speechRemoveFillerWords"
    | "speechSilenceFiltering"
    | "speechCorrectionWord"
  >,
  projectWords: SpeechCustomWords = [],
  projectName?: string,
): SpeechTranscriptionOptions {
  const { speechCustomWords, speechHints } = resolveSpeechVocabulary({
    personal: settings.speechCustomWords,
    project: projectWords,
    hints: [settings.speechCorrectionWord ?? "", projectName ?? ""],
  });
  return {
    speechLanguage: settings.speechLanguage,
    speechTranslateToEnglish: settings.speechTranslateToEnglish,
    speechCustomWords,
    ...(speechHints.length > 0 ? { speechHints } : {}),
    speechRemoveFillerWords: settings.speechRemoveFillerWords,
    ...(settings.speechCorrectionWord?.trim()
      ? { speechCorrectionWord: settings.speechCorrectionWord }
      : {}),
    speechSilenceFiltering: settings.speechSilenceFiltering,
  };
}

export interface FinishedScreenCapture {
  readonly sessionId: string;
  readonly mimeType: string;
  readonly durationMs: number;
  readonly width: number;
  readonly height: number;
  readonly timeline: JocaScreenTimeline;
  /** Preview URL for the Review modal (blob URL). Caller revokes on close. */
  readonly previewUrl: string;
  /** Blob when recorded in browser-only mode or reconstructed from desktop draft. */
  readonly videoBlob: Blob;
  /** 16 kHz mono PCM. Null without a microphone; absent when it can only be read from the video. */
  readonly voice?: Blob | null | undefined;
  readonly desktopBacked: boolean;
  /** The disk refused a part: only this page holds the whole recording. */
  readonly diskIncomplete?: boolean;
}

export interface ActiveScreenRecorder {
  readonly sessionId: string;
  readonly selection: JocaScreenSelection;
  readonly pause: () => Promise<void>;
  readonly resume: () => Promise<void>;
  readonly elapsedMs: () => number;
  readonly recordedBytes: () => number;
  readonly isPaused: () => boolean;
  readonly stop: (intent: "review" | "send") => Promise<FinishedScreenCapture>;
  readonly cancel: () => Promise<void>;
}

function chooseMimeType(): string {
  const candidates = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  for (const candidate of candidates) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }
  return "video/webm";
}

/** H.264 takes no odd side; a window can have one. */
const even = (size: number) => Math.max(2, size - (size % 2));

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export async function readDesktopDraftAsBlob(
  sessionId: string,
  mimeType: string,
  kind: "video" | "audio" | "timeline" = "video",
): Promise<Blob | null> {
  const ponte = ponteDoEcra();
  if (!ponte) return null;
  const parts: Array<Uint8Array<ArrayBuffer>> = [];
  let offset = 0;
  for (;;) {
    const slice = await ponte.readDraftChunk({
      sessionId,
      kind,
      offset,
      length: 2 * 1024 * 1024,
    });
    const raw = atob(slice.dataBase64);
    const bytes = new Uint8Array(new ArrayBuffer(raw.length));
    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
    parts.push(bytes);
    if (slice.nextOffset === null) break;
    offset = slice.nextOffset;
  }
  return new Blob(parts, { type: mimeType });
}

export async function readDesktopDraftTimeline(
  sessionId: string,
): Promise<JocaScreenTimeline | null> {
  const saved = await readDesktopDraftAsBlob(sessionId, "application/json", "timeline");
  if (!saved) return null;
  try {
    return JSON.parse(await saved.text()) as JocaScreenTimeline;
  } catch {
    return null;
  }
}

/** Shows the capture once: until a picture arrives, a track reports the size that was asked for. */
async function showFirstPicture(track: MediaStreamTrack): Promise<HTMLVideoElement> {
  const video = document.createElement("video");
  video.srcObject = new MediaStream([track]);
  video.muted = true;
  video.playsInline = true;
  await new Promise<void>((resolve) => {
    video.addEventListener("loadeddata", () => resolve(), { once: true });
    setTimeout(resolve, FIRST_PICTURE_WAIT_MS);
    void video.play().catch(() => undefined);
  });
  return video;
}

export async function startScreenCapture(input: {
  readonly threadId: ThreadId;
  readonly sourceId: string | null;
  readonly kind: "screen" | "window" | "region";
  readonly label: string;
  readonly displayBounds?: JocaScreenBounds | undefined;
  readonly regionBounds?: JocaScreenBounds | undefined;
  readonly scaleFactor?: number | undefined;
  readonly labels: ScreenRecordingLabels;
  readonly onRemoteCommand?: (command: "pause" | "resume" | "stop" | "send" | "cancel") => void;
  readonly sizeLimits?: RecordingSizeLimits | undefined;
  readonly onSizeWarning?: (recordedBytes: number) => void;
  readonly onSizeLimitReached?: (recordedBytes: number) => void;
}): Promise<ActiveScreenRecorder> {
  const ponte = ponteDoEcra();
  const sessionId = `scr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  // Mask vault and password fields BEFORE starting screen capture so frame 0 cannot leak secrets.
  setJocaScreenRecordingActive(true);
  let displayStream: MediaStream;
  try {
    if (ponte && input.sourceId) {
      const armedOk = await ponte.armSource(input.sourceId);
      if (!armedOk) {
        throw new Error("Could not authorize screen capture source.");
      }
    }

    displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: { ideal: TARGET_FPS, max: TARGET_FPS },
        width: { ideal: MAX_CAPTURE_WIDTH, max: MAX_CAPTURE_WIDTH },
        height: { ideal: MAX_CAPTURE_HEIGHT, max: MAX_CAPTURE_HEIGHT },
      },
      audio: false,
    });
  } catch (error) {
    setJocaScreenRecordingActive(false);
    throw error;
  }

  // Without a microphone the video still records, and the small window says so.
  let micStream: MediaStream | null = null;
  try {
    micStream = await requestMicrophone(await chooseRecordingMicrophone());
  } catch {
    micStream = null;
  }

  let pictureCleanup: (() => void) | null = null;
  let unsubState: () => void = () => undefined;
  const cleanupStreams = () => {
    unsubState();
    pictureCleanup?.();
    for (const t of displayStream.getTracks()) t.stop();
    if (micStream) for (const t of micStream.getTracks()) t.stop();
    setJocaScreenRecordingActive(false);
    publishJocaScreenSelection(null);
  };

  const videoTrack = displayStream.getVideoTracks()[0];
  if (!videoTrack) {
    cleanupStreams();
    throw new Error("No screen video track available.");
  }

  const videoEl = await showFirstPicture(videoTrack);
  const releasePicture = () => {
    videoEl.pause();
    videoEl.srcObject = null;
  };
  pictureCleanup = releasePicture;
  const settings = videoTrack.getSettings();
  const rawWidth = Math.max(
    1,
    Math.round(videoEl.videoWidth || (settings.width ?? input.displayBounds?.width ?? 1280)),
  );
  const rawHeight = Math.max(
    1,
    Math.round(videoEl.videoHeight || (settings.height ?? input.displayBounds?.height ?? 720)),
  );

  let outputWidth = rawWidth;
  let outputHeight = rawHeight;
  let recordVideoTrack: MediaStreamTrack = videoTrack;

  let onPictureDrawn: (() => void) | null = null;

  // An area, a window (which can change size) or an odd side is redrawn on a light 15 FPS canvas.
  const cropsRegion =
    input.kind === "region" &&
    input.regionBounds !== undefined &&
    input.displayBounds !== undefined;
  // Not in a browser: a tab behind the recorded window draws once a second.
  const canChangeSize = ponte !== undefined && input.kind === "window";
  const redrawn =
    cropsRegion || canChangeSize || even(rawWidth) !== rawWidth || even(rawHeight) !== rawHeight;
  if (redrawn) {
    let sx = 0;
    let sy = 0;
    let sw = rawWidth;
    let sh = rawHeight;
    if (cropsRegion) {
      const scaleX = rawWidth / Math.max(1, input.displayBounds.width);
      const scaleY = rawHeight / Math.max(1, input.displayBounds.height);
      sx = Math.max(0, Math.round((input.regionBounds.x - input.displayBounds.x) * scaleX));
      sy = Math.max(0, Math.round((input.regionBounds.y - input.displayBounds.y) * scaleY));
      sw = Math.max(40, Math.min(rawWidth - sx, Math.round(input.regionBounds.width * scaleX)));
      sh = Math.max(40, Math.min(rawHeight - sy, Math.round(input.regionBounds.height * scaleY)));
    }
    outputWidth = even(sw);
    outputHeight = even(sh);

    const canvas = document.createElement("canvas");
    canvas.width = outputWidth;
    canvas.height = outputHeight;
    const ctx = canvas.getContext("2d");
    const drawInterval = window.setInterval(
      () => {
        if (ctx && videoEl.readyState >= 2) {
          if (cropsRegion) {
            ctx.drawImage(videoEl, sx, sy, sw, sh, 0, 0, outputWidth, outputHeight);
          } else {
            // The window can change size halfway: it always shows whole, never stretched.
            const { videoWidth, videoHeight } = videoEl;
            const scale = Math.min(outputWidth / videoWidth, outputHeight / videoHeight);
            const w = videoWidth * scale;
            const h = videoHeight * scale;
            ctx.fillRect(0, 0, outputWidth, outputHeight);
            ctx.drawImage(videoEl, (outputWidth - w) / 2, (outputHeight - h) / 2, w, h);
          }
          onPictureDrawn?.();
        }
      },
      Math.round(1000 / TARGET_FPS),
    );

    const canvasStream = canvas.captureStream(TARGET_FPS);
    const canvasTrack = canvasStream.getVideoTracks()[0];
    if (canvasTrack) recordVideoTrack = canvasTrack;
    pictureCleanup = () => {
      window.clearInterval(drawInterval);
      releasePicture();
      for (const t of canvasStream.getTracks()) t.stop();
    };
  }

  const combinedTracks: Array<MediaStreamTrack> = [recordVideoTrack];
  const micTrack = micStream?.getAudioTracks()[0];
  if (micTrack) combinedTracks.push(micTrack);
  const combinedStream = new MediaStream(combinedTracks);

  const mimeType = chooseMimeType();
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(combinedStream, {
      mimeType,
      videoBitsPerSecond: TARGET_VIDEO_BPS,
      audioBitsPerSecond: TARGET_AUDIO_BPS,
    });
  } catch (error) {
    cleanupStreams();
    throw error;
  }

  const label = input.label.slice(0, 200);
  const clock = createJocaScreenClock();
  const effectiveRegion: JocaScreenBounds = input.regionBounds ??
    input.displayBounds ?? { x: 0, y: 0, width: outputWidth, height: outputHeight };
  const selection: JocaScreenSelection = {
    sessionId,
    surfaceId: input.sourceId ?? "browser-display",
    kind: input.kind,
    label,
    region: effectiveRegion,
    scale: input.scaleFactor ?? 1,
    revision: 1,
  };

  publishJocaScreenSelection(selection);

  const memoryChunks: Record<"video" | "audio", Array<Blob>> = { video: [], audio: [] };
  const sizeGuard = createRecordingSizeGuard(input.sizeLimits);
  let pendingChunkWrite: Promise<unknown> = Promise.resolve();
  let stopped = false;
  let diskFailed = false;

  if (ponte) {
    try {
      await ponte.startSession({
        sessionId,
        threadId: input.threadId,
        selection,
        outputWidth,
        outputHeight,
        mimeType,
        microphone: micTrack !== undefined,
        labels: input.labels,
      });
    } catch (error) {
      cleanupStreams();
      throw error;
    }
  }

  unsubState = ponte
    ? ponte.onState((state) => {
        if (state.sessionId !== sessionId || !state.action || state.action === "start") return;
        input.onRemoteCommand?.(state.action);
      })
    : () => undefined;

  const keepChunk = (kind: "video" | "audio", chunk: Blob) => {
    if (!ponte) {
      memoryChunks[kind].push(chunk);
      return;
    }
    const elapsed = clock.now();
    pendingChunkWrite = pendingChunkWrite
      .then(async () => {
        if (diskFailed) {
          memoryChunks[kind].push(chunk);
          return;
        }
        const dataBase64 = await blobToBase64(chunk);
        await ponte.appendChunk({ sessionId, kind, dataBase64, durationMs: elapsed });
      })
      .catch(() => {
        // A full disk must not cost the person this part: keep it in memory and go to Review.
        diskFailed = true;
        memoryChunks[kind].push(chunk);
        if (!stopped) input.onRemoteCommand?.("stop");
      });
  };

  recorder.ondataavailable = (event) => {
    if (!event.data || event.data.size === 0) return;
    const sizeCheck = sizeGuard.addChunk(event.data.size);
    keepChunk("video", event.data);
    if (sizeCheck.triggerWarning) {
      input.onSizeWarning?.(sizeCheck.recordedBytes);
    }
    if (sizeCheck.triggerLimit && !stopped) {
      input.onSizeLimitReached?.(sizeCheck.recordedBytes);
    }
  };

  videoTrack.addEventListener("ended", () => {
    if (!stopped) input.onRemoteCommand?.("stop");
  });

  // When sharing ends by itself the recorder turns inactive before handing over its last part.
  const recorderDone = new Promise<void>((resolve) => {
    recorder.addEventListener("stop", () => resolve(), { once: true });
  });

  // Voice, mouse and moments count from the first picture in the video.
  const begin = () => {
    if (clock.isStarted() || stopped) return;
    const startedAt = performance.now() - CAPTURE_DELAY_MS;
    clock.start(startedAt);
    onPictureDrawn = null;
    if (!redrawn) releasePicture();
    void ponte
      ?.command({
        sessionId,
        command: "start",
        // The one clock both processes agree on: the page's own stops while the computer sleeps.
        atEpochMs: Date.now() - CAPTURE_DELAY_MS,
      })
      .catch(() => undefined);
  };
  // Chromium says "start" only when it writes the first part, some 300 ms after the first picture.
  recorder.addEventListener("start", begin, { once: true });

  const voiceCapture: Promise<VoiceCapture | null> =
    micStream && micTrack
      ? captureVoice(
          micStream,
          { now: () => clock.now(), isPaused: () => !clock.isStarted() || clock.isPaused() },
          (pcm16) => keepChunk("audio", new Blob([pcm16])),
        )
      : Promise.resolve(null);
  recorder.start(CHUNK_TIMESLICE_MS);
  if (redrawn) onPictureDrawn = begin;
  else videoEl.requestVideoFrameCallback?.(begin);

  const stopRecorderAndFlush = async (): Promise<boolean> => {
    if (recorder.state !== "inactive") recorder.stop();
    const voice = await voiceCapture.catch(() => null);
    await Promise.all([recorderDone, voice?.stop().catch(() => undefined)]);
    await pendingChunkWrite;
    return voice !== null;
  };

  const readKept = async (kind: "video" | "audio", type: string): Promise<Blob> => {
    const saved = ponte
      ? await readDesktopDraftAsBlob(sessionId, type, kind).catch(() => null)
      : null;
    const kept = new Blob([...(saved ? [saved] : []), ...memoryChunks[kind]], { type });
    memoryChunks[kind].length = 0;
    return kept;
  };

  return {
    sessionId,
    selection,
    async pause() {
      if (stopped || clock.isPaused()) return;
      begin();
      clock.pause();
      if (recorder.state === "recording") recorder.pause();
      if (micTrack) micTrack.enabled = false;
      if (ponte) await ponte.command({ sessionId, command: "pause" });
    },
    async resume() {
      if (stopped || !clock.isPaused()) return;
      clock.resume();
      if (micTrack) micTrack.enabled = true;
      if (recorder.state === "paused") recorder.resume();
      if (ponte) await ponte.command({ sessionId, command: "resume" });
    },
    elapsedMs() {
      return clock.now();
    },
    recordedBytes() {
      return sizeGuard.currentBytes();
    },
    isPaused() {
      return clock.isPaused();
    },
    async stop(_intent) {
      stopped = true;
      const durationMs = clock.now();
      // Told before the last part is written, so the click on Stop is not taken for a moment.
      void ponte?.command({ sessionId, command: "stop" }).catch(() => undefined);
      const heardVoice = await stopRecorderAndFlush();
      cleanupStreams();

      let timeline: JocaScreenTimeline = {
        width: outputWidth,
        height: outputHeight,
        durationMs,
        windowTitle: label,
        samples: [],
        clicks: [],
      };
      if (ponte) {
        // Always keep status as "reviewing" until the server confirms delivery so failed sends
        // remain recoverable on disk.
        const fin = await ponte.finishSession({ sessionId, status: "reviewing" }).catch(() => null);
        if (fin) timeline = fin.timeline;
      }
      const videoBlob = await readKept("video", mimeType);
      const voice = heardVoice ? await readKept("audio", "application/octet-stream") : null;

      return {
        sessionId,
        mimeType,
        durationMs: timeline.durationMs || durationMs,
        width: outputWidth,
        height: outputHeight,
        timeline,
        previewUrl: URL.createObjectURL(videoBlob),
        videoBlob,
        voice: micTrack && !voice?.size ? undefined : voice,
        desktopBacked: ponte !== undefined,
        diskIncomplete: diskFailed,
      };
    },
    async cancel() {
      stopped = true;
      await stopRecorderAndFlush();
      cleanupStreams();
      if (ponte) {
        await ponte.finishSession({ sessionId, status: "discard" });
      }
    },
  };
}

export async function postScreenVideo(
  url: string,
  video: Blob,
  mimeType: string,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": mimeType.split(";", 1)[0] ?? "video/webm" },
    body: video,
    ...(signal ? { signal } : {}),
  }).catch((cause: unknown) => {
    throw signal?.aborted
      ? screenSendError("cancelled", "The upload was cancelled.", cause)
      : screenSendError("unreachable", "The upload could not reach the server.", cause);
  });
  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    throw screenSendError("other", `Upload failed (${response.status}): ${bodyText}`);
  }
}

async function uploadPart(input: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly mimeType: string;
  readonly content: Blob;
  readonly signal?: AbortSignal | undefined;
}): Promise<string> {
  if (input.content.size > PROVIDER_SEND_TURN_MAX_FILE_BYTES) {
    throw screenSendError("too-large", "The recording is over the attachment limit.");
  }
  const uploadResult = await runAtomCommand(
    appAtomRegistry,
    attachmentEnvironment.createUploadUrl,
    {
      environmentId: input.environmentId,
      input: {
        type: "file",
        name: input.name,
        mimeType: input.mimeType,
        sizeBytes: Math.max(1, input.content.size),
      },
    },
    { reportFailure: false },
  );
  if (uploadResult._tag !== "Success") throw commandProblem(uploadResult);
  const connection = readPreparedConnection(input.environmentId);
  const fullUrl = connection
    ? resolveAssetUrl(connection.httpBaseUrl, uploadResult.value.relativeUrl)
    : uploadResult.value.relativeUrl;
  if (!fullUrl) throw screenSendError("unreachable", "Could not resolve the upload URL.");
  await postScreenVideo(fullUrl, input.content, input.mimeType, input.signal);
  return uploadResult.value.attachmentId;
}

/** Stays under the attachment limit; a multiple of whole milliseconds keeps the words in place. */
const VOICE_PART_BYTES = VOICE_BYTES_PER_MS * 20 * 60_000;

/** Turns the recorded voice into text on the chat's own computer. */
export async function transcribeScreenVoice(input: {
  readonly environmentId: EnvironmentId;
  readonly sessionId: string;
  readonly voice: Blob;
  readonly speechOptions: SpeechTranscriptionOptions;
}): Promise<JocaScreenTranscript> {
  const texts: Array<string> = [];
  const words: Array<JocaScreenTranscriptWord> = [];
  for (let offset = 0; offset < input.voice.size; offset += VOICE_PART_BYTES) {
    const audioRef = await uploadPart({
      environmentId: input.environmentId,
      name: `screen-voice-${input.sessionId}.pcm`,
      mimeType: "application/octet-stream",
      content: input.voice.slice(offset, offset + VOICE_PART_BYTES),
    });
    const result = await runAtomCommand(
      appAtomRegistry,
      screenCommands.transcribe,
      {
        environmentId: input.environmentId,
        input: { audioRef, speechOptions: input.speechOptions },
      },
      { reportFailure: false },
    );
    if (result._tag !== "Success") {
      const failure = commandProblem(result);
      throw isJocaScreenError(failure.cause) && failure.cause.reason === "unavailable"
        ? screenSendError("voice-model", failure.detail, failure.cause)
        : failure;
    }
    const shift = offset / VOICE_BYTES_PER_MS;
    if (result.value.text) texts.push(result.value.text);
    for (const word of result.value.words) {
      words.push({ ...word, t0Ms: word.t0Ms + shift, t1Ms: word.t1Ms + shift });
    }
  }
  return { text: texts.join(" "), words };
}

/** Stops the server's work on a recording, along with any model it is waiting for. */
export async function cancelScreenPreparation(
  environmentId: EnvironmentId,
  sessionId: string,
): Promise<void> {
  await runAtomCommand(
    appAtomRegistry,
    screenCommands.cancel,
    { environmentId, input: { jobId: sessionId } },
    { reportFailure: false },
  );
}

/** Uploads the recorded video file to the server attachment store and runs `joca.screenPrepare`. */
export async function uploadAndPrepareScreenRecording(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly sessionId: string;
  readonly videoBlob: Blob;
  readonly mimeType: string;
  readonly timeline: JocaScreenTimeline;
  readonly policy: JocaScreenPreparationPolicy;
  readonly trimStartMs?: number | undefined;
  readonly trimEndMs?: number | null | undefined;
  readonly editedTranscript?: string | undefined;
  /** What was heard in the whole recording; without it the server listens to the video. */
  readonly transcript?: JocaScreenTranscript | undefined;
  readonly allowWithoutTranscript?: boolean | undefined;
  readonly textLanguage?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly sendToThread: boolean;
  readonly speechOptions?: SpeechTranscriptionOptions | undefined;
  readonly modelSelection?: ModelSelection | undefined;
  readonly newChat?: JocaScreenNewChat | undefined;
}): Promise<JocaScreenPrepareResult> {
  const ext = input.mimeType.includes("mp4") ? ".mp4" : ".webm";
  const videoRef = await uploadPart({
    environmentId: input.environmentId,
    name: `screen-recording-${input.sessionId}${ext}`,
    mimeType: input.mimeType.split(";", 1)[0] ?? "video/webm",
    content: input.videoBlob,
    signal: input.signal,
  });
  if (input.signal?.aborted) throw screenSendError("cancelled", "Sending was cancelled.");

  const prepResult = await runAtomCommand(
    appAtomRegistry,
    screenCommands.prepare,
    {
      environmentId: input.environmentId,
      input: {
        jobId: input.sessionId,
        threadId: input.threadId,
        videoRef,
        timeline: input.timeline,
        policy: input.policy,
        ...(input.trimStartMs !== undefined ? { trimStartMs: Math.round(input.trimStartMs) } : {}),
        ...(input.trimEndMs !== undefined && input.trimEndMs !== null
          ? { trimEndMs: Math.round(input.trimEndMs) }
          : {}),
        ...(input.editedTranscript !== undefined
          ? { editedTranscript: input.editedTranscript }
          : {}),
        ...(input.transcript ? { transcript: input.transcript } : {}),
        ...(input.allowWithoutTranscript ? { allowWithoutTranscript: true } : {}),
        ...(input.textLanguage ? { textLanguage: input.textLanguage } : {}),
        ...(input.speechOptions ? { speechOptions: input.speechOptions } : {}),
        sendToThread: input.sendToThread,
        ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
        ...(input.newChat ? { newChat: input.newChat } : {}),
      },
    },
    { reportFailure: false },
  );
  if (prepResult._tag !== "Success") throw commandProblem(prepResult);
  return prepResult.value;
}
