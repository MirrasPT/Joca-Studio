// Joca Studio — VOZ-PAUSA: formas partilhadas pela pausa do som (a web repete-as em
// `apps/web/src/joca/voz/pausarSom.ts`, porque a ponte `jocaDesktop` não é tipada nos contratos).
export type VoicePauseApp = "windows" | "spotify" | "music" | "chrome" | "safari";

export type VoicePauseAppState =
  | "ok"
  | "not-running"
  | "not-installed"
  | "no-automation"
  | "no-javascript"
  | "timeout"
  | "failed";

export interface VoicePauseStatus {
  readonly supported: boolean;
  readonly platform: "win32" | "darwin" | "other";
  /** Da última pausa; `[]` antes da primeira. */
  readonly apps: ReadonlyArray<{
    readonly app: VoicePauseApp;
    readonly state: VoicePauseAppState;
    readonly at: string;
  }>;
}

export interface Pausa {
  readonly apps: ReadonlyArray<{ readonly app: VoicePauseApp; readonly state: VoicePauseAppState }>;
  /** Lança os processos de retoma de forma síncrona na chamada. */
  readonly retomar: () => Promise<void>;
}
