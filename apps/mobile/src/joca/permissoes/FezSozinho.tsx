import type { AssistantId, EnvironmentId, JocaLogEntry } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import {
  agruparPorDia,
  formatarDia,
  formatarHora,
  rotuloDaAcao,
  rotuloDaOrigem,
  rotuloDoResultado,
} from "../atividade/logica";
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
    <View className="gap-3">
      {entries === null && error === null ? (
        <Text className="text-sm text-foreground-muted">{gt`Loading…`}</Text>
      ) : null}
      {entries?.length === 0 ? (
        <Text className="text-sm text-foreground-muted">{gt`Nothing yet.`}</Text>
      ) : null}
      {agruparPorDia(entries ?? [], LOCAL_ZONE).map((day) => (
        <View key={day.dia} className="gap-1">
          <Text className="text-xs text-foreground-muted">{formatarDia(day.dia)}</Text>
          {day.entries.map((entry) => {
            const result = rotuloDoResultado(entry.result, messages, entry.kind);
            return (
              <View key={entry.id} className="gap-0.5 rounded-xl border border-border p-3">
                <Text className="text-sm text-foreground">
                  {formatarHora(entry.at)} · {rotuloDaAcao(entry, messages)}
                </Text>
                <Text className="text-xs text-foreground-muted">
                  {rotuloDaOrigem(entry.origin, messages)}
                  {result === null ? "" : ` · ${result}`}
                </Text>
              </View>
            );
          })}
        </View>
      ))}
      {error === null ? null : (
        <Text className="text-sm text-danger-foreground" accessibilityRole="alert">
          {error}
        </Text>
      )}
      {hasMore || error !== null ? (
        <Button
          label={error === null ? gt`Show more` : gt`Try again`}
          disabled={reading}
          onPress={() => void more()}
        />
      ) : null}
    </View>
  );
}
