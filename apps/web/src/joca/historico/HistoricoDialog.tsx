/* oxlint-disable t3code/no-untranslated-copy -- o texto deste ficheiro traduz-se pelo dicionário do JOCA (joca/i18n/pt-PT.json). */
// Joca Studio — U3: ver, pesquisar e limpar o histórico do browser interno (menu «More»).
// Só na app de computador: sem a ponte `jocaDesktop` não monta nada.
import { X } from "lucide-react";
import { useEffect, useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { useClientSettings } from "~/hooks/useSettings";
import { formatShortTimestamp, timestampLocale } from "~/timestampFormat";

import { canOpenInPreview } from "../marcadores/arvore";
import { agruparPorDia, type DiaHistorico, type HistoricoEntrada, semEsquema } from "./logica";
import {
  clearHistorico,
  HISTORICO_LIMITE_MAX,
  historicoAvailable,
  listRecentHistorico,
  removeHistoricoEntry,
  searchHistorico,
} from "./ponte";
import { textoDoEcra } from "~/joca/i18n/texto";

const DEBOUNCE_MS = 150;

type Estado =
  | { readonly status: "loading" }
  | {
      readonly status: "ready";
      readonly query: string;
      readonly entries: ReadonlyArray<HistoricoEntrada>;
    }
  | { readonly status: "error"; readonly message: string };

const errorMessage = (error: unknown) =>
  textoDoEcra(error instanceof Error && error.message.length > 0 ? error.message : "Unknown error");

export function HistoricoDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onOpenUrl?: ((url: string) => void) | undefined;
}) {
  if (!historicoAvailable()) return null;
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? (
        <HistoricoDialogPopup
          onClose={() => props.onOpenChange(false)}
          onOpenUrl={props.onOpenUrl}
        />
      ) : null}
    </Dialog>
  );
}

function HistoricoDialogPopup(props: {
  readonly onClose: () => void;
  readonly onOpenUrl: ((url: string) => void) | undefined;
}) {
  const [request, setRequest] = useState({ text: "", attempt: 0 });
  const [state, setState] = useState<Estado>({ status: "loading" });
  const [now] = useState(() => Date.now());
  const [confirming, setConfirming] = useState(false);
  const [clearing, setClearing] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounced IPC read from the main process
  useEffect(() => {
    let current = true;
    const query = request.text.trim();
    const timer = window.setTimeout(
      () => {
        (query.length > 0
          ? searchHistorico(query, HISTORICO_LIMITE_MAX)
          : listRecentHistorico(HISTORICO_LIMITE_MAX)
        ).then(
          (entries) => {
            if (current) setState({ status: "ready", query, entries });
          },
          (error: unknown) => {
            if (current) setState({ status: "error", message: errorMessage(error) });
          },
        );
      },
      query.length > 0 ? DEBOUNCE_MS : 0,
    );
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [request]);

  const remove = async (url: string) => {
    try {
      await removeHistoricoEntry(url);
      setState((previous) =>
        previous.status === "ready"
          ? { ...previous, entries: previous.entries.filter((entry) => entry.url !== url) }
          : previous,
      );
    } catch (error) {
      toastManager.add({
        type: "error",
        title: textoDoEcra("Couldn’t remove from history"),
        description: errorMessage(error),
      });
    }
  };

  const clearAll = async () => {
    setClearing(true);
    try {
      await clearHistorico();
      setState((previous) =>
        previous.status === "ready" ? { ...previous, entries: [] } : previous,
      );
      setConfirming(false);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: textoDoEcra("Couldn’t clear the history"),
        description: errorMessage(error),
      });
    }
    setClearing(false);
  };

  const open = (url: string) => {
    props.onOpenUrl?.(url);
    props.onClose();
  };

  return (
    <DialogPopup className="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>History</DialogTitle>
        <DialogDescription>
          Pages opened in the built-in browser in the last 90 days.
        </DialogDescription>
        <Input
          type="search"
          value={request.text}
          onChange={(event) => {
            const text = event.target.value;
            setRequest((previous) => ({ ...previous, text }));
          }}
          placeholder="Search history"
          aria-label="Search history"
          spellCheck={false}
          autoFocus
        />
      </DialogHeader>
      <DialogPanel>
        {state.status === "loading" ? (
          <div className="flex justify-center py-6">
            <Spinner size="md" />
          </div>
        ) : state.status === "error" ? (
          <div className="flex flex-col items-start gap-2 text-sm">
            <p>{`Couldn’t load history: ${state.message}`}</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setState({ status: "loading" });
                setRequest((previous) => ({ ...previous, attempt: previous.attempt + 1 }));
              }}
            >
              Retry
            </Button>
          </div>
        ) : state.entries.length === 0 ? (
          <p className="py-6 text-center text-muted-foreground text-sm">
            {state.query.length > 0 ? "No matching pages." : "No history yet."}
          </p>
        ) : (
          <>
            {agruparPorDia(state.entries, now).map((day) => (
              <HistoricoDia
                key={day.dayStart}
                day={day}
                onOpen={props.onOpenUrl ? open : undefined}
                onRemove={(url) => void remove(url)}
              />
            ))}
            {state.query.length === 0 && state.entries.length >= HISTORICO_LIMITE_MAX ? (
              <p className="text-muted-foreground text-xs">
                Showing the 500 most recent pages. Search to find older ones.
              </p>
            ) : null}
          </>
        )}
      </DialogPanel>
      <DialogFooter>
        <Button
          variant="destructive-outline"
          className="sm:me-auto"
          disabled={state.status !== "ready" || (state.entries.length === 0 && state.query === "")}
          onClick={() => setConfirming(true)}
        >
          Clear all history…
        </Button>
        <DialogClose render={<Button variant="outline" />}>Close</DialogClose>
      </DialogFooter>
      <AlertDialog open={confirming} onOpenChange={(next) => !clearing && setConfirming(next)}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear all history?</AlertDialogTitle>
            <AlertDialogDescription>
              Every page in the browser history will be removed. This can’t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" disabled={clearing} />}>
              Cancel
            </AlertDialogClose>
            <Button variant="destructive" disabled={clearing} onClick={() => void clearAll()}>
              Clear all
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </DialogPopup>
  );
}

function dayLabel(day: DiaHistorico): string {
  if (day.daysAgo === 0) return "Today";
  if (day.daysAgo === 1) return "Yesterday";
  const date = new Date(day.dayStart);
  return date.toLocaleDateString(timestampLocale(), {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  });
}

function HistoricoDia(props: {
  readonly day: DiaHistorico;
  readonly onOpen: ((url: string) => void) | undefined;
  readonly onRemove: (url: string) => void;
}) {
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return (
    <section className="flex flex-col gap-0.5">
      <h3 className="px-2 font-medium text-muted-foreground text-xs">{dayLabel(props.day)}</h3>
      <ul className="flex flex-col">
        {props.day.entries.map((entry) => {
          const label = (
            <>
              <span className="min-w-0 truncate" data-joca-sem-traducao>
                {entry.title || semEsquema(entry.url)}
              </span>
              {entry.title ? (
                <span
                  className="min-w-0 shrink-[2] truncate text-muted-foreground text-xs"
                  data-joca-sem-traducao
                >
                  {semEsquema(entry.url)}
                </span>
              ) : null}
            </>
          );
          return (
            <li
              key={entry.url}
              className="flex min-h-8 items-center gap-2 rounded-sm px-2 text-sm hover:bg-accent"
            >
              <time
                dateTime={new Date(entry.lastVisitAt).toISOString()}
                className="w-11 shrink-0 text-muted-foreground text-xs tabular-nums"
              >
                {formatShortTimestamp(new Date(entry.lastVisitAt).toISOString(), timestampFormat)}
              </time>
              {props.onOpen && canOpenInPreview(entry.url) ? (
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() => props.onOpen?.(entry.url)}
                >
                  {label}
                </button>
              ) : (
                <span className="flex min-w-0 flex-1 items-center gap-2">{label}</span>
              )}
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Remove from history"
                onClick={() => props.onRemove(entry.url)}
              >
                <X />
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
