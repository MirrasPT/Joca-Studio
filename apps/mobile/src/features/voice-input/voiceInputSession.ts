import type { JocaAudioUnsaved } from "@t3tools/client-runtime/state/joca-audio";
import type { ModelSelection, RuntimeMode } from "@t3tools/contracts";
import {
  resolveTranscriptCommit,
  VoiceInputController,
  voiceInputBlocksSubmission,
  type VoiceDraftSnapshot,
  type VoiceInputControllerDependencies,
  type VoiceRecordingHandler,
  type VoiceInputPhase,
  type VoiceInputState,
} from "@t3tools/client-runtime/voice-input";

import { normalizeVoiceInputDecibels, VOICE_WAVEFORM_SAMPLE_COUNT } from "./voiceInputMetering";
import { resolvePendingDictationSend } from "./voiceInputPresentation";

const VOICE_METERING_INTERVAL_MS = 80;
const NO_SPEECH_NOTE_MS = 2_500;
const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };
const SILENT_LEVELS: ReadonlyArray<number> = Array<number>(VOICE_WAVEFORM_SAMPLE_COUNT).fill(0);

/** How a queued recording goes out by itself, without passing through the draft. */
export type DirectVoiceSend = {
  readonly modelSelection: ModelSelection;
  readonly steer?: true;
  /** Only when it differs from the chat's own. */
  readonly runtimeMode?: RuntimeMode;
};

/** A finished recording leaving the microphone for the audio queue. */
export type QueuedVoiceRecording = {
  readonly uri: string;
  readonly signal: AbortSignal;
  readonly startedAt: number;
  readonly target: VoiceInputTarget;
  /** The draft, and its reset generation, as they were when the recording started. */
  readonly draft: VoiceDraftSnapshot;
  readonly revision: string | number | null;
  readonly direct: DirectVoiceSend | null;
  /** The draft when the person pressed Send. A direct send took it out of the composer. */
  readonly sent: VoiceDraftSnapshot | null;
  /** Sends the draft once the text is in it. */
  readonly submit: (() => void) | null;
};

export type VoiceInputTarget = {
  readonly ownerKey: string;
  readonly label?: string;
  /** Brings the draft being dictated into back on screen. */
  readonly open?: () => void;
  readonly readDraft: () => VoiceDraftSnapshot | null;
  readonly waitForDraft?: VoiceInputControllerDependencies["waitForDraft"];
  /** Editable drafts can change text during dictation, but a reset still invalidates the recording. */
  readonly readResetGeneration?: (() => number) | undefined;
  readonly commitDraft: VoiceInputControllerDependencies["commitDraft"];
  readonly recordingHandler?: VoiceRecordingHandler | null;
  /** Takes the recording so the microphone is free as soon as it is saved. */
  readonly queueRecording?:
    | ((recording: QueuedVoiceRecording) => Promise<JocaAudioUnsaved | void>)
    | null;
  /** Where a recording waits when the spending cap keeps the cloud from transcribing it. */
  readonly saveRecording?: VoiceInputTarget["queueRecording"];
  /** Keeps what a direct send takes out of the composer, until the result is called. */
  readonly holdText?: ((text: string) => () => void) | undefined;
};

export type VoiceInputSnapshot = {
  readonly state: VoiceInputState;
  readonly ownerKey: string | null;
  readonly label: string | null;
  readonly elapsedSeconds: number;
  readonly focusedOwners: ReadonlySet<string>;
  /** The owner waiting for a transcript or recording before sending. */
  readonly pendingSendOwnerKey: string | null;
  /** The draft already held text when this recording began, so its meter must not cover it. */
  readonly draftHadText: boolean;
  readonly rawAudio: boolean;
  /** The recording goes to the audio queue instead of being transcribed here. */
  readonly queued: boolean;
};

export type VoiceRecordingSample = {
  readonly durationMillis: number;
  readonly metering: number | undefined;
};

export type VoiceInputSessionDependencies = Omit<
  VoiceInputControllerDependencies,
  | "readDraft"
  | "waitForDraft"
  | "commitDraft"
  | "onDraftCommitted"
  | "onStateChange"
  | "getRecordingHandler"
  | "canStart"
> & {
  readonly canStart: (rawAudio: boolean, queued: boolean) => boolean;
  /** Reads the live recorder, or null when it is not capturing. */
  readonly sampleRecording: () => VoiceRecordingSample | null;
  /** Levels change every metering tick, so they bypass React state. */
  readonly publishAudioLevels: (levels: ReadonlyArray<number>) => void;
  /** Holds the screen awake while recording; returns the release. */
  readonly keepAwake: () => () => void;
};

export function createVoiceInputTarget(
  ownerKey: string,
  readText: () => string | null,
  commitDraft: VoiceInputTarget["commitDraft"],
  selection: VoiceDraftSnapshot["selection"] | (() => VoiceDraftSnapshot["selection"]),
): VoiceInputTarget {
  return {
    ownerKey,
    readDraft: () => {
      const text = readText();
      if (text === null) return null;
      return {
        ownerKey,
        text,
        selection: typeof selection === "function" ? selection() : selection,
      };
    },
    commitDraft,
  };
}

/**
 * The app's single voice input: it owns the controller, the recording-only
 * side effects (keep-awake, metering) and publishes what the UI renders.
 */
export class VoiceInputSession {
  readonly controller: VoiceInputController;
  private readonly dependencies: VoiceInputSessionDependencies;
  private target: VoiceInputTarget | null = null;
  private nextTranscriptId = 0;
  private transcript: {
    id: number;
    text: string;
    rebase: NonNullable<Parameters<VoiceInputTarget["commitDraft"]>[2]>;
  } | null = null;
  private startRevision: string | number | null = null;
  private pendingSend: {
    readonly ownerKey: string;
    readonly send: () => void;
    readonly direct: DirectVoiceSend | null;
    readonly sent: VoiceDraftSnapshot | null;
    readonly release: (() => void) | undefined;
    committed: boolean;
  } | null = null;
  private snapshot: VoiceInputSnapshot = {
    state: IDLE_STATE,
    ownerKey: null,
    label: null,
    elapsedSeconds: 0,
    focusedOwners: new Set(),
    pendingSendOwnerKey: null,
    draftHadText: false,
    rawAudio: false,
    queued: false,
  };
  private readonly listeners = new Set<() => void>();
  private audioLevels = SILENT_LEVELS;
  private releaseKeepAwake: (() => void) | null = null;
  private meteringInterval: ReturnType<typeof setInterval> | null = null;
  private silenceTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(dependencies: VoiceInputSessionDependencies) {
    this.dependencies = dependencies;
    this.controller = new VoiceInputController({
      ...dependencies,
      canStart: () => dependencies.canStart(this.snapshot.rawAudio, this.snapshot.queued),
      saveRecording: async (uri, { signal, draft }) => {
        const save = this.queueHandler(this.target?.saveRecording, draft);
        if (!save) return false;
        await save(uri, { signal });
        return true;
      },
      getRecordingHandler: () =>
        this.queueHandler(this.target?.queueRecording) ?? this.target?.recordingHandler ?? null,
      onStateChange: (state) => this.handleStateChange(state),
      waitForDraft: (signal) => this.target?.waitForDraft?.(signal),
      readDraft: () => {
        const draft = this.target?.readDraft() ?? null;
        // Its text finds its own place later, so a draft sent meanwhile never costs the recording.
        if (this.target?.queueRecording) return draft;
        const revision = this.target?.readResetGeneration?.() ?? draft?.text;
        return revision === this.startRevision ? draft : null;
      },
      commitDraft: (text, selection, rebase) => {
        // Native events can outlive the hook that started the recording, including after navigation.
        if (rebase && this.target?.readResetGeneration) {
          this.transcript = { id: ++this.nextTranscriptId, text, rebase };
        }
        this.target?.commitDraft(text, selection, rebase);
      },
      onDraftCommitted: () => {
        if (this.pendingSend?.ownerKey === this.ownerKey) this.pendingSend.committed = true;
      },
    });
  }

  private queueHandler(
    queueRecording: VoiceInputTarget["queueRecording"],
    capturedDraft?: VoiceDraftSnapshot,
  ): VoiceRecordingHandler | null {
    const { target, startRevision: revision } = this;
    const draft = capturedDraft ?? target?.readDraft();
    if (!target || !queueRecording || !draft) return null;
    const startedAt = Date.now();
    return async (uri, { signal }) => {
      const pending = this.pendingSend;
      const unsaved = await queueRecording({
        uri,
        signal,
        startedAt,
        target,
        draft,
        revision,
        direct: pending?.direct ?? null,
        sent: pending?.sent ?? null,
        submit: pending?.send ?? null,
      });
      const release = pending?.release;
      // Not stored: the held text stays on this phone until the recording is safe.
      if (unsaved) void unsaved.safe.then(() => release?.());
      else release?.();
      this.pendingSend = null;
    };
  }

  /** Puts a queued recording's text where it was dictated, or returns false if that draft is gone. */
  commitQueued({ target, draft, revision }: QueuedVoiceRecording, text: string): boolean {
    const readGeneration = target.readResetGeneration;
    if (readGeneration && readGeneration() !== revision) return false;
    const result = resolveTranscriptCommit(draft, target.readDraft(), text, "auto");
    if (result.kind !== "commit") return result.kind === "empty";
    const rebase: NonNullable<Parameters<VoiceInputTarget["commitDraft"]>[2]> = (current, edit) =>
      resolveTranscriptCommit(draft, current, text, "auto", edit);
    if (readGeneration) {
      // Native edits typed before this text arrives are rebased onto it, as in a live dictation.
      if (this.controller.currentState.phase === "idle") {
        this.target = target;
        this.startRevision = revision;
      }
      if (this.ownerKey === target.ownerKey)
        this.transcript = { id: ++this.nextTranscriptId, text: result.text, rebase };
    }
    target.commitDraft(result.text, result.selection, rebase);
    return true;
  }

  dictationEditFor(ownerKey: string | null) {
    const current = () =>
      ownerKey !== null &&
      this.ownerKey === ownerKey &&
      this.target?.readResetGeneration?.() === this.startRevision
        ? this.transcript
        : null;
    return {
      idFor: (value: string) => {
        const pending = current();
        return pending?.text === value ? pending.id : undefined;
      },
      rebase: (event: {
        value: string;
        selection: VoiceDraftSnapshot["selection"];
        dictationId?: number;
      }) => {
        const pending = current();
        if (!pending || !ownerKey) return;
        if (
          event.dictationId === undefined ||
          event.dictationId === pending.id ||
          pending.text !== this.target?.readDraft()?.text
        ) {
          this.transcript = null;
          return;
        }
        const result = pending.rebase(
          { ownerKey, text: event.value, selection: event.selection },
          "text" in event ? "paste" : undefined,
        );
        if (result.kind !== "commit") return;
        pending.text = result.text;
        return { value: result.text, selection: result.selection };
      },
    };
  }

  get ownerKey(): string | null {
    return this.target?.ownerKey ?? null;
  }

  get label(): string | null {
    return this.target?.label ?? null;
  }

  openDraft(): void {
    this.target?.open?.();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): VoiceInputSnapshot => this.snapshot;

  setOwnerFocused(ownerKey: string, focused: boolean): void {
    // A draft the user left never sends on its own; its transcript still lands in it.
    const dropsSend =
      !focused && this.pendingSend?.ownerKey === ownerKey && !this.pendingSend.direct;
    if (dropsSend) this.pendingSend = null;
    if (this.snapshot.focusedOwners.has(ownerKey) === focused && !dropsSend) return;
    const focusedOwners = new Set(this.snapshot.focusedOwners);
    if (focused) focusedOwners.add(ownerKey);
    else focusedOwners.delete(ownerKey);
    this.publish({
      ...this.snapshot,
      focusedOwners,
      pendingSendOwnerKey: this.pendingSend?.ownerKey ?? null,
    });
  }

  cancel(ownerKey: string | null): void {
    if (ownerKey !== null && this.ownerKey === ownerKey) this.controller.cancel();
  }

  // The first visible note starts the deadline. Moving between the composer and pill
  // must not restart it or announce the same result twice.
  showSilenceNote(): boolean {
    const { state } = this.snapshot;
    if (state.errorCode !== "no-speech" || this.silenceTimer !== undefined) return false;
    this.silenceTimer = setTimeout(() => {
      if (this.snapshot.state === state) this.controller.cancel();
    }, NO_SPEECH_NOTE_MS);
    return true;
  }

  retry(): Promise<void> {
    // A fresh recording needs the composer's current model and attachment limits.
    if (!this.target || this.target.recordingHandler || this.snapshot.state.phase !== "error")
      return Promise.resolve();
    return this.start(this.target);
  }

  /** Finish recording and send once the audio or transcript is in the owner's draft. */
  queueSend(ownerKey: string, send: () => void, direct: DirectVoiceSend | null = null): boolean {
    const phase = this.controller.currentState.phase;
    if (
      this.ownerKey !== ownerKey ||
      this.pendingSend !== null ||
      // Once handed over, a recording is no longer this draft's to send.
      (phase !== "recording" && this.target?.queueRecording) ||
      (phase !== "recording" && phase !== "transcribing" && phase !== "post-processing")
    ) {
      return false;
    }
    const sent = this.target?.queueRecording ? this.target.readDraft() : null;
    const release = direct && sent?.text ? this.target?.holdText?.(sent.text) : undefined;
    // Only a recording made for the queue is sent by it; any other goes through the composer.
    const queued = this.target?.queueRecording ? direct : null;
    this.pendingSend = { ownerKey, send, direct: queued, sent, release, committed: false };
    if (direct && sent?.text) this.target?.commitDraft("", { start: 0, end: 0 });
    this.publish({ ...this.snapshot, pendingSendOwnerKey: ownerKey });
    if (phase === "recording") void this.controller.stop();
    return true;
  }

  start(target: VoiceInputTarget): Promise<void> {
    const rawAudio = Boolean(target.recordingHandler);
    const queued = Boolean(target.queueRecording);
    if (!this.dependencies.canStart(rawAudio, queued)) return Promise.resolve();
    if (voiceInputBlocksSubmission(this.controller.currentState)) return Promise.resolve();
    this.pendingSend = null;
    this.transcript = null;
    this.target = target;
    const draft = target.readDraft();
    this.startRevision = target.readResetGeneration?.() ?? draft?.text ?? null;
    this.publish({
      ...this.snapshot,
      rawAudio,
      queued,
      draftHadText: (draft?.text.trim().length ?? 0) > 0,
    });
    return this.controller.start();
  }

  dispose(): void {
    clearTimeout(this.silenceTimer);
    this.pendingSend = null;
    this.controller.dispose();
    this.stopRecordingActivity();
    this.listeners.clear();
  }

  private handleStateChange(state: VoiceInputState): void {
    if (this.silenceTimer !== undefined && this.snapshot.state !== state) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = undefined;
    }
    const previousPhase = this.snapshot.state.phase;
    let elapsedSeconds = this.snapshot.elapsedSeconds;
    if (state.phase !== previousPhase) {
      if (previousPhase === "recording") this.stopRecordingActivity();
      if (capturesAudio(state.phase)) {
        if (this.audioLevels.some((level) => level !== 0)) this.setAudioLevels(SILENT_LEVELS);
        elapsedSeconds = 0;
      }
    }
    const pendingSend = this.pendingSend;
    const sendStep = pendingSend
      ? resolvePendingDictationSend({
          phase: state.phase,
          committed: pendingSend.committed,
          sameOwner: pendingSend.ownerKey === this.ownerKey,
        })
      : null;
    if (sendStep === "send" || sendStep === "clear") this.pendingSend = null;
    if (sendStep === "clear" && pendingSend) this.returnDraft(pendingSend);
    if (state.phase === "idle" && (this.target?.recordingHandler || this.target?.queueRecording))
      this.target = null;
    this.publish({
      ...this.snapshot,
      state,
      rawAudio: Boolean(this.target?.recordingHandler),
      queued: Boolean(this.target?.queueRecording),
      ownerKey: this.ownerKey,
      label: this.label,
      elapsedSeconds,
      pendingSendOwnerKey: this.pendingSend?.ownerKey ?? null,
    });
    if (sendStep === "send") pendingSend?.send();
    if (state.phase === "recording" && previousPhase !== "recording") {
      this.startRecordingActivity();
    }
  }

  /** What a direct send took from the composer goes back when the recording did not leave. */
  private returnDraft({ direct, sent, release }: NonNullable<typeof this.pendingSend>): void {
    if (!direct || !sent?.text) return;
    const later = this.target?.readDraft()?.text;
    const text = later ? `${sent.text}\n${later}` : sent.text;
    this.target?.commitDraft(text, { start: text.length, end: text.length });
    release?.();
  }

  private startRecordingActivity(): void {
    this.releaseKeepAwake = this.dependencies.keepAwake();
    this.sampleRecording();
    this.meteringInterval = setInterval(() => this.sampleRecording(), VOICE_METERING_INTERVAL_MS);
  }

  private stopRecordingActivity(): void {
    if (this.meteringInterval !== null) clearInterval(this.meteringInterval);
    this.meteringInterval = null;
    this.releaseKeepAwake?.();
    this.releaseKeepAwake = null;
  }

  private sampleRecording(): void {
    if (this.controller.currentState.phase !== "recording") return;
    const sample = this.dependencies.sampleRecording();
    if (!sample) return;

    const level = normalizeVoiceInputDecibels(sample.metering);
    if (level !== 0 || this.audioLevels.some((sample) => sample !== 0)) {
      this.setAudioLevels([...this.audioLevels.slice(1), level]);
    }

    const elapsedSeconds = Math.max(0, Math.floor(sample.durationMillis / 1_000));
    if (elapsedSeconds !== this.snapshot.elapsedSeconds) {
      this.publish({ ...this.snapshot, elapsedSeconds });
    }
  }

  private setAudioLevels(levels: ReadonlyArray<number>): void {
    this.audioLevels = levels;
    this.dependencies.publishAudioLevels(levels);
  }

  private publish(snapshot: VoiceInputSnapshot): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }
}

function capturesAudio(phase: VoiceInputPhase): boolean {
  return phase === "preparing" || phase === "recording";
}
