/**
 * How much one decision may look at on the disk, and for how long. The server waits for it, so a
 * command that needs more than this is asked about instead of followed. The looks are counted, so
 * that the answer is nearly always the same on any computer; the clock is for a slow one. What was
 * found is kept until the decision is made, and no longer.
 */
import * as Schema from "effect/Schema";

const MAX_VISTAS = 4000;
/** For one decision, with the ones that are waiting for it. */
const MAX_MS = 1900;
/** For all of those asked for at the same moment that do not end in time. */
const MAX_CORTADAS_MS = 2 * MAX_MS;
/** What one may take of the time there is. */
const PARTE = 0.75;
/** Of that, what is kept to say what a request cut short is about. */
const PARA_DIZER = 0.2;

/**
 * The time a server has for decisions. It makes one at a time. One that ends in time takes nothing
 * from the others that came with it, as an agent asks for a few at once. One cut short does: the
 * first leaves enough for the rest, and many would stop the server for long. It gets the time back
 * between them.
 */
export interface Relogio {
  readonly agora: () => number;
  resta: number;
  parou: number;
}
export const novoRelogio = (agora: () => number): Relogio => ({
  agora,
  resta: MAX_CORTADAS_MS,
  parou: agora(),
});

class SemOrcamento extends Schema.TaggedError<SemOrcamento>()("SemOrcamento", {}) {}
const esgotou = Schema.is(SemOrcamento);

let decisao: {
  resta: number;
  mais: number;
  ate: number;
  readonly fim: number;
  readonly agora: () => number;
  readonly comRelogio: boolean;
  cortada: boolean;
  readonly lembrado: Map<string, unknown>;
} | null = null;
/** Nested too deep is too much to look at as well. */
const eDemais = (erro: unknown) => esgotou(erro) || erro instanceof RangeError;

/** One look at the disk, or as many as `quantas`. Never inside a `try` that takes any error. */
export const gastar = (quantas = 1): void => {
  if (decisao === null) return;
  if ((decisao.resta -= quantas) < 0 || decisao.agora() > decisao.ate) throw new SemOrcamento();
};

/**
 * How long a decision may wait for another program, in whole milliseconds as Node wants them: never
 * past its own end. With less than one there is no waiting, as Node takes none for all it needs. With
 * no clock, as in a test, the answer cannot depend on how busy the computer is: `semRelogio`.
 */
export const podeEsperar = (semRelogio = 30_000, ate = 1000): number => {
  if (decisao === null || !decisao.comRelogio) return semRelogio;
  const resta = Math.floor(Math.min(ate, decisao.ate - decisao.agora()));
  if (resta < 1) throw new SemOrcamento();
  return resta;
};

export const aDecidir = (): boolean => decisao !== null;

/** The same question twice in one decision has one answer. */
export const lembrar = <A>(chave: string, achar: () => A): A => {
  if (decisao === null) return achar();
  // What was already found takes time too, when it is asked for over and over.
  gastar(0);
  const { lembrado } = decisao;
  if (!lembrado.has(chave)) lembrado.set(chave, achar());
  return lembrado.get(chave) as A;
};

/** One of the parts of a decision; `aMais` has a little left to look with, once. */
export const seForDemais = <A>(decidir: () => A, aMais: () => A): A => {
  try {
    return decidir();
  } catch (erro) {
    if (decisao === null || decisao.resta === Infinity || !eDemais(erro)) throw erro;
    decisao.resta = decisao.mais;
    decisao.mais = 0;
    decisao.cortada = true;
    decisao.ate = decisao.fim;
    return aMais();
  }
};

/**
 * `aMais`: what to answer when there is too much to look at, or when `decidir` breaks: what could
 * not be judged is never a yes. `semLimite`: it may take all it needs.
 */
export const comOrcamento = <A>(
  decidir: () => A,
  aMais: () => A,
  semLimite: boolean,
  relogio?: Relogio,
): A => {
  const comecou = relogio?.agora() ?? 0;
  const paraTodas =
    relogio === undefined
      ? Infinity
      : Math.min(MAX_CORTADAS_MS, relogio.resta + Math.max(0, comecou - relogio.parou));
  const ha = Math.min(MAX_MS, paraTodas);
  const comTempo = relogio !== undefined && !semLimite;
  decisao = {
    resta: semLimite ? Infinity : MAX_VISTAS,
    mais: MAX_VISTAS / 4,
    ate: comTempo ? comecou + ha * PARTE * (1 - PARA_DIZER) : Infinity,
    fim: comTempo ? comecou + ha * PARTE : Infinity,
    agora: relogio?.agora ?? (() => 0),
    comRelogio: relogio !== undefined,
    cortada: false,
    lembrado: new Map(),
  };
  try {
    return decidir();
  } catch {
    decisao.cortada = true;
    return aMais();
  } finally {
    const { cortada } = decisao;
    decisao = null;
    if (relogio !== undefined) {
      relogio.parou = relogio.agora();
      const levou = cortada ? Math.max(0, relogio.parou - comecou) : 0;
      relogio.resta = Math.max(0, paraTodas - levou);
    }
  }
};
