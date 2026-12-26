/**
 * App-wide singleton state for screen recording (`useSyncExternalStore`), kept outside any React
 * component so switching chats or unmounting the composer never loses a recording or sends it to
 * the wrong chat.
 */
import type {
  EnvironmentId,
  JocaScreenBounds,
  JocaScreenNewChat,
  JocaScreenPreparationPolicy,
  JocaScreenPrepareResult,
  JocaScreenTranscript,
  JocaScreenTranscriptWord,
  ModelSelection,
  RuntimeMode,
  SpeechTranscriptionOptions,
  ThreadId,
} from "@t3tools/contracts";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { postProcessEnvironmentTranscript } from "@t3tools/client-runtime/voice-input";
import { screenCutEnd, screenHeardInCut } from "@t3tools/shared/jocaEcraClock";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { getLocale } from "gt-react";
import { useSyncExternalStore } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { getClientSettings, readEnvironmentSettings } from "~/hooks/useSettings";
import { runEnvironmentSpeech } from "~/speech/runEnvironmentSpeech";
import { readCleanupGrant } from "~/speech/voiceConsent";
import { readProject, readThreadShell } from "~/state/entities";
import { readPreparedConnection } from "~/state/session";
import { personSync } from "../definicoes/pessoa";
import { canClean, cleanupFor } from "../vozFora/fila";
import { readNewChat } from "./chatNovo";
import { registerSentScreenRecording } from "./estado";
import {
  buildScreenSpeechOptions,
  cancelScreenPreparation,
  isScreenSendError,
  screenSendError,
  startScreenCapture,
  transcribeScreenVoice,
  uploadAndPrepareScreenRecording,
  type ActiveScreenRecorder,
  type FinishedScreenCapture,
  type RecordingSizeLimits,
  type ScreenSendProblem,
} from "./gravador";
import { ponteDoEcra, type ScreenRecordingLabels } from "./ponte";
import {
  discardScreenDraft,
  refreshScreenDrafts,
  saveReviewEdits,
  type ReviewEdits,
} from "./rascunhos";

export interface JocaScreenTarget {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  /** What the composer showed, for a chat that starts with this recording. */
  readonly composer?:
    | { readonly modelSelection: ModelSelection; readonly runtimeMode: RuntimeMode }
    | undefined;
}

export interface JocaScreenSessionSnapshot {
  readonly status: "idle" | "recording" | "reviewing" | "preparing";
  readonly target: JocaScreenTarget | null;
  readonly paused: boolean;
  readonly elapsedMs: number;
  readonly recordedBytes: number;
  readonly sizeWarning: boolean;
  readonly sizeLimitReached: boolean;
  readonly reviewCapture: FinishedScreenCapture | null;
  /** False while the recording waits, or is prepared, with the review out of the way. */
  readonly reviewOpen: boolean;
  /** What the person had already changed in a recording kept for later. */
  readonly reviewEdits: ReviewEdits | null;
  /** The chat it was recorded in is gone, so it goes to the open one. */
  readonly originMissing: boolean;
  /** `unknown`: the voice can only be read from the video, while preparing. */
  readonly transcription: "unknown" | "running" | "done" | "failed";
  /** The voice failed because this computer has no speech model to read it with. */
  readonly voiceModelMissing: boolean;
  readonly reviewWords: ReadonlyArray<JocaScreenTranscriptWord>;
  readonly reviewTranscript: string;
  readonly sendError: string | null;
  readonly sendProblem: ScreenSendProblem | null;
}

export interface StartSessionRequest {
  readonly target: JocaScreenTarget;
  readonly sourceId: string | null;
  readonly kind: "screen" | "window" | "region";
  readonly label: string;
  readonly displayBounds?: JocaScreenBounds | undefined;
  readonly regionBounds?: JocaScreenBounds | undefined;
  readonly scaleFactor?: number | undefined;
  readonly labels: ScreenRecordingLabels;
  readonly sizeLimits?: RecordingSizeLimits | undefined;
}

export interface SendScreenOptions {
  readonly trimStartMs?: number | undefined;
  readonly trimEndMs?: number | null | undefined;
  readonly policy: JocaScreenPreparationPolicy;
  readonly editedTranscript?: string | undefined;
  /** The person chose to send even though the voice could not become text. */
  readonly allowWithoutTranscript?: boolean | undefined;
}

export interface JocaScreenSessionDeps {
  readonly startCapture: typeof startScreenCapture;
  readonly uploadAndPrepare: typeof uploadAndPrepareScreenRecording;
  readonly transcribe: typeof transcribeScreenVoice;
  readonly cancelPreparation: typeof cancelScreenPreparation;
  readonly getSpeechOptions: (target: JocaScreenTarget) => SpeechTranscriptionOptions;
  /** The cleaning the person chose for dictation; gives the same text when it is off or fails. */
  readonly cleanText: (target: JocaScreenTarget, text: string) => Promise<string>;
  readonly getDefaultPolicy: () => JocaScreenPreparationPolicy;
  /** The model picked in that chat's composer and not used by a message yet. */
  readonly getPickedModel: (target: JocaScreenTarget) => ModelSelection | undefined;
  readonly getNewChat: (target: JocaScreenTarget) => JocaScreenNewChat | undefined;
  readonly registerSent: typeof registerSentScreenRecording;
  readonly discardDesktopDraft: (sessionId: string) => Promise<void>;
  readonly revokeObjectUrl: (url: string) => void;
  readonly notify?: (event: {
    readonly kind: "warning" | "error" | "success";
    readonly code:
      | "size-warning"
      | "size-limit"
      | "sent"
      | "send-error"
      | "start-error"
      | "kept"
      | "empty";
    readonly problem?: ScreenSendProblem | undefined;
    readonly fallbackReason?: string | null | undefined;
  }) => void;
}

const IDLE_SNAPSHOT: JocaScreenSessionSnapshot = Object.freeze({
  status: "idle",
  target: null,
  paused: false,
  elapsedMs: 0,
  recordedBytes: 0,
  sizeWarning: false,
  sizeLimitReached: false,
  reviewCapture: null,
  reviewOpen: false,
  reviewEdits: null,
  originMissing: false,
  transcription: "unknown",
  voiceModelMissing: false,
  reviewWords: [],
  reviewTranscript: "",
  sendError: null,
  sendProblem: null,
});

function speechOptionsFor(target: JocaScreenTarget): SpeechTranscriptionOptions {
  const { environmentId, threadId } = target;
  const projectId =
    readThreadShell(scopeThreadRef(environmentId, threadId))?.projectId ??
    readNewChat(target)?.projectId ??
    null;
  const project = projectId ? readProject(scopeProjectRef(environmentId, projectId)) : null;
  return buildScreenSpeechOptions(
    getClientSettings(),
    resolveProjectSettings(readEnvironmentSettings(environmentId), projectId).settings
      .speechProjectCustomWords,
    project?.title,
  );
}

async function cleanLikeDictation(target: JocaScreenTarget, text: string): Promise<string> {
  const grant = readCleanupGrant();
  const connection = readPreparedConnection(target.environmentId);
  if (!text || !connection || !canClean(grant)) return text;
  try {
    const cleaned = await runEnvironmentSpeech(
      postProcessEnvironmentTranscript(
        connection,
        text,
        { text: "", selection: { start: 0, end: 0 } },
        cleanupFor("", getClientSettings()),
        () => canClean(grant),
      ),
    );
    return cleaned.text || text;
  } catch {
    return text;
  }
}

function defaultDeps(): JocaScreenSessionDeps {
  return {
    startCapture: startScreenCapture,
    uploadAndPrepare: uploadAndPrepareScreenRecording,
    transcribe: transcribeScreenVoice,
    cancelPreparation: cancelScreenPreparation,
    getSpeechOptions: speechOptionsFor,
    cleanText: cleanLikeDictation,
    getDefaultPolicy: () => personSync.settings().jocaScreenPreparation,
    getPickedModel: ({ environmentId, threadId }) => {
      const draft = useComposerDraftStore
        .getState()
        .getComposerDraft(scopeThreadRef(environmentId, threadId));
      return draft?.modelSelectionExplicit && draft.activeProvider
        ? draft.modelSelectionByProvider[draft.activeProvider]
        : undefined;
    },
    getNewChat: readNewChat,
    registerSent: registerSentScreenRecording,
    discardDesktopDraft: discardScreenDraft,
    revokeObjectUrl: (url) => {
      if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(url);
      }
    },
  };
}

type HeardVoice =
  | { readonly state: "unknown" | "failed" }
  | { readonly state: "done"; readonly transcript: JocaScreenTranscript };

export function createJocaScreenSessionStore(customDeps?: Partial<JocaScreenSessionDeps>) {
  const deps: JocaScreenSessionDeps = { ...defaultDeps(), ...customDeps };
  const listeners = new Set<() => void>();
  let snapshot: JocaScreenSessionSnapshot = IDLE_SNAPSHOT;
  let activeRecorder: ActiveScreenRecorder | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let starting = false;
  let finishing = false;
  let sending: AbortController | null = null;
  let hiddenByPerson = false;
  let hearing: { readonly sessionId: string; readonly heard: Promise<HeardVoice> } | null = null;

  const emit = (next: JocaScreenSessionSnapshot) => {
    snapshot = next;
    for (const listener of listeners) listener();
  };

  const stopTick = () => {
    if (tickTimer !== null) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  };

  const startTick = () => {
    stopTick();
    tickTimer = setInterval(() => {
      if (!activeRecorder || snapshot.status !== "recording") return;
      emit({
        ...snapshot,
        elapsedMs: activeRecorder.elapsedMs(),
        recordedBytes: activeRecorder.recordedBytes(),
      });
    }, 500);
  };

  const showWhileOpen = (sessionId: string, change: Partial<JocaScreenSessionSnapshot>) => {
    if (snapshot.reviewCapture?.sessionId === sessionId) emit({ ...snapshot, ...change });
  };

  /** Turns the voice into text once per recording; a failure is kept until the person retries. */
  const hear = (capture: FinishedScreenCapture, target: JocaScreenTarget): Promise<HeardVoice> => {
    const { sessionId, voice } = capture;
    if (hearing?.sessionId === sessionId) return hearing.heard;
    const listen = async (): Promise<HeardVoice> => {
      if (voice === undefined) return { state: "unknown" };
      if (voice === null) {
        showWhileOpen(sessionId, { transcription: "done" });
        return { state: "done", transcript: { text: "", words: [] } };
      }
      showWhileOpen(sessionId, { transcription: "running" });
      try {
        const transcript = await deps.transcribe({
          environmentId: target.environmentId,
          sessionId,
          voice,
          speechOptions: deps.getSpeechOptions(target),
        });
        // As heard: a model only reads it when the person sends, and only the part that stays.
        showWhileOpen(sessionId, {
          transcription: "done",
          reviewTranscript: transcript.text,
          reviewWords: transcript.words,
        });
        return { state: "done", transcript };
      } catch (error) {
        showWhileOpen(sessionId, {
          transcription: "failed",
          voiceModelMissing: isScreenSendError(error) && error.problem === "voice-model",
        });
        return { state: "failed" };
      }
    };
    const heard = listen();
    hearing = { sessionId, heard };
    return heard;
  };

  const deliverCapture = async (
    capture: FinishedScreenCapture,
    target: JocaScreenTarget,
    options: SendScreenOptions,
    reviewOpen: boolean,
  ): Promise<JocaScreenPrepareResult | null> => {
    const attempt = new AbortController();
    sending = attempt;
    emit({
      ...snapshot,
      status: "preparing",
      target,
      reviewCapture: capture,
      reviewOpen,
      sendError: null,
      sendProblem: null,
    });
    try {
      const cancelled = Promise.withResolvers<never>();
      attempt.signal.addEventListener("abort", () =>
        cancelled.reject(screenSendError("cancelled", "Sending was cancelled.")),
      );
      const voice = await Promise.race([hear(capture, target), cancelled.promise]);
      if (
        voice.state === "failed" &&
        !options.allowWithoutTranscript &&
        !options.editedTranscript?.trim()
      ) {
        throw screenSendError("transcription", "The voice could not be transcribed.");
      }
      let editedTranscript = options.editedTranscript;
      // Text the person corrected goes as they left it. "Always on this computer" asks no model.
      if (editedTranscript === undefined && voice.state === "done" && options.policy !== "local") {
        const kept = screenHeardInCut(voice.transcript.text, voice.transcript.words, {
          startMs: options.trimStartMs ?? 0,
          endMs: screenCutEnd(options.trimEndMs, capture.durationMs),
        });
        const cleaned = await Promise.race([deps.cleanText(target, kept), cancelled.promise]);
        // Unchanged, the server cuts the text by the time of each word.
        if (cleaned !== kept) editedTranscript = cleaned;
      }
      // A cancel that came between two steps has nothing left to interrupt.
      if (attempt.signal.aborted) {
        throw screenSendError("cancelled", "Sending was cancelled.");
      }
      const result = await deps.uploadAndPrepare({
        environmentId: target.environmentId,
        threadId: target.threadId,
        sessionId: capture.sessionId,
        videoBlob: capture.videoBlob,
        mimeType: capture.mimeType,
        timeline: capture.timeline,
        policy: options.policy,
        trimStartMs: options.trimStartMs,
        trimEndMs: options.trimEndMs,
        editedTranscript,
        transcript: voice.state === "done" ? voice.transcript : undefined,
        allowWithoutTranscript: options.allowWithoutTranscript,
        textLanguage: getLocale(),
        signal: attempt.signal,
        sendToThread: true,
        modelSelection: deps.getPickedModel(target),
        newChat: deps.getNewChat(target),
        speechOptions: deps.getSpeechOptions(target),
      });

      if (!result.sentMessageId) {
        throw new Error("Couldn't prepare screen recording");
      }

      const now = new Date().toISOString();
      deps.registerSent(target.environmentId, target.threadId, {
        recordingId: result.recordingId,
        threadId: target.threadId,
        messageId: result.sentMessageId,
        status: "sent",
        policy: options.policy,
        videoAttachmentId: result.message.gravacao.videoAttachmentId ?? null,
        trimStartMs: options.trimStartMs ?? 0,
        trimEndMs: options.trimEndMs ?? null,
        message: result.message,
        fallbackReason: result.fallbackReason,
        error: null,
        createdAt: now as never,
        updatedAt: now as never,
      });

      if (capture.desktopBacked) {
        await deps.discardDesktopDraft(capture.sessionId);
      }
      deps.revokeObjectUrl(capture.previewUrl);
      hearing = null;
      emit(IDLE_SNAPSHOT);
      deps.notify?.({ kind: "success", code: "sent", fallbackReason: result.fallbackReason });
      return result;
    } catch (error) {
      const problem = isScreenSendError(error) ? error.problem : "other";
      const wasCancelled = attempt.signal.aborted || problem === "cancelled";
      // A review the person closed stays closed: only a question for them opens it.
      const askedFromOutside = !reviewOpen && !hiddenByPerson;
      emit({
        ...snapshot,
        status: "reviewing",
        target,
        reviewCapture: capture,
        reviewOpen: snapshot.reviewOpen || askedFromOutside,
        ...(problem === "transcription" ? { transcription: "failed" as const } : {}),
        sendError: wasCancelled ? null : error instanceof Error ? error.message : String(error),
        sendProblem: wasCancelled ? null : problem,
      });
      if (!wasCancelled) deps.notify?.({ kind: "error", code: "send-error", problem });
      return null;
    } finally {
      if (sending === attempt) sending = null;
      hiddenByPerson = false;
    }
  };

  const finishRecording = async (
    intent: "review" | "send",
    options?: { readonly sizeLimitTriggered?: boolean },
  ): Promise<void> => {
    if (finishing) return;
    const recorder = activeRecorder;
    const target = snapshot.target;
    if (!recorder || !target) return;

    finishing = true;
    activeRecorder = null;
    stopTick();

    try {
      const capture = await recorder.stop(intent);
      const sizeLimitReached = options?.sizeLimitTriggered ?? snapshot.sizeLimitReached;
      if (intent === "send") {
        await deliverCapture(capture, target, { policy: deps.getDefaultPolicy() }, false);
      } else {
        emit({
          ...IDLE_SNAPSHOT,
          status: "reviewing",
          target,
          sizeWarning: snapshot.sizeWarning || sizeLimitReached,
          sizeLimitReached,
          reviewCapture: capture,
          reviewOpen: true,
        });
        void hear(capture, target);
        if (options?.sizeLimitTriggered) {
          deps.notify?.({ kind: "warning", code: "size-limit" });
        }
      }
    } catch {
      emit(IDLE_SNAPSHOT);
      deps.notify?.({ kind: "error", code: "send-error", problem: "other" });
      void refreshScreenDrafts();
    } finally {
      finishing = false;
    }
  };

  const cancelRecording = async (): Promise<void> => {
    const recorder = activeRecorder;
    // Stopping, reviewing and sending have no recorder: a late cancel must not throw that video away.
    if (!recorder) return;
    finishing = true;
    activeRecorder = null;
    stopTick();
    try {
      await recorder.cancel().catch(() => undefined);
    } finally {
      finishing = false;
      emit(IDLE_SNAPSHOT);
    }
  };

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    getSnapshot(): JocaScreenSessionSnapshot {
      return snapshot;
    },

    /** Between choosing what to share and the recording being on. */
    isStarting: (): boolean => starting,

    /** Starts a single app-wide recording bound permanently to `req.target`. Returns `false` if busy. */
    async startRecording(req: StartSessionRequest): Promise<boolean> {
      if (starting || activeRecorder !== null || snapshot.status !== "idle") {
        return false;
      }
      starting = true;
      try {
        const recorder = await deps.startCapture({
          threadId: req.target.threadId,
          sourceId: req.sourceId,
          kind: req.kind,
          label: req.label,
          displayBounds: req.displayBounds,
          regionBounds: req.regionBounds,
          scaleFactor: req.scaleFactor,
          labels: req.labels,
          sizeLimits: req.sizeLimits,
          onRemoteCommand: (cmd) => {
            if (cmd === "pause") {
              void this.pause();
            } else if (cmd === "resume") {
              void this.resume();
            } else if (cmd === "stop") {
              void finishRecording("review");
            } else if (cmd === "send") {
              void finishRecording("send");
            } else if (cmd === "cancel") {
              void cancelRecording();
            }
          },
          onSizeWarning: (bytes) => {
            if (snapshot.status !== "recording") return;
            emit({ ...snapshot, recordedBytes: bytes, sizeWarning: true });
            deps.notify?.({ kind: "warning", code: "size-warning" });
          },
          onSizeLimitReached: (bytes) => {
            if (snapshot.status !== "recording") return;
            emit({
              ...snapshot,
              recordedBytes: bytes,
              sizeWarning: true,
              sizeLimitReached: true,
            });
            void finishRecording("review", { sizeLimitTriggered: true });
          },
        });
        activeRecorder = recorder;
        emit({
          ...IDLE_SNAPSHOT,
          status: "recording",
          target: req.target,
        });
        startTick();
        return true;
      } catch {
        deps.notify?.({ kind: "error", code: "start-error" });
        return false;
      } finally {
        starting = false;
      }
    },

    async pause(): Promise<void> {
      if (!activeRecorder || snapshot.status !== "recording" || snapshot.paused) return;
      emit({ ...snapshot, paused: true });
      await activeRecorder.pause();
    },

    async resume(): Promise<void> {
      if (!activeRecorder || snapshot.status !== "recording" || !snapshot.paused) return;
      emit({ ...snapshot, paused: false });
      await activeRecorder.resume();
    },

    stopForReview(): Promise<void> {
      return finishRecording("review");
    },

    stopAndSend(): Promise<void> {
      return finishRecording("send");
    },

    cancel(): Promise<void> {
      return cancelRecording();
    },

    async sendFromReview(options: SendScreenOptions): Promise<JocaScreenPrepareResult | null> {
      if (!snapshot.reviewCapture || !snapshot.target || snapshot.status === "preparing") {
        return null;
      }
      return deliverCapture(snapshot.reviewCapture, snapshot.target, options, true);
    },

    async discardReview(): Promise<void> {
      const capture = snapshot.reviewCapture;
      if (!capture || snapshot.status === "preparing") return;
      if (capture.desktopBacked) {
        await deps.discardDesktopDraft(capture.sessionId);
      }
      deps.revokeObjectUrl(capture.previewUrl);
      hearing = null;
      emit(IDLE_SNAPSHOT);
    },

    /** Stops the upload, the transcription wait and the server's work; the recording stays. */
    async cancelSending(): Promise<void> {
      const { reviewCapture, target } = snapshot;
      if (!sending || !reviewCapture || !target) return;
      sending.abort();
      await deps
        .cancelPreparation(target.environmentId, reviewCapture.sessionId)
        .catch(() => undefined);
    },

    transcribeAgain(): void {
      const { reviewCapture, target } = snapshot;
      if (!reviewCapture || !target || snapshot.status !== "reviewing") return;
      hearing = null;
      emit({ ...snapshot, transcription: "unknown", sendError: null, sendProblem: null });
      void hear(reviewCapture, target);
    },

    /** The preparation goes on while the person uses the app. */
    hideReview(): void {
      if (snapshot.status !== "preparing") return;
      hiddenByPerson = true;
      emit({ ...snapshot, reviewOpen: false });
    },

    openReview(): void {
      if (!snapshot.reviewCapture) return;
      hiddenByPerson = false;
      emit({ ...snapshot, reviewOpen: true });
    },

    /** Closes the review. The recording stays on this computer, or in this page in a browser. */
    keepForLater(edits: ReviewEdits): void {
      const capture = snapshot.reviewCapture;
      if (!capture || snapshot.status !== "reviewing") return;
      if (!capture.desktopBacked || capture.diskIncomplete) {
        emit({ ...snapshot, reviewOpen: false });
        return;
      }
      saveReviewEdits(capture.sessionId, edits);
      deps.revokeObjectUrl(capture.previewUrl);
      hearing = null;
      emit(IDLE_SNAPSHOT);
      void refreshScreenDrafts();
      deps.notify?.({ kind: "success", code: "kept" });
    },

    openRecoveredDraft(
      target: JocaScreenTarget,
      capture: FinishedScreenCapture,
      kept: { readonly edits?: ReviewEdits | null; readonly originMissing?: boolean } = {},
    ): boolean {
      if (snapshot.status !== "idle") return false;
      emit({
        ...IDLE_SNAPSHOT,
        status: "reviewing",
        target,
        reviewCapture: capture,
        reviewOpen: true,
        reviewEdits: kept.edits ?? null,
        originMissing: kept.originMissing ?? false,
      });
      void hear(capture, target);
      return true;
    },

    /** Whether leaving the page now would lose a video that exists nowhere else. */
    holdsUnsavedVideo(): boolean {
      return (
        snapshot.status !== "idle" &&
        (ponteDoEcra() === undefined || snapshot.reviewCapture?.diskIncomplete === true)
      );
    },

    /** Resets module state (for isolated tests). */
    resetForTest(): void {
      activeRecorder = null;
      starting = false;
      finishing = false;
      hearing = null;
      stopTick();
      emit(IDLE_SNAPSHOT);
    },
  };
}

let notifier: JocaScreenSessionDeps["notify"] | undefined;

export function setJocaScreenSessionNotifier(fn: JocaScreenSessionDeps["notify"]): () => void {
  notifier = fn;
  return () => {
    if (notifier === fn) notifier = undefined;
  };
}

export const jocaScreenSession = createJocaScreenSessionStore({
  notify: (event) => notifier?.(event),
});

export function useJocaScreenSession(): JocaScreenSessionSnapshot {
  return useSyncExternalStore(
    jocaScreenSession.subscribe,
    jocaScreenSession.getSnapshot,
    () => IDLE_SNAPSHOT,
  );
}
