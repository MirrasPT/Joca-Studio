// Joca Studio — U3: sugestões ao escrever na barra de endereço do browser interno (marcadores
// primeiro, depois o histórico). Só na app de computador; na web não muda nada no campo.
import { useGT } from "gt-react";
import { History, Star } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useState } from "react";

import { useBookmarks } from "../marcadores/ponte";
import {
  bookmarkMatches,
  type HistoricoEntrada,
  juntarSugestoes,
  moverSelecao,
  semEsquema,
  SUGESTOES_MAX,
} from "./logica";
import { historicoAvailable, searchHistorico } from "./ponte";

const DEBOUNCE_MS = 90;

interface AddressSuggestions {
  readonly inputProps: {
    readonly role?: "combobox";
    readonly "aria-autocomplete"?: "list";
    readonly "aria-expanded"?: boolean;
    readonly "aria-controls"?: string;
    readonly "aria-activedescendant"?: string;
  };
  /** Trata setas, Enter e Escape quando a lista está aberta; devolve `true` se tratou. */
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => boolean;
  readonly popup: ReactNode;
}

export function useAddressSuggestions(input: {
  readonly text: string;
  /** O campo tem foco e o texto já não é o endereço atual. */
  readonly typing: boolean;
  readonly onOpen: (url: string) => void;
}): AddressSuggestions {
  const gt = useGT();
  const available = historicoAvailable();
  const listId = useId();
  const bookmarks = useBookmarks();
  const query = available && input.typing ? input.text.trim() : "";
  const [history, setHistory] = useState<ReadonlyArray<HistoricoEntrada>>([]);
  const [selection, setSelection] = useState({ query: "", index: -1 });
  const [dismissed, setDismissed] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounced IPC query to the main process
  useEffect(() => {
    if (query.length === 0) return;
    let current = true;
    const timer = window.setTimeout(() => {
      searchHistorico(query, SUGESTOES_MAX * 2).then(
        (entries) => {
          if (current) setHistory(entries);
        },
        (error: unknown) => {
          // A barra continua a funcionar com texto livre; a falha fica na consola com nome.
          if (current) console.warn("[joca:historico] address suggestions failed", error);
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  const items = juntarSugestoes(
    bookmarks.status === "ready" ? bookmarkMatches(bookmarks.tree, query) : [],
    history,
    query,
  );
  const open = items.length > 0 && dismissed !== query;
  const index =
    open && selection.query === query ? Math.min(selection.index, items.length - 1) : -1;
  const optionId = (position: number) => `${listId}-${position}`;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): boolean => {
    if (items.length === 0) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) setDismissed(null);
      setSelection({
        query,
        index: open ? moverSelecao(index, event.key === "ArrowDown" ? 1 : -1, items.length) : -1,
      });
      return true;
    }
    if (!open) return false;
    const chosen = items[index];
    if (event.key === "Enter" && chosen) {
      event.preventDefault();
      input.onOpen(chosen.url);
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setDismissed(query);
      return true;
    }
    return false;
  };

  const popup = open ? (
    <div
      id={listId}
      role="listbox"
      aria-label={gt`Suggestions`}
      // Electron's drag hit-testing ignores z-index; rows over a drag region would swallow clicks.
      className="absolute inset-x-2 top-full z-50 mt-1 flex flex-col rounded-lg border bg-popover p-1 text-foreground shadow-lg/5 [-webkit-app-region:no-drag]"
    >
      {items.map((item, position) => (
        <div
          key={item.url}
          id={optionId(position)}
          role="option"
          aria-selected={position === index}
          // Keeps focus in the address field so the list doesn't close before the click lands.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => input.onOpen(item.url)}
          className="flex min-h-8 cursor-default select-none items-center gap-2 rounded-sm px-2 py-1 text-sm hover:bg-accent aria-selected:bg-accent aria-selected:text-accent-foreground sm:min-h-7"
        >
          {item.kind === "bookmark" ? (
            <Star className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          ) : (
            <History className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <span className="min-w-0 truncate" data-joca-sem-traducao>
            {item.title || semEsquema(item.url)}
          </span>
          {item.title ? (
            <span
              className="min-w-0 shrink-[2] truncate text-muted-foreground text-xs"
              data-joca-sem-traducao
            >
              {semEsquema(item.url)}
            </span>
          ) : null}
        </div>
      ))}
    </div>
  ) : null;

  return {
    inputProps: available
      ? {
          role: "combobox",
          "aria-autocomplete": "list",
          "aria-expanded": open,
          ...(open ? { "aria-controls": listId } : {}),
          ...(index >= 0 ? { "aria-activedescendant": optionId(index) } : {}),
        }
      : {},
    onKeyDown,
    popup,
  };
}
