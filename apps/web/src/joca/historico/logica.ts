// Joca Studio — U3: lógica pura das sugestões da barra de endereço e da lista do histórico.
import { canOpenInPreview, type Marcador, type Marcadores } from "../marcadores/arvore";

/** Uma linha do histórico, como a devolve o processo principal (`HistoricoStore.ts`). */
export interface HistoricoEntrada {
  readonly url: string;
  readonly title: string;
  /** Última visita, em ms Unix. */
  readonly lastVisitAt: number;
  readonly visitCount: number;
}

const isEntrada = (value: unknown): value is HistoricoEntrada => {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.url === "string" &&
    typeof row.title === "string" &&
    typeof row.lastVisitAt === "number" &&
    typeof row.visitCount === "number"
  );
};

/** O que vem da ponte valida-se à entrada: um formato inesperado é erro, não lista vazia. */
export function readEntradas(value: unknown): ReadonlyArray<HistoricoEntrada> | null {
  return Array.isArray(value) && value.every(isEntrada) ? value : null;
}

export interface Sugestao {
  readonly kind: "bookmark" | "history";
  readonly url: string;
  readonly title: string;
}

export const SUGESTOES_MAX = 8;
const MARCADORES_MAX = 4;

/** O endereço sem `https://` nem `www.`, como o Chrome o mostra nas sugestões. */
export const semEsquema = (url: string) => url.replace(/^[a-z]+:\/\/(www\.)?/iu, "");

const contem = (query: string, url: string, title: string) =>
  url.toLowerCase().includes(query) || title.toLowerCase().includes(query);

const comecaPor = (query: string, url: string, title: string) =>
  semEsquema(url).toLowerCase().startsWith(query) || title.toLowerCase().startsWith(query);

/** Marcadores que se podem abrir e contêm o texto; os que começam por ele vêm primeiro. */
export function bookmarkMatches(
  tree: Marcadores,
  text: string,
  limit = MARCADORES_MAX,
): ReadonlyArray<Sugestao> {
  const query = text.trim().toLowerCase();
  if (query.length === 0) return [];
  const prefix: Sugestao[] = [];
  const rest: Sugestao[] = [];
  const seen = new Set<string>();
  const walk = (nodes: ReadonlyArray<Marcador>) => {
    for (const node of nodes) {
      if (node.type === "folder") {
        walk(node.children);
        continue;
      }
      if (seen.has(node.url) || !canOpenInPreview(node.url)) continue;
      if (!contem(query, node.url, node.title)) continue;
      seen.add(node.url);
      const sugestao: Sugestao = { kind: "bookmark", url: node.url, title: node.title };
      (comecaPor(query, node.url, node.title) ? prefix : rest).push(sugestao);
    }
  };
  walk(tree.bar);
  walk(tree.other);
  return [...prefix, ...rest].slice(0, limit);
}

/**
 * Marcadores primeiro, depois o histórico sem os endereços repetidos. O histórico pode vir de uma
 * pesquisa anterior (a resposta chega depois do debounce): filtra-se pelo texto atual, para a lista
 * nunca mostrar o que já não corresponde.
 */
export function juntarSugestoes(
  bookmarks: ReadonlyArray<Sugestao>,
  history: ReadonlyArray<HistoricoEntrada>,
  text: string,
  limit = SUGESTOES_MAX,
): ReadonlyArray<Sugestao> {
  const query = text.trim().toLowerCase();
  if (query.length === 0) return [];
  const out = bookmarks.slice(0, limit);
  const seen = new Set(out.map((item) => item.url));
  for (const entry of history) {
    if (out.length >= limit) break;
    if (seen.has(entry.url) || !contem(query, entry.url, entry.title)) continue;
    seen.add(entry.url);
    out.push({ kind: "history", url: entry.url, title: entry.title });
  }
  return out;
}

/**
 * Setas na lista: -1 é «o que escrevi» (nenhuma linha). Para baixo do fim volta ao texto; para cima
 * do texto vai à última linha, como na barra do Chrome.
 */
export function moverSelecao(index: number, delta: 1 | -1, count: number): number {
  if (count === 0) return -1;
  const next = index + delta;
  if (next < -1) return count - 1;
  if (next >= count) return -1;
  return next;
}

export interface DiaHistorico {
  /** Meia-noite local do dia, em ms. */
  readonly dayStart: number;
  /** 0 = hoje, 1 = ontem… */
  readonly daysAgo: number;
  readonly entries: ReadonlyArray<HistoricoEntrada>;
}

const meiaNoite = (ms: number) => {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

/** Mais recente primeiro, um grupo por dia local (a mudança de hora não desacerta os dias). */
export function agruparPorDia(
  entries: ReadonlyArray<HistoricoEntrada>,
  now: number,
): ReadonlyArray<DiaHistorico> {
  const today = meiaNoite(now);
  const groups: Array<{ dayStart: number; daysAgo: number; entries: HistoricoEntrada[] }> = [];
  for (const entry of [...entries].sort((a, b) => b.lastVisitAt - a.lastVisitAt)) {
    const dayStart = meiaNoite(entry.lastVisitAt);
    const last = groups.at(-1);
    if (last?.dayStart === dayStart) {
      last.entries.push(entry);
    } else {
      groups.push({
        dayStart,
        daysAgo: Math.round((today - dayStart) / 86_400_000),
        entries: [entry],
      });
    }
  }
  return groups;
}
