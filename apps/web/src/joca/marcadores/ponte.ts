// Joca Studio — U3: marcadores pela ponte `jocaDesktop` (só na app de computador; na web e no
// telemóvel `bookmarksAvailable()` é falso e a barra não aparece). Um só estado para todas as
// vistas do browser: cada alteração devolve a árvore gravada e todas se atualizam.
import { errorI18nMessage, type Marked, translatableError } from "@t3tools/client-runtime/errors";
import { msg } from "gt-react";
import { useSyncExternalStore } from "react";

import { type Marcadores, readMarcadores } from "./arvore";

interface JocaBookmarksBridge {
  readonly listBookmarks: () => Promise<unknown>;
  readonly addBookmark: (input: {
    readonly parentId?: string;
    readonly index?: number;
    readonly title: string;
    readonly url?: string;
  }) => Promise<unknown>;
  readonly editBookmark: (input: {
    readonly id: string;
    readonly title?: string;
    readonly url?: string;
  }) => Promise<unknown>;
  readonly removeBookmark: (input: { readonly id: string }) => Promise<unknown>;
  readonly moveBookmark: (input: {
    readonly id: string;
    readonly parentId: string;
    readonly index?: number;
  }) => Promise<unknown>;
}

function bridge(): JocaBookmarksBridge | undefined {
  if (typeof window === "undefined") return undefined;
  const candidate = (window as unknown as { jocaDesktop?: Partial<JocaBookmarksBridge> })
    .jocaDesktop;
  return typeof candidate?.listBookmarks === "function" &&
    typeof candidate.addBookmark === "function" &&
    typeof candidate.editBookmark === "function" &&
    typeof candidate.removeBookmark === "function" &&
    typeof candidate.moveBookmark === "function"
    ? (candidate as JocaBookmarksBridge)
    : undefined;
}

export const bookmarksAvailable = (): boolean => bridge() !== undefined;

export type EstadoMarcadores =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly tree: Marcadores }
  | { readonly status: "error"; readonly message: Marked };

let state: EstadoMarcadores = { status: "loading" };
const listeners = new Set<() => void>();

const publish = (next: EstadoMarcadores) => {
  state = next;
  for (const listener of listeners) listener();
};

const errorMessage = (error: unknown): Marked =>
  errorI18nMessage(error)?.[0] ??
  (error instanceof Error && error.message.length > 0 ? error.message : msg("Unknown error"));

/** Lê de novo do processo principal (ex.: depois de uma importação feita noutro sítio). */
export async function reloadBookmarks(): Promise<void> {
  const api = bridge();
  if (!api) return;
  try {
    const tree = readMarcadores(await api.listBookmarks());
    publish(
      tree
        ? { status: "ready", tree }
        : { status: "error", message: msg("The bookmarks file has an unexpected shape.") },
    );
  } catch (error) {
    publish({ status: "error", message: errorMessage(error) });
  }
}

const subscribe = (listener: () => void) => {
  // A primeira vista a montar lê o ficheiro; as seguintes partilham o estado.
  if (listeners.size === 0) void reloadBookmarks();
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useBookmarks(): EstadoMarcadores {
  return useSyncExternalStore(subscribe, () => state);
}

/** Corre uma alteração; a árvore que o processo principal devolve passa a ser o estado. Falha → lança. */
export async function changeBookmarks(
  run: (api: JocaBookmarksBridge) => Promise<unknown>,
): Promise<Marcadores> {
  const api = bridge();
  if (!api) throw translatableError(msg("Bookmarks are only available in the desktop app."));
  const tree = readMarcadores(await run(api));
  if (!tree) throw translatableError(msg("The bookmarks file has an unexpected shape."));
  publish({ status: "ready", tree });
  return tree;
}
