// Joca Studio (ROT): onde está a pessoa, para o aviso de um trabalho acabado sair só nesse aparelho.
// Em memória: cada cliente volta a dizer de si em pouco mais de um minuto. Na dúvida, todos.
import type { ClientActivityReportInput, HostPowerSnapshot } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

export type Aparelho = "computer" | "phone";

type Maquina = Pick<HostPowerSnapshot, "idleSeconds" | "locked" | "stale">;

interface Ligado {
  readonly aparelho: Aparelho;
  readonly ate: number;
  readonly aberto: boolean;
  readonly avisa: boolean;
  /** The desktop app on the computer that runs this server: its idle time and lock are this one's. */
  readonly daMaquina: boolean;
  readonly tocadoEm: number;
}

// Past this with no touch, nobody is counted there, and the notice calls everywhere.
const USO_RECENTE_MS = 3 * 60_000;

const ligados = new Map<string, Ligado>();
// A phone keeps its last touch after the app closes: a push still reaches it.
let telemovelTocadoEm = 0;
// A touch on a client that cannot show a notice: nowhere older than it is chosen alone.
let semAvisoTocadoEm = 0;
let lerMaquina: Effect.Effect<Maquina | undefined> = Effect.undefined;

/** This computer's lock and idle time, read at the moment a notice decides where to go. */
export function definirLeituraDaMaquina(leitura: Effect.Effect<Maquina | undefined>): void {
  lerMaquina = leitura;
}

export const estadoDaMaquina = Effect.suspend(() => lerMaquina);

/** One report from a connected client; `ligacao` is its connection, forgotten when it drops. */
export function registarUso(
  ligacao: string,
  relato: Pick<
    ClientActivityReportInput,
    "clientKind" | "visible" | "recentlyInteracted" | "idleMs" | "ttlMs" | "canNotify"
  >,
  agoraMs: number,
  daMaquina = false,
): void {
  if (relato.clientKind === "unknown") return;
  const aparelho: Aparelho = relato.clientKind === "mobile" ? "phone" : "computer";
  const toque = relato.recentlyInteracted ? agoraMs - (relato.idleMs ?? 0) : 0;
  // A client that does not say it can notify, as one from before this did not, cannot be relied on.
  const avisa = relato.canNotify === true;
  ligados.set(ligacao, {
    aparelho,
    ate: agoraMs + (relato.ttlMs ?? 45_000),
    aberto: relato.visible,
    avisa,
    daMaquina,
    tocadoEm: Math.max(ligados.get(ligacao)?.tocadoEm ?? 0, toque),
  });
  if (!avisa) semAvisoTocadoEm = Math.max(semAvisoTocadoEm, toque);
  else if (aparelho === "phone") telemovelTocadoEm = Math.max(telemovelTocadoEm, toque);
}

export function esquecerLigacao(ligacao: string): void {
  ligados.delete(ligacao);
}

/**
 * Where the person is. A computer counts only when one connection was both touched lately and can
 * show the notice; anything touched after it on a client that cannot leaves it unknown.
 */
export function presenca(agoraMs: number, maquina?: Maquina) {
  for (const [ligacao, { ate }] of ligados) if (ate <= agoraMs) ligados.delete(ligacao);
  const conhecida = maquina === undefined || maquina.stale ? undefined : maquina;
  const bloqueada = conhecida?.locked === "true";
  // The computer that runs this server is also in use while the person works in another app.
  const naMaquina =
    conhecida === undefined || bloqueada || conhecida.idleSeconds === null
      ? 0
      : agoraMs - conhecida.idleSeconds * 1000;
  let computador = 0;
  let semAviso = semAvisoTocadoEm;
  for (const ligado of ligados.values()) {
    if (ligado.aparelho !== "computer" || (ligado.daMaquina && bloqueada)) continue;
    const tocado = Math.max(ligado.tocadoEm, ligado.daMaquina ? naMaquina : 0);
    if (ligado.avisa) computador = Math.max(computador, tocado);
    else semAviso = Math.max(semAviso, tocado);
  }
  const recente = (toque: number) => (agoraMs - toque <= USO_RECENTE_MS ? toque : 0);
  const computer = recente(computador);
  const phone = recente(telemovelTocadoEm);
  const nenhum = recente(semAviso);
  const ultimo: Aparelho | undefined =
    phone > computer && phone > nenhum ? "phone" : computer > nenhum ? "computer" : undefined;
  return {
    ultimo,
    telemovelAberto: [...ligados.values()].some(
      (ligado) => ligado.aparelho === "phone" && ligado.aberto && ligado.avisa,
    ),
  };
}

/** For tests. */
export function esquecerPresenca(): void {
  ligados.clear();
  telemovelTocadoEm = 0;
  semAvisoTocadoEm = 0;
  lerMaquina = Effect.undefined;
}
