import type {
  JocaDesktopRecoverableRecording,
  JocaScreenBounds,
  JocaScreenCommand,
  JocaScreenSelection,
  JocaScreenSessionState,
  JocaScreenSource,
  JocaScreenTimeline,
} from "@t3tools/contracts";

/** What the small window over the recording says, in the person's language. */
export interface ScreenRecordingLabels {
  readonly title: string;
  readonly pausedTitle: string;
  readonly marked: string;
  readonly pause: string;
  readonly resume: string;
  readonly stop: string;
  readonly send: string;
  readonly noMicrophone: string;
  readonly mouseNotFollowed: string;
}

export interface PonteDoEcra {
  readonly choose: (input: {
    readonly mode: "list" | "region";
    readonly hint?: string;
  }) => Promise<{
    readonly sources: ReadonlyArray<JocaScreenSource>;
    readonly region: {
      readonly bounds: JocaScreenBounds;
      readonly displayId: string;
      readonly scaleFactor: number;
    } | null;
  }>;
  readonly armSource: (sourceId: string) => Promise<boolean>;
  /** Holds the password covers on while the screen is shared in a voice conversation. */
  readonly share: (on: boolean) => Promise<boolean>;
  readonly look: (input: {
    readonly sourceId: string;
    /** The screen or area pictured; null for a window. */
    readonly area: JocaScreenBounds | null;
  }) => Promise<OlharDoEcra>;
  readonly startSession: (input: {
    readonly sessionId: string;
    readonly threadId: string | null;
    readonly selection: JocaScreenSelection;
    readonly outputWidth: number;
    readonly outputHeight: number;
    readonly mimeType: string;
    readonly microphone: boolean;
    readonly labels: ScreenRecordingLabels;
  }) => Promise<JocaScreenSessionState>;
  readonly appendChunk: (input: {
    readonly sessionId: string;
    readonly kind: "video" | "audio";
    readonly dataBase64: string;
    readonly durationMs: number;
  }) => Promise<{ readonly bytes: number }>;
  readonly command: (input: {
    readonly sessionId: string;
    readonly command: JocaScreenCommand;
    /** With `start`: when the video's first moment happened, in milliseconds since 1970. */
    readonly atEpochMs?: number;
  }) => Promise<JocaScreenSessionState | null>;
  readonly finishSession: (input: {
    readonly sessionId: string;
    readonly status: "reviewing" | "finished" | "discard";
  }) => Promise<{
    readonly videoPath: string;
    readonly audioPath: string | null;
    readonly timelinePath: string;
    readonly timeline: JocaScreenTimeline;
    readonly bytes: number;
  } | null>;
  readonly recover: () => Promise<ReadonlyArray<JocaDesktopRecoverableRecording>>;
  readonly discardDraft: (sessionId: string) => Promise<boolean>;
  readonly readDraftChunk: (input: {
    readonly sessionId: string;
    readonly kind: "video" | "audio" | "timeline";
    readonly offset: number;
    readonly length: number;
  }) => Promise<{
    readonly dataBase64: string;
    readonly nextOffset: number | null;
    readonly totalBytes: number;
  }>;
  readonly onState: (listener: (state: JocaScreenSessionState) => void) => () => void;
}

/** What to black out of a picture, in shares of its size, and where the pointer is on it. */
export interface OlharDoEcra {
  readonly tapar: ReadonlyArray<{
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }>;
  readonly ponteiro: { readonly x: number; readonly y: number } | null;
  /** The picture cannot be trusted to be clean: none is sent. */
  readonly proibido: boolean;
  /** The screens changed since sharing began: what was chosen is no longer where it was. */
  readonly ecrasMudaram?: boolean;
}

export function ponteDoEcra(): PonteDoEcra | undefined {
  if (typeof window === "undefined") return undefined;
  const ponte = (window as unknown as { jocaDesktop?: { ecra?: Partial<PonteDoEcra> } }).jocaDesktop
    ?.ecra;
  return typeof ponte?.choose === "function" ? (ponte as PonteDoEcra) : undefined;
}
