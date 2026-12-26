import {
  postProcessEnvironmentTranscript,
  VoiceInputController,
  resolveVoiceInputState,
  voiceInputBlocksSubmission,
  type VoiceDraftSnapshot,
  type VoiceInputControllerDependencies,
  type VoiceRecordingHandler,
  type VoiceInputFailure,
  type VoiceInputState,
} from "@t3tools/client-runtime/voice-input";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import type { JocaAudioUnsaved } from "@t3tools/client-runtime/state/joca-audio";
import type { RecordingBackup } from "../joca/audio/guardarGravacao";
import type {
  CloudSpeechModelId,
  CloudSpeechProvider,
  ClientSettings,
  EnvironmentId,
  EnvironmentSpeechStatus,
  JocaSpeechCleanupChatContext,
  ModelSelection,
  RuntimeMode,
  SpeechCustomWords,
  SpeechPostProcessingOptions,
  SpeechStreamText,
  SpeechTranscriptionOptions,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS, EnvironmentInternalError } from "@t3tools/contracts";
import { resolveSpeechVocabulary } from "@t3tools/shared/speech";
import * as Schema from "effect/Schema";
import { useEffect, useSyncExternalStore } from "react";

import { toastManager } from "../components/ui/toast";
import { chooseRecordingMicrophone } from "./browserMicrophones";
import {
  createAppleSpeechVoiceInputPlatform,
  createBrowserVoiceInputPlatform,
} from "./browserVoiceInput";
import { runEnvironmentSpeech } from "./runEnvironmentSpeech";
import {
  bindAudioGrant,
  readCleanupGrant,
  readRawAudioChoice,
  useRawAudioChoice,
} from "./voiceConsent";
import { getMessages, msg, useMessages } from "gt-react";
import { translatableError } from "@t3tools/client-runtime/errors";
// JOCA: V1.2
import { jocaChatContextFor } from "../joca/voz/chatContext";
// JOCA: U2
import { setRecordingForSystemMute } from "../joca/voz/silenciarAoGravar";
// JOCA: VOZ-PAUSA
import { setRecordingForMediaPause } from "../joca/voz/pausarSom";
import { textoDoEcra } from "~/joca/i18n/texto";

const isEnvironmentInternalError = Schema.is(EnvironmentInternalError);

export const IDLE_VOICE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };

type DraftInput = {
  readonly text: string;
  readonly selection: { readonly start: number; readonly end: number };
};

/** What a recording needs from its editor, read once when it starts. */
export type VoiceRecordingContext = {
  readonly environmentId: EnvironmentId;
  readonly projectName: string | null;
  readonly projectWords: SpeechCustomWords;
  readonly clientSettings: ClientSettings;
  readonly cleanup: boolean;
  readonly cleanupPrepared: PreparedConnection | null;
  /** False when the editor shows no live transcript, so the stream skips partial text. */
  readonly partialText: boolean;
};

/** How a queued recording goes out by itself, without passing through the draft. */
export type DirectVoiceSend = {
  readonly modelSelection: ModelSelection;
  readonly steer?: true;
  /** Only when it differs from the chat's own. */
  readonly runtimeMode?: RuntimeMode;
};

/** A finished recording leaving the microphone for the audio queue. */
export type QueuedVoiceRecording = {
  readonly samples: Float32Array;
  readonly startedAt: number;
  readonly options: SpeechTranscriptionOptions;
  readonly cleanup: SpeechPostProcessingOptions | null;
  readonly chat: JocaSpeechCleanupChatContext | undefined;
  /** The draft as it was when the recording started. */
  readonly draft: DraftInput;
  readonly editor: VoiceInputTarget;
  readonly direct: DirectVoiceSend | null;
  /** The draft when the person pressed Send. A direct send took it out of the composer. */
  readonly sent: DraftInput | null;
  /** Sends the draft once the text is in it. */
  readonly submit: ((text: string) => void) | null;
};

export type VoiceInputTarget = {
  /** Takes the recording so the microphone is free as soon as it stops. */
  readonly queueRecording?:
    | ((recording: QueuedVoiceRecording) => Promise<JocaAudioUnsaved | void>)
    | null;
  /** Where a recording waits when the spending cap keeps the cloud from transcribing it. */
  readonly saveRecording?: VoiceInputTarget["queueRecording"];
  /** Hears a queued recording as it is made, to keep it outside this page. */
  readonly keepPcm?: (pcm: Float32Array, options: SpeechTranscriptionOptions) => void;
  /** Keeps what a direct send takes out of the composer, until the result is called. */
  readonly holdText?: (text: string) => (() => void) | undefined;
  /** False while the editor on screen would ignore a commit. */
  readonly acceptsDraft: () => boolean;
  readonly attachRecording?: VoiceRecordingHandler | null;
  readonly ownerKey: string;
  /** Names the draft in the indicator shown while its editor is off screen. */
  readonly label: string | null;
  /** A target that can outlive its editor (a thread draft) keeps recording when the owner changes. */
  readonly persistent: boolean;
  readonly open: (() => void) | null;
  readonly waitForDraft?: VoiceInputControllerDependencies["waitForDraft"];
  readonly waitForSubmission?: VoiceInputControllerDependencies["waitForDraft"];
  readonly readDraft: () => DraftInput | null;
  readonly commitDraft: (text: string, selection: DraftInput["selection"]) => void;
  readonly readContext: () => VoiceRecordingContext;
  // JOCA: VOZ-LIVE
  /** The recording runs while replies play aloud, so it neither mutes nor pauses the device's sound. */
  readonly keepsAudioPlaying?: boolean;
  /** Hears every chunk as it is recorded. */
  readonly ouvePcm?: (pcm: Float32Array) => void;
  /** The recording stays open and is only heard: nothing of it is kept or streamed. */
  readonly escutaContinua?: boolean;
};

export type VoiceInputSessionSnapshot = {
  readonly state: VoiceInputState;
  readonly target: VoiceInputTarget | null;
  /** Wall-clock start of the current recording, so every view shows the same elapsed time. */
  readonly recordingStartedAt: number | null;
  /** The draft already held text when this recording began, so its meter must not cover it. */
  readonly draftHadText: boolean;
  readonly sendPending: boolean;
};

export type VoiceInputSessionActivity = {
  readonly level: number;
  /** Counts levels received, so a meter redraws its scrolling history even when the level repeats. */
  readonly levels: number;
  readonly preview: SpeechStreamText | null;
};

type SessionKey = {
  /** Apple Speech and attachment-only sessions don't need an environment. */
  readonly prepared: PreparedConnection | null;
  readonly grantId: string | null;
  readonly cloudProvider: CloudSpeechProvider | undefined;
  readonly cloudModel: CloudSpeechModelId | undefined;
};

const SILENT_ACTIVITY: VoiceInputSessionActivity = { level: 0, levels: 0, preview: null };
/** More levels than any meter draws at once, newest last. */
const VOICE_LEVEL_HISTORY = 512;
export const SILENT_LEVEL_HISTORY: Float32Array = new Float32Array(VOICE_LEVEL_HISTORY);

export function cleanupContext({ text, selection }: DraftInput): DraftInput {
  const limit = 1_024;
  const start = Math.max(0, Math.min(selection.start, text.length));
  const end = Math.max(start, Math.min(selection.end, text.length));
  const before = text.slice(Math.max(0, start - limit), start);
  const selected = text.slice(start, Math.min(end, start + limit));
  return {
    text: before + selected + text.slice(end, end + limit),
    selection: { start: before.length, end: before.length + selected.length },
  };
}

/**
 * The browser has one microphone, so every editor shares one dictation per destination. The
 * recording belongs to the target that started it, not to whichever editor is mounted now.
 */
export class VoiceInputSession {
  readonly key: SessionKey;
  private readonly controller: VoiceInputController;
  private target: VoiceInputTarget | null = null;
  private pendingSubmission: {
    readonly ownerKey: string;
    readonly submit: (text: string) => void;
    readonly direct: DirectVoiceSend | null;
    readonly sent: DraftInput | null;
    readonly release: (() => void) | undefined;
    text?: string;
  } | null = null;
  private snapshot: VoiceInputSessionSnapshot = {
    state: IDLE_VOICE_STATE,
    target: null,
    recordingStartedAt: null,
    draftHadText: false,
    sendPending: false,
  };
  private activity = SILENT_ACTIVITY;
  // Kept here, not in a meter, so a meter that remounts (a thread switch) draws the same recording.
  private readonly levelHistory = new Float32Array(VOICE_LEVEL_HISTORY);
  private readonly listeners = new Set<() => void>();
  private readonly activityListeners = new Set<() => void>();
  private readonly levelListeners = new Set<() => void>();
  private disposed = false;
  private handingOver: Promise<void> | null = null;
  /** What was said and has not reached a draft, an attachment or the queue. */
  private said: Float32Array[] = [];
  /** The same words on disk, for when the page ends first. */
  private backup: Promise<RecordingBackup | null> | null = null;
  private options: SpeechTranscriptionOptions | null = null;
  private streamed = false;
  private readonly readOptions: () => SpeechTranscriptionOptions;
  private onSpeechStatus: ((status: EnvironmentSpeechStatus) => void) | undefined;

  constructor(key: SessionKey) {
    this.key = key;
    const hasAudioConsent = key.grantId ? bindAudioGrant(key.grantId) : () => false;
    let recordingPreferences:
      | {
          readonly cleanup: SpeechPostProcessingOptions | null;
          readonly cleanupGrant: string | null;
          readonly cleanupPrepared: PreparedConnection | null;
        }
      | undefined;
    let queuedOptions: SpeechTranscriptionOptions | undefined;
    const platformInput = {
      hasAudioConsent,
      getStatusListener: () => this.onSpeechStatus,
      getStreamingEnabled: () =>
        // JOCA: VOZ-LIVE
        this.target?.escutaContinua !== true &&
        (this.target?.readContext().clientSettings.speechStreaming ??
          DEFAULT_CLIENT_SETTINGS.speechStreaming),
      getPartialText: () => this.target?.readContext().partialText ?? true,
      getTranscriptionOptions: (): SpeechTranscriptionOptions => {
        const context = this.target?.readContext();
        if (!context) throw translatableError(msg("Voice input has no draft to record into."));
        const settings = context.clientSettings;
        const cleanupGrant = context.cleanup ? readCleanupGrant() : null;
        const cleanupEnabled = cleanupGrant !== null;
        const cue =
          cleanupEnabled && (context.cleanupPrepared || this.target?.queueRecording)
            ? settings.speechCorrectionWord
            : "";
        const { speechCustomWords, speechHints } = resolveSpeechVocabulary({
          personal: settings.speechCustomWords,
          project: context.projectWords,
          hints: [cue, context.projectName ?? ""],
        });
        recordingPreferences = {
          cleanupGrant,
          cleanupPrepared: context.cleanupPrepared,
          cleanup: cleanupEnabled
            ? {
                speechCustomWords,
                speechPostProcessingPrompt: settings.speechPostProcessingPrompt,
                ...(cue.trim() ? { speechCorrectionWord: cue } : {}),
              }
            : null,
        };
        this.options = {
          speechLanguage: settings.speechLanguage,
          speechTranslateToEnglish: settings.speechTranslateToEnglish,
          speechCustomWords,
          ...(speechHints.length > 0 ? { speechHints } : {}),
          speechRemoveFillerWords: settings.speechRemoveFillerWords,
          ...(cue.trim() ? { speechCorrectionWord: cue } : {}),
          speechSilenceFiltering: settings.speechSilenceFiltering,
        };
        return this.options;
      },
      getMicrophoneId: chooseRecordingMicrophone,
      onLevel: (level: number) => {
        this.levelHistory.copyWithin(0, 1);
        this.levelHistory[VOICE_LEVEL_HISTORY - 1] = level;
        for (const listener of this.levelListeners) listener();
        this.publishActivity({ ...this.activity, level, levels: this.activity.levels + 1 });
      },
      // JOCA: VOZ-LIVE
      guardaAudio: () => this.target?.escutaContinua !== true,
      onPcm: (pcm: Float32Array, streamed: boolean) => {
        // JOCA: VOZ-LIVE
        if (this.target?.escutaContinua !== true) this.said.push(pcm);
        this.streamed ||= streamed;
        // JOCA: VOZ-LIVE
        this.target?.ouvePcm?.(pcm);
        if (queuedOptions) this.target?.keepPcm?.(pcm, queuedOptions);
        this.backUp(pcm);
      },
      onError: (failure: VoiceInputFailure) => {
        // What was said before the microphone went away still counts, and the error says it stopped.
        if (!this.disposed) this.track(this.controller.interruptRecording(failure));
      },
    };
    this.readOptions = platformInput.getTranscriptionOptions;
    const platform = key.prepared
      ? createBrowserVoiceInputPlatform({
          ...platformInput,
          prepared: key.prepared,
          cloudProvider: key.cloudProvider,
          cloudModel: key.cloudModel,
          onText: (preview) => {
            if (!this.disposed) this.publishActivity({ ...this.activity, preview });
          },
        })
      : createAppleSpeechVoiceInputPlatform(platformInput);
    const postProcess: NonNullable<VoiceInputControllerDependencies["postProcess"]> = (
      transcript,
      options,
    ) => {
      const preferences = recordingPreferences;
      if (
        !preferences?.cleanup ||
        !hasAudioConsent() ||
        preferences.cleanupGrant !== readCleanupGrant() ||
        this.target?.ownerKey !== options.draft.ownerKey
      )
        return null;
      if (!preferences.cleanupPrepared)
        return Promise.reject(
          translatableError(msg("The draft's environment is unavailable for transcript cleanup.")),
        );
      return runEnvironmentSpeech(
        postProcessEnvironmentTranscript(
          preferences.cleanupPrepared,
          transcript,
          cleanupContext(options.draft),
          preferences.cleanup,
          () => hasAudioConsent() && preferences.cleanupGrant === readCleanupGrant(),
          // JOCA: V1.2
          jocaChatContextFor(this.target?.readContext().clientSettings ?? DEFAULT_CLIENT_SETTINGS),
        ),
        options,
      ).then((result) => result.text);
    };
    // Into the queue: a recording made for it, and one the spending cap sent there.
    const toQueue = async (
      take: NonNullable<VoiceInputTarget["queueRecording"]>,
      uri: string,
      signal: AbortSignal,
      read: () => Omit<QueuedVoiceRecording, "samples" | "direct" | "sent" | "submit">,
    ) => {
      const response = await fetch(uri, { signal });
      const samples = new Float32Array(await response.arrayBuffer());
      signal.throwIfAborted();
      const recording = read();
      const pending = this.pendingSubmission;
      const unsaved = await take({
        ...recording,
        samples,
        direct: pending?.direct ?? null,
        sent: pending?.sent ?? null,
        submit: pending?.submit ?? null,
      });
      if (unsaved) this.keepUntil(unsaved.safe, pending?.release);
      else pending?.release?.();
      // Pressed while it was being handed over: too late for this recording to take the text.
      if (this.pendingSubmission !== pending) this.dropSubmission();
      this.pendingSubmission = null;
    };
    this.controller = new VoiceInputController({
      retryFailedRecording: true,
      saveRecording: async (uri, { signal, draft }) => {
        const { target } = this;
        if (!target?.saveRecording) return false;
        await toQueue(target.saveRecording, uri, signal, () => ({
          startedAt: Date.now(),
          options: platformInput.getTranscriptionOptions(),
          cleanup: recordingPreferences?.cleanup ?? null,
          chat: undefined,
          draft: { text: draft.text, selection: draft.selection },
          editor: target,
        }));
        return true;
      },
      recorder: platform.recorder,
      canStart: () => !this.target?.attachRecording || readRawAudioChoice() === true,
      getRecordingHandler: () => {
        const target = this.target;
        if (target?.queueRecording) {
          const { queueRecording } = target;
          const startedAt = Date.now();
          const recordingOptions = platformInput.getTranscriptionOptions();
          queuedOptions = recordingOptions;
          const cleanup = recordingPreferences?.cleanup ?? null;
          const draft = target.readDraft() ?? { text: "", selection: { start: 0, end: 0 } };
          let chat: JocaSpeechCleanupChatContext | undefined;
          // Read while recording, so stopping never waits for it.
          if (cleanup)
            void jocaChatContextFor(target.readContext().clientSettings)?.().then((context) => {
              chat = context;
            });
          return (uri, { signal }) =>
            toQueue(queueRecording, uri, signal, () => ({
              startedAt,
              options: recordingOptions,
              cleanup,
              chat,
              draft,
              editor: this.target ?? target,
            }));
        }
        const attach = target?.attachRecording;
        if (!target || !attach) return null;
        return async (uri, options) => {
          await attach(uri, options);
          const waiting = this.pendingSubmission && target.waitForSubmission?.(options.signal);
          if (waiting) await waiting;
          if (!options.signal.aborted && this.pendingSubmission?.ownerKey === target.ownerKey) {
            const draft = target.readDraft();
            if (draft) this.pendingSubmission.text = draft.text;
          }
        };
      },
      getTranscriber: () => (key.grantId ? platform.transcriber : null),
      requestPermission: async () => ({ granted: true, canAskAgain: true }),
      configureRecording: async () => undefined,
      releaseRecording: async () => platform.cancelRecording(),
      deleteRecording: platform.deleteRecording,
      postProcess,
      onPostProcessingError: async (error) => {
        const m = await getMessages();
        const added = m(msg("The original transcript was added."));
        const detail = isEnvironmentInternalError(error) ? textoDoEcra(error.detail) : undefined;
        toastManager.add({
          type: "warning",
          title: m(msg("Transcript cleanup failed")),
          description: detail ? `${detail} ${added}` : added,
        });
      },
      waitForDraft: (signal) => {
        const target = this.target;
        const waiting = this.pendingSubmission && target?.waitForSubmission?.(signal);
        if (!waiting) return target?.waitForDraft?.(signal);
        return waiting.then(() =>
          signal.aborted ? undefined : this.target?.waitForDraft?.(signal),
        );
      },
      readDraft: (): VoiceDraftSnapshot | null => {
        const target = this.target;
        // The queue needs no draft: the words find their place, or make one, when they are ready.
        const draft =
          target?.readDraft() ??
          (target?.queueRecording ? { text: "", selection: { start: 0, end: 0 } } : null);
        return target && draft ? { ownerKey: target.ownerKey, ...draft } : null;
      },
      commitDraft: (text, selection) => {
        const ownerKey = this.target?.ownerKey ?? null;
        this.target?.commitDraft(text, selection);
        if (ownerKey !== null && this.pendingSubmission?.ownerKey === ownerKey) {
          this.pendingSubmission.text = text;
        }
      },
      onDraftCommitted: () => this.forgetSaid(),
      onStateChange: (state) => {
        // JOCA: VOZ-LIVE
        const keepsAudio = this.target?.keepsAudioPlaying === true;
        // JOCA: U2
        setRecordingForSystemMute(this, state.phase === "recording" && !keepsAudio);
        // JOCA: VOZ-PAUSA
        setRecordingForMediaPause(
          this,
          (state.phase === "preparing" || state.phase === "recording") && !keepsAudio,
          () => this.target?.readContext().clientSettings.jocaVoicePauseMedia ?? true,
        );
        if (this.disposed) return;
        const recordingStartedAt =
          state.phase !== "recording" ? null : (this.snapshot.recordingStartedAt ?? Date.now());
        this.publish({
          ...this.snapshot,
          state,
          recordingStartedAt,
          sendPending: voiceInputBlocksSubmission(state) && this.pendingSubmission !== null,
        });
        if (this.target?.attachRecording) {
          for (const listener of registryListeners) listener();
        }
        if (state.phase !== "recording" && state.phase !== "transcribing")
          this.publishActivity(SILENT_ACTIVITY);
        // The microphone went away, but the words reached the draft like any others.
        if (state.errorCode === "recording-kept" && this.submitReady()) return;
        if (state.phase === "error") {
          this.dropSubmission();
          if (state.errorCode === "no-speech") this.forgetSaid();
          else if (!this.canRetry()) this.keepAside();
          return;
        }
        if (state.phase === "idle" && !this.submitReady()) this.pendingSubmission = null;
      },
    });
  }

  /** Sends what was waiting for the words, once they are in the draft. */
  private submitReady(): boolean {
    const pending = this.pendingSubmission;
    if (pending?.text === undefined) return false;
    this.pendingSubmission = null;
    pending.submit(pending.text);
    return true;
  }

  get state(): VoiceInputState {
    return this.controller.currentState;
  }

  get ownerKey(): string | null {
    return this.target?.ownerKey ?? null;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): VoiceInputSessionSnapshot => this.snapshot;

  readonly subscribeActivity = (listener: () => void): (() => void) => {
    this.activityListeners.add(listener);
    return () => this.activityListeners.delete(listener);
  };

  /** Notifies as each level joins the history, so a meter can draw it without a React render. */
  readonly subscribeLevel = (listener: () => void): (() => void) => {
    this.levelListeners.add(listener);
    return () => this.levelListeners.delete(listener);
  };

  readonly getActivity = (): VoiceInputSessionActivity => this.activity;

  /** The recording's levels so far, mutated in place as each one arrives. */
  readonly getLevelHistory = (): Float32Array => this.levelHistory;

  /** Starts recording into `target`, or does nothing while another draft holds the microphone. */
  start(
    target: VoiceInputTarget,
    onSpeechStatus?: (status: EnvironmentSpeechStatus) => void,
  ): Promise<void> {
    if (this.disposed) return Promise.resolve();
    const busyElsewhere =
      voiceInputBlocksSubmission(this.controller.currentState) &&
      this.target?.ownerKey !== target.ownerKey;
    if (busyElsewhere) return Promise.resolve();
    this.pendingSubmission = null;
    if (!this.canRetry(target)) this.keepAside();
    this.target = target;
    this.onSpeechStatus = onSpeechStatus;
    this.levelHistory.fill(0);
    for (const listener of this.levelListeners) listener();
    this.publishActivity(SILENT_ACTIVITY);
    const draftHadText = (target.readDraft()?.text.trim().length ?? 0) > 0;
    this.publish({ ...this.snapshot, target, draftHadText });
    return this.controller.start();
  }

  /** A newly mounted editor for the recording's draft replaces the target that started it. */
  adopt(target: VoiceInputTarget): void {
    if (this.disposed || this.target?.ownerKey !== target.ownerKey) return;
    this.target = target;
    this.publish({ ...this.snapshot, target });
  }

  /** Only a successful transcript or recording attachment releases the queued send. */
  queueSubmission(
    ownerKey: string,
    submit: (text: string) => void,
    direct: DirectVoiceSend | null = null,
  ): boolean {
    if (
      this.disposed ||
      this.target?.ownerKey !== ownerKey ||
      !voiceInputBlocksSubmission(this.controller.currentState)
    ) {
      return false;
    }
    const sent = this.target.queueRecording ? this.target.readDraft() : null;
    const taken = direct && sent?.text ? sent.text : null;
    const release = taken === null ? undefined : this.target.holdText?.(taken);
    // Only a recording made for the queue is sent by it; any other goes through the composer.
    const queued = this.target.queueRecording ? direct : null;
    this.pendingSubmission = { ownerKey, submit, direct: queued, sent, release };
    if (taken !== null) this.target.commitDraft("", { start: 0, end: 0 });
    this.publish({ ...this.snapshot, sendPending: true });
    if (this.controller.currentState.phase === "recording") {
      void this.stop();
    }
    return true;
  }

  /** What a direct send took from the composer goes back when the recording did not leave. */
  private dropSubmission(): void {
    const pending = this.pendingSubmission;
    this.pendingSubmission = null;
    if (!pending?.direct || !pending.sent?.text || !this.target) return;
    const { text } = pending.sent;
    const draft = this.target.readDraft();
    // A blocked or closed composer takes nothing, so the held copy stays for the next start.
    if (!draft || !this.target.acceptsDraft()) return;
    const restored = draft.text ? `${text}\n${draft.text}` : text;
    this.target.commitDraft(restored, { start: restored.length, end: restored.length });
    pending.release?.();
  }

  stop(): Promise<void> {
    const stopping = this.controller.stop();
    this.track(stopping);
    return stopping;
  }

  private track(finishing: Promise<void> | void): void {
    if (
      finishing &&
      this.target?.queueRecording &&
      this.controller.currentState.phase === "transcribing"
    )
      this.handingOver = finishing;
  }

  /** The controller still holds this recording, and starting again transcribes it. */
  private canRetry(target = this.target): boolean {
    return (
      !this.streamed &&
      !target?.queueRecording &&
      !target?.attachRecording &&
      this.target?.ownerKey === target?.ownerKey &&
      this.controller.currentState.errorCode === "transcription-failed"
    );
  }

  /** Dictation into other programs saves its own, and the voice conversation has no draft. */
  private get keepsWords(): boolean {
    return this.target !== null && !this.target.keepPcm && !this.target.keepsAudioPlaying;
  }

  private backUp(pcm: Float32Array): void {
    if (!this.keepsWords) return;
    const options = this.options ?? this.readOptions();
    const label = this.target?.label ?? null;
    this.backup ??= import("../joca/audio/guardarGravacao").then(
      ({ backUpRecording }) => backUpRecording(label),
      () => null,
    );
    void this.backup.then((backup) => backup?.add(pcm, options));
  }

  /** The words reached their place, or the person threw them away. */
  private forgetSaid(): void {
    this.said = [];
    void this.backup?.then((backup) => backup?.forget());
    this.backup = null;
  }

  /** The queue could not store it: the words on disk stay until the recording is safe. */
  private keepUntil(safe: Promise<void>, release: (() => void) | undefined): void {
    const { backup } = this;
    this.said = [];
    this.backup = null;
    void safe.then(async () => {
      release?.();
      (await backup)?.forget();
    });
  }

  /** Saves what was said and went nowhere, for the person to find in the dictation history. */
  private keepAside(): void {
    const { said, target, backup } = this;
    this.streamed = false;
    if (!said.length || !target || !this.keepsWords) return this.forgetSaid();
    this.said = [];
    this.backup = null;
    const options = this.options ?? this.readOptions();
    void Promise.all([import("../joca/audio/guardarGravacao"), backup])
      .then(([{ keepRecording }, saved]) => keepRecording(said, options, target.label, saved))
      .catch((error: unknown) => console.error("[joca] a recording could not be kept", error));
  }

  /** Only the person throws words away: anything else that ends a recording gives it to the queue. */
  private handOver(): boolean {
    if (!this.target?.queueRecording) return false;
    const { phase } = this.controller.currentState;
    if (phase === "recording") void this.stop();
    return phase === "recording" || phase === "transcribing";
  }

  /** The editor can't take dictation any more. */
  interrupt(): void {
    if (this.handOver()) return;
    this.keepAside();
    this.cancel();
  }

  cancel(): void {
    this.forgetSaid();
    this.dropSubmission();
    this.controller.cancel();
  }

  skipPostProcessing(): void {
    this.controller.skipPostProcessing();
  }

  /**
   * The editor for `ownerKey` now shows another draft. A recording with a queue goes there; of the
   * others, only a persistent target whose stored draft still exists keeps going.
   */
  ownerChanged(ownerKey: string): void {
    if (this.target?.ownerKey !== ownerKey || this.handOver()) return;
    if (this.target.persistent && this.target.readDraft() !== null) return;
    this.pendingSubmission = null;
    this.keepAside();
    this.controller.ownerChanged();
  }

  dispose(): void {
    if (this.handOver() && this.handingOver) {
      void this.handingOver.finally(() => this.end());
      return;
    }
    this.end();
  }

  private end(): void {
    this.keepAside();
    this.disposed = true;
    this.pendingSubmission = null;
    // JOCA: U2
    setRecordingForSystemMute(this, false);
    // JOCA: VOZ-PAUSA
    setRecordingForMediaPause(this, false, () => false);
    this.controller.dispose();
    this.listeners.clear();
    this.activityListeners.clear();
  }

  private publish(snapshot: VoiceInputSessionSnapshot): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }

  private publishActivity(activity: VoiceInputSessionActivity): void {
    if (
      activity.level === this.activity.level &&
      activity.levels === this.activity.levels &&
      activity.preview === this.activity.preview
    )
      return;
    this.activity = activity;
    for (const listener of this.activityListeners) listener();
  }
}

const sessions = new Map<VoiceInputSession, number>();
const registryListeners = new Set<() => void>();

export function hasActiveVoiceInput(ownerKey: string): boolean {
  for (const session of sessions.keys()) {
    if (session.ownerKey === ownerKey && voiceInputBlocksSubmission(session.state)) return true;
  }
  return false;
}

export function hasActiveVoiceInputMatching(predicate: (ownerKey: string) => boolean): boolean {
  for (const session of sessions.keys()) {
    if (
      session.ownerKey !== null &&
      voiceInputBlocksSubmission(session.state) &&
      predicate(session.ownerKey)
    ) {
      return true;
    }
  }
  return false;
}

function sameKey(session: VoiceInputSession, key: SessionKey): boolean {
  return (
    session.key.prepared === key.prepared &&
    session.key.grantId === key.grantId &&
    session.key.cloudProvider === key.cloudProvider &&
    session.key.cloudModel === key.cloudModel
  );
}

function findSession(key: SessionKey): VoiceInputSession | null {
  for (const session of sessions.keys()) if (sameKey(session, key)) return session;
  return null;
}

/** Every holder of a destination shares one session; the last release disposes it. */
function retainVoiceInputSession(key: SessionKey): () => void {
  const session = findSession(key) ?? new VoiceInputSession(key);
  sessions.set(session, (sessions.get(session) ?? 0) + 1);
  for (const listener of registryListeners) listener();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const count = (sessions.get(session) ?? 1) - 1;
    if (count > 0) {
      sessions.set(session, count);
      return;
    }
    sessions.delete(session);
    session.dispose();
    for (const listener of registryListeners) listener();
  };
}

function subscribeRegistry(listener: () => void): () => void {
  registryListeners.add(listener);
  return () => registryListeners.delete(listener);
}

// A raw recording and its error belong to the draft until it finishes or is dismissed.
function activeRecording() {
  for (const session of sessions.keys()) {
    if (session.getSnapshot().target?.attachRecording && session.state.phase !== "idle")
      return session;
  }
  return null;
}

export function useRetainedVoiceInputSession(input: {
  readonly prepared: PreparedConnection | null;
  readonly grantId: string | null;
  readonly onDevice?: boolean | undefined;
  readonly cloudProvider?: CloudSpeechProvider | undefined;
  readonly cloudModel?: CloudSpeechModelId | undefined;
}) {
  const [rawAudio] = useRawAudioChoice();
  const recording = useSyncExternalStore(subscribeRegistry, activeRecording);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retain raw capture independently of changes to the transcription destination
  useEffect(() => (recording ? retainVoiceInputSession(recording.key) : undefined), [recording]);
  const { cloudProvider, cloudModel } = input;
  const prepared = input.onDevice ? null : input.prepared;
  const grantId = input.onDevice || prepared ? input.grantId : null;
  const ready = grantId !== null || rawAudio === true;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retains the shared recording session for this destination while mounted
  useEffect(() => {
    if (!ready || typeof navigator === "undefined") return;
    return retainVoiceInputSession({ prepared, grantId, cloudProvider, cloudModel });
  }, [ready, prepared, grantId, cloudProvider, cloudModel]);
  const destinationSession = useSyncExternalStore(subscribeRegistry, () =>
    ready ? findSession({ prepared, grantId, cloudProvider, cloudModel }) : null,
  );
  return { session: recording ?? destinationSession, destinationSession };
}

const IDLE_SNAPSHOT: VoiceInputSessionSnapshot = {
  state: IDLE_VOICE_STATE,
  target: null,
  recordingStartedAt: null,
  draftHadText: false,
  sendPending: false,
};
const noSubscription = () => () => {};

export function useVoiceInputSessionSnapshot(
  session: VoiceInputSession | null,
): VoiceInputSessionSnapshot {
  const m = useMessages();
  const snapshot = useSyncExternalStore(
    session?.subscribe ?? noSubscription,
    session ? session.getSnapshot : () => IDLE_SNAPSHOT,
  );
  const state = resolveVoiceInputState(snapshot.state, m);
  return state === snapshot.state ? snapshot : { ...snapshot, state };
}

export function useVoiceInputSessionActivity<T>(
  session: VoiceInputSession | null,
  ownerKey: string | null,
  select: (activity: VoiceInputSessionActivity) => T,
): T {
  // Activity changes many times a second, so only the owning editor reads it, and only the part
  // it shows: a reader of the live text does not re-render for each level.
  const owns = useSyncExternalStore(
    session?.subscribe ?? noSubscription,
    () => session !== null && ownerKey !== null && session.ownerKey === ownerKey,
  );
  return useSyncExternalStore(owns && session ? session.subscribeActivity : noSubscription, () =>
    select(owns && session ? session.getActivity() : SILENT_ACTIVITY),
  );
}

// Editors register the owner they show, so the indicator appears only while its draft is off screen.
const presentedOwners = new Map<string, number>();
const presentationListeners = new Set<() => void>();

export function presentVoiceOwner(ownerKey: string): () => void {
  presentedOwners.set(ownerKey, (presentedOwners.get(ownerKey) ?? 0) + 1);
  for (const listener of presentationListeners) listener();
  return () => {
    const count = (presentedOwners.get(ownerKey) ?? 1) - 1;
    if (count > 0) presentedOwners.set(ownerKey, count);
    else presentedOwners.delete(ownerKey);
    for (const listener of presentationListeners) listener();
  };
}

function subscribePresentation(listener: () => void): () => void {
  presentationListeners.add(listener);
  return () => presentationListeners.delete(listener);
}

export function useVoiceOwnerPresented(ownerKey: string | null): boolean {
  return useSyncExternalStore(
    subscribePresentation,
    () => ownerKey !== null && presentedOwners.has(ownerKey),
  );
}

export function backgroundVoiceInput() {
  for (const session of sessions.keys()) {
    if (
      session.ownerKey !== null &&
      !presentedOwners.has(session.ownerKey) &&
      voiceInputBlocksSubmission(session.state)
    )
      return session;
  }
  return null;
}

export function hasPresentedActiveVoiceInput(): boolean {
  for (const session of sessions.keys()) {
    if (
      session.ownerKey !== null &&
      presentedOwners.has(session.ownerKey) &&
      voiceInputBlocksSubmission(session.state)
    ) {
      return true;
    }
  }
  return false;
}
