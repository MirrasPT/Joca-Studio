// Joca Studio — VOZ-PAUSA: põe em pausa o que está a tocar no aparelho enquanto alguma gravação de voz
// está a preparar ou a gravar, e retoma só o que o Studio pausou. Cada sessão de voz é um dono; a pausa
// pede-se quando o primeiro entra e a retoma quando o último sai. Só na app de computador (ponte
// `jocaDesktop`, processo principal em `apps/desktop/src/joca/pausarSom/`); no browser não faz nada.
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
  readonly apps: ReadonlyArray<{
    readonly app: VoicePauseApp;
    readonly state: VoicePauseAppState;
    readonly at: string;
  }>;
}

interface JocaVoicePauseBridge {
  readonly setVoicePauseMedia?: (active: boolean) => Promise<unknown>;
  readonly readVoicePauseStatus?: () => Promise<unknown>;
}

const APPS: ReadonlyArray<VoicePauseApp> = ["windows", "spotify", "music", "chrome", "safari"];
const STATES: ReadonlyArray<VoicePauseAppState> = [
  "ok",
  "not-running",
  "not-installed",
  "no-automation",
  "no-javascript",
  "timeout",
  "failed",
];
const PROBLEMS: ReadonlyArray<VoicePauseAppState> = [
  "no-automation",
  "no-javascript",
  "timeout",
  "failed",
];
const PLATFORMS: ReadonlyArray<VoicePauseStatus["platform"]> = ["win32", "darwin", "other"];

const recording = new Set<object>();

function bridge(): JocaVoicePauseBridge | undefined {
  return (globalThis as { jocaDesktop?: JocaVoicePauseBridge }).jocaDesktop;
}

/** A ponte só existe na app de computador; a linha das Definições só aparece com ela. */
export function hasVoicePauseBridge(): boolean {
  return typeof bridge()?.setVoicePauseMedia === "function";
}

/** Síncrona: nunca espera pela ponte. `isEnabled` só é lido quando o dono entra. */
export function setRecordingForMediaPause(
  owner: object,
  active: boolean,
  isEnabled: () => boolean,
): void {
  const before = recording.size > 0;
  if (!active) recording.delete(owner);
  else if (!recording.has(owner) && isEnabled()) recording.add(owner);
  const after = recording.size > 0;
  if (before === after) return;
  const setVoicePauseMedia = bridge()?.setVoicePauseMedia;
  if (typeof setVoicePauseMedia !== "function") {
    console.warn("[joca:voz] media pause is not available here");
    return;
  }
  try {
    setVoicePauseMedia(after).catch((error: unknown) =>
      console.warn("[joca:voz] could not change the media pause", error),
    );
  } catch (error) {
    console.warn("[joca:voz] could not change the media pause", error);
  }
}

export async function readVoicePauseStatus(): Promise<VoicePauseStatus | null> {
  const read = bridge()?.readVoicePauseStatus;
  if (typeof read !== "function") return null;
  try {
    return lerEstadoPausaSom(await read());
  } catch (error) {
    console.warn("[joca:voz] could not read the media pause status", error);
    return null;
  }
}

function isOneOf<T extends string>(list: ReadonlyArray<T>, value: unknown): value is T {
  return typeof value === "string" && (list as ReadonlyArray<string>).includes(value);
}

export function lerEstadoPausaSom(valor: unknown): VoicePauseStatus | null {
  if (typeof valor !== "object" || valor === null) return null;
  const { supported, platform, apps } = valor as Record<string, unknown>;
  if (typeof supported !== "boolean" || !isOneOf(PLATFORMS, platform) || !Array.isArray(apps)) {
    return null;
  }
  const lidas: Array<VoicePauseStatus["apps"][number]> = [];
  for (const item of apps as ReadonlyArray<unknown>) {
    if (typeof item !== "object" || item === null) return null;
    const { app, state, at } = item as Record<string, unknown>;
    if (!isOneOf(APPS, app) || !isOneOf(STATES, state) || typeof at !== "string") return null;
    lidas.push({ app, state, at });
  }
  return { supported, platform, apps: lidas };
}

/** Só o que o dono precisa de ver: falta de permissão, sem resposta ou falha. */
export function problemasDaPausa(
  estado: VoicePauseStatus,
): ReadonlyArray<{ readonly app: VoicePauseApp; readonly state: VoicePauseAppState }> {
  return estado.apps
    .filter((item) => PROBLEMS.includes(item.state))
    .map(({ app, state }) => ({ app, state }));
}
