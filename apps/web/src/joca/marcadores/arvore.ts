// Joca Studio — U3: forma da árvore de marcadores vista da web (cópia do tipo do processo principal,
// `apps/desktop/src/joca/marcadores/arvore.ts`; a web e o desktop não partilham código nosso) e as
// leituras puras que a barra precisa.
import { msg } from "gt-react";

export interface MarcadorLink {
  readonly type: "url";
  readonly id: string;
  readonly title: string;
  readonly url: string;
}

export interface MarcadorPasta {
  readonly type: "folder";
  readonly id: string;
  readonly title: string;
  readonly children: ReadonlyArray<Marcador>;
}

export type Marcador = MarcadorLink | MarcadorPasta;

export interface Marcadores {
  readonly version: 1;
  readonly bar: ReadonlyArray<Marcador>;
  readonly other: ReadonlyArray<Marcador>;
}

export const BAR_ID = "bar";
export const OTHER_ID = "other";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** O que vem da ponte valida-se à entrada: um formato inesperado conta como erro, não como vazio. */
export function readMarcadores(value: unknown): Marcadores | null {
  if (!isRecord(value) || value.version !== 1) return null;
  return Array.isArray(value.bar) && Array.isArray(value.other)
    ? (value as unknown as Marcadores)
    : null;
}

/** O primeiro marcador com este endereço, em qualquer pasta. */
export function findByUrl(tree: Marcadores, url: string): MarcadorLink | undefined {
  if (url.length === 0) return undefined;
  const walk = (nodes: ReadonlyArray<Marcador>): MarcadorLink | undefined => {
    for (const node of nodes) {
      const found =
        node.type === "url" ? (node.url === url ? node : undefined) : walk(node.children);
      if (found) return found;
    }
    return undefined;
  };
  return walk(tree.bar) ?? walk(tree.other);
}

/** Pasta onde o nó está (`bar`, `other` ou o id de uma pasta). */
export function parentIdOf(tree: Marcadores, id: string): string | undefined {
  const walk = (parentId: string, nodes: ReadonlyArray<Marcador>): string | undefined => {
    for (const node of nodes) {
      if (node.id === id) return parentId;
      if (node.type === "folder") {
        const found = walk(node.id, node.children);
        if (found) return found;
      }
    }
    return undefined;
  };
  return walk(BAR_ID, tree.bar) ?? walk(OTHER_ID, tree.other);
}

export interface PastaDestino {
  readonly id: string;
  readonly title: string;
  readonly depth: number;
}

/** Todas as pastas por ordem de leitura, para escolher o destino; `exclude` tira uma pasta e o que tem dentro. */
export function listFolders(tree: Marcadores, exclude?: string): ReadonlyArray<PastaDestino> {
  const out: PastaDestino[] = [];
  const walk = (nodes: ReadonlyArray<Marcador>, depth: number) => {
    for (const node of nodes) {
      if (node.type !== "folder" || node.id === exclude) continue;
      out.push({ id: node.id, title: node.title, depth });
      walk(node.children, depth + 1);
    }
  };
  out.push({ id: BAR_ID, title: msg("Bookmarks bar"), depth: 0 });
  walk(tree.bar, 1);
  out.push({ id: OTHER_ID, title: msg("Other bookmarks"), depth: 0 });
  walk(tree.other, 1);
  return out;
}

/** Só endereços web abrem no browser interno; `javascript:` e `chrome://` importados ficam guardados. */
export function canOpenInPreview(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/** Título por omissão de um marcador novo: o da página, ou o anfitrião quando a página não tem. */
export function defaultTitle(pageTitle: string, url: string): string {
  const title = pageTitle.trim();
  if (title.length > 0) return title;
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}
