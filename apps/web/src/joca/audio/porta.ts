import type { JocaAudioUnsaved } from "@t3tools/client-runtime/state/joca-audio";
import type { EnvironmentId, JocaAudioTarget, ThreadId } from "@t3tools/contracts";

import type { QueuedVoiceRecording } from "../../speech/voiceInputSession";

export interface JocaAudioDoor {
  /**
   * Whether that machine is connected with an audio queue, and the chat's own can take from it.
   * Dictation into another program has no chat, so it passes no target.
   */
  readonly opensTo: (machineId: EnvironmentId | null, target?: JocaAudioTarget) => boolean;
  readonly add: (
    machineId: EnvironmentId,
    target: Extract<JocaAudioTarget, { readonly kind: "thread" }>,
    recording: QueuedVoiceRecording,
  ) => Promise<JocaAudioUnsaved | void>;
  /** Remembers what was typed in that chat until the result is called, even if the app closes. */
  readonly hold: (
    target: Extract<JocaAudioTarget, { readonly kind: "thread" }>,
    text: string,
  ) => () => void;
  /** Whether a recording is still on its way to that unsent draft. */
  readonly holdsFor: (draftId: string) => boolean;
  /** How many recordings of a chat are not in it yet. */
  readonly countFor: (environmentId: EnvironmentId, threadId: ThreadId) => number;
  readonly chatDeleted: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}

/** Set once the queue starts, so the microphone does not load it, nor the state it depends on. */
export const jocaAudioDoor: { current: JocaAudioDoor | null } = { current: null };
