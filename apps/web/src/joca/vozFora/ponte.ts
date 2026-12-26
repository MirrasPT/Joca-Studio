import type {
  JocaOverlaySession,
  JocaVoiceDelivered,
  JocaVoiceDelivery,
  JocaVoiceFocus,
  JocaVoicePicture,
} from "@t3tools/contracts";

export interface VoiceBridge {
  supported: boolean;
  focus(sessionId: string): Promise<JocaVoiceFocus | null>;
  deliver(input: JocaVoiceDelivery): Promise<JocaVoiceDelivered>;
  /** False when the app came without the piece that pastes. */
  pastes(): Promise<boolean>;
  picture(input: JocaVoicePicture): Promise<string>;
  /** Gives back a box, or a press that never needed one. */
  release(tokenOrPress: string): Promise<void>;
  /** The computer locked or went to sleep: the dictation ends here and is only copied later. */
  onStop(callback: () => void): () => void;
}
interface Desktop {
  vozFora: VoiceBridge;
  janela: { sync(session: JocaOverlaySession): Promise<unknown> };
}
export function desktop() {
  const bridge = (globalThis as { jocaDesktop?: Desktop }).jocaDesktop;
  return bridge?.vozFora?.supported ? bridge : undefined;
}
