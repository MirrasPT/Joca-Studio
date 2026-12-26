import type { AssistantId, EnvironmentId, JocaLogEntry } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import {
  agruparPorDia,
  formatarDia,
  formatarHora,
  rotuloDaAcao,
  rotuloDaOrigem,
  rotuloDoResultado,
} from "../assistente/atividade/logica";
import { readHistory } from "./rpc";

const LOCAL_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const PAGE = 50;

type State = {
  readonly entries: ReadonlyArray<JocaLogEntry> | null;
  readonly hasMore: boolean;
  readonly error: string | null;
};
const EMPTY: State = { entries: null, hasMore: false, error: null };

/** Reads one page and returns how it changes what is already on screen. */
const readPage = async (environmentId: EnvironmentId, assistantId: AssistantId, before: string) => {
  const result = await readHistory(environmentId, { assistantId, before, limit: PAGE });
  return (current: State): State =>
    result._tag === "Success"
      ? {
          entries: [...(current.entries ?? []), ...result.value.entries],
          hasMore: result.value.hasMore,
          error: null,
        }
      : { ...current, error: result.error };
};

/** What one assistant did, by day: read when opened, since the past does not change. */
export function JocaDoneAlone(props: {
  readonly environmentId: EnvironmentId;
  readonly assistantId: AssistantId;
}) {
  return <Days key={`${props.environmentId}:${props.assistantId}`} {...props} />;
}

function Days({
  environmentId,
  assistantId,
}: {
  readonly environmentId: EnvironmentId;
  readonly assistantId: AssistantId;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [state, setState] = useState<State>(EMPTY);
  const [reading, setReading] = useState(false);
  const { entries, hasMore, error } = state;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the assistant's log from its machine when the section opens
  useEffect(() => {
    let current = true;
    void readPage(environmentId, assistantId, new Date().toISOString()).then((add) => {
      if (current) setState(add);
    });
    return () => {
      current = false;
    };
  }, [environmentId, assistantId]);

  const more = async () => {
    setReading(true);
    setState(
      await readPage(environmentId, assistantId, entries?.at(-1)?.at ?? new Date().toISOString()),
    );
    setReading(false);
  };

  return (
    <div className="flex flex-col gap-3 text-sm">
      {entries === null && error === null ? <Skeleton className="h-10 w-full" /> : null}
      {entries?.length === 0 ? <p className="text-muted-foreground">{gt`Nothing yet.`}</p> : null}
      {agruparPorDia(entries ?? [], LOCAL_ZONE).map((day) => (
        <div key={day.dia} className="flex flex-col gap-1">
          <h4 className="text-muted-foreground text-xs">{formatarDia(day.dia)}</h4>
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {day.entries.map((entry) => {
              const result = rotuloDoResultado(entry.result, messages, entry.kind);
              return (
                <li key={entry.id} className="flex flex-col gap-0.5 px-3 py-2">
                  <div className="flex items-start gap-2">
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {formatarHora(entry.at)}
                    </span>
                    <p className="min-w-0 flex-1 wrap-anywhere">{rotuloDaAcao(entry, messages)}</p>
                    {result === null ? null : <Badge variant="outline">{result}</Badge>}
                  </div>
                  <p className="text-muted-foreground text-xs wrap-anywhere">
                    {rotuloDaOrigem(entry.origin, messages)}
                  </p>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {error === null ? null : (
        <p className="whitespace-pre-wrap text-muted-foreground" role="alert">
          {error}
        </p>
      )}
      {hasMore || error !== null ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-center"
          disabled={reading}
          onClick={() => void more()}
        >
          {error === null ? gt`Show more` : gt`Try again`}
        </Button>
      ) : null}
    </div>
  );
}
