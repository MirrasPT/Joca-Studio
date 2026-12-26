// Joca Studio — U3: histórico do browser interno pela ponte `jocaDesktop` (só na app de computador;
// na web e no telemóvel `historicoAvailable()` é falso e nada aparece). O processo principal é
// `apps/desktop/src/joca/historico/historico.ts`; `limit` tem de ser inteiro (Schema.Int, 1..500).
import { type HistoricoEntrada, readEntradas } from "./logica";

interface JocaHistoricoBridge {
  readonly searchHistorico: (text: string, limit: number) => Promise<unknown>;
  readonly listRecentHistorico: (limit: number) => Promise<unknown>;
  readonly removeHistoricoEntry: (url: string) => Promise<unknown>;
  readonly clearHistorico: () => Promise<unknown>;
}

function bridge(): JocaHistoricoBridge | undefined {
  if (typeof window === "undefined") return undefined;
  const candidate = (window as unknown as { jocaDesktop?: Partial<JocaHistoricoBridge> })
    .jocaDesktop;
  return typeof candidate?.searchHistorico === "function" &&
    typeof candidate.listRecentHistorico === "function" &&
    typeof candidate.removeHistoricoEntry === "function" &&
    typeof candidate.clearHistorico === "function"
    ? (candidate as JocaHistoricoBridge)
    : undefined;
}

export const historicoAvailable = (): boolean => bridge() !== undefined;

/** O máximo que o processo principal devolve de uma vez (`LIMITE_MAX`). */
export const HISTORICO_LIMITE_MAX = 500;

function api(): JocaHistoricoBridge {
  const found = bridge();
  if (!found) throw new Error("History is only available in the desktop app.");
  return found;
}

const entradas = (value: unknown): ReadonlyArray<HistoricoEntrada> => {
  const read = readEntradas(value);
  if (!read) throw new Error("The history has an unexpected shape.");
  return read;
};

export async function searchHistorico(
  text: string,
  limit: number,
): Promise<ReadonlyArray<HistoricoEntrada>> {
  return entradas(await api().searchHistorico(text, limit));
}

export async function listRecentHistorico(limit: number): Promise<ReadonlyArray<HistoricoEntrada>> {
  return entradas(await api().listRecentHistorico(limit));
}

export async function removeHistoricoEntry(url: string): Promise<void> {
  await api().removeHistoricoEntry(url);
}

export async function clearHistorico(): Promise<void> {
  await api().clearHistorico();
}
