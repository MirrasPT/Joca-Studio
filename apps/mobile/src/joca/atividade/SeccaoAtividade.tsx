// Joca Studio (REG): a atividade do JOCA no ecrã dos avisos — o que está a fazer (com «Parar»), o que
// vai fazer (com «Parar rotina») e o que fez, por dia. Subscreve só com o ecrã à vista.
// JOCA-CHEFE: e os trabalhadores que o JOCA lançou, com o estado da última varredura (≤ 2 min).
import { useIsFocused } from "@react-navigation/native";
import type { EnvironmentId, JocaActivityStopInput, JocaLogEntry } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { formatarQuando } from "../avisos/logica";
import {
  agruparPorDia,
  formatarDia,
  formatarHora,
  juntarEntradas,
  podeParar,
  rotuloDaAcao,
  rotuloDaOrigem,
  rotuloDoResultado,
  rotuloDoTrabalhador,
} from "./logica";
import { lerHistorico, pararAtividade, useAtividadeDoJoca, usePodeOperar } from "./rpc";

const FUSO_LOCAL = Intl.DateTimeFormat().resolvedOptions().timeZone;
const PAGINA = 50;

export function SeccaoAtividade(props: { readonly ambiente: EnvironmentId }) {
  const gt = useGT();
  const messages = useMessages();
  const focado = useIsFocused();
  const atividade = useAtividadeDoJoca(props.ambiente, focado);
  const podeOperar = usePodeOperar(props.ambiente);
  const [aParar, setAParar] = useState<ReadonlySet<string>>(new Set());
  const [anteriores, setAnteriores] = useState<ReadonlyArray<JocaLogEntry>>([]);
  const [haMais, setHaMais] = useState(true);
  const [aLer, setALer] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const snapshot = atividade.data;

  const parar = async (chave: string, input: JocaActivityStopInput) => {
    setAParar((atual) => new Set(atual).add(chave));
    const resultado = await pararAtividade(props.ambiente, input);
    if (resultado._tag === "Failure") {
      setErro(`${gt`Couldn't stop it`}: ${resultado.error}`);
      setAParar((atual) => {
        const novo = new Set(atual);
        novo.delete(chave);
        return novo;
      });
    }
  };

  const feito = snapshot === null ? [] : juntarEntradas(snapshot.done, anteriores);
  const mostrarMais = async () => {
    const maisAntiga = feito[feito.length - 1];
    if (maisAntiga === undefined) return;
    setALer(true);
    const resultado = await lerHistorico(props.ambiente, { before: maisAntiga.at, limit: PAGINA });
    setALer(false);
    if (resultado._tag === "Failure") {
      setErro(resultado.error);
      return;
    }
    setAnteriores((atual) => [...atual, ...resultado.value.entries]);
    setHaMais(resultado.value.hasMore);
  };

  return (
    <View className="gap-3 pt-4">
      <Text className="text-base font-t3-medium text-foreground">{gt`Activity`}</Text>
      {erro === null ? null : (
        <Text className="text-sm text-danger-foreground" accessibilityRole="alert">
          {erro}
        </Text>
      )}
      {snapshot === null ? (
        <Text className="text-sm text-foreground-muted">{atividade.error ?? gt`Loading…`}</Text>
      ) : (
        <>
          <View className="gap-2">
            <Text className="text-sm font-t3-medium text-foreground">{gt`Doing now`}</Text>
            {snapshot.doing.length === 0 ? (
              <Text className="text-sm text-foreground-muted">{gt`Nothing yet.`}</Text>
            ) : (
              snapshot.doing.map((live) => (
                <View key={live.threadId} className="gap-1 rounded-xl border border-border p-3">
                  <Text className="text-sm text-foreground">{live.title}</Text>
                  <Text className="text-xs text-foreground-muted">
                    {live.state === "waitingOwner" ? gt`Waiting for you` : gt`Working`} ·{" "}
                    {rotuloDaOrigem(live.origin, messages)}
                  </Text>
                  {podeOperar ? (
                    <View className="flex-row justify-end">
                      <Button
                        label={gt`Stop`}
                        size="compact"
                        disabled={!podeParar(live, aParar)}
                        onPress={() =>
                          void parar(live.threadId, { type: "thread", threadId: live.threadId })
                        }
                      />
                    </View>
                  ) : null}
                </View>
              ))
            )}
          </View>

          <View className="gap-2">
            <Text className="text-sm font-t3-medium text-foreground">{gt`The assistant's workers`}</Text>
            {(snapshot.workers ?? []).length === 0 ? (
              <Text className="text-sm text-foreground-muted">{gt`Nothing yet.`}</Text>
            ) : (
              (snapshot.workers ?? []).map((worker) => (
                <View
                  key={`${worker.environmentId ?? "local"}:${worker.threadId}`}
                  className="gap-1 rounded-xl border border-border p-3"
                >
                  <Text className="text-sm text-foreground">{worker.title}</Text>
                  <Text className="text-xs text-foreground-muted">
                    {rotuloDoTrabalhador(worker.state, messages)}
                    {worker.machine === null ? "" : ` · ${worker.machine}`}
                  </Text>
                  <Text className="text-xs text-foreground-muted">{worker.task}</Text>
                </View>
              ))
            )}
          </View>

          <View className="gap-2">
            <Text className="text-sm font-t3-medium text-foreground">{gt`Up next`}</Text>
            {snapshot.next.length === 0 ? (
              <Text className="text-sm text-foreground-muted">{gt`Nothing yet.`}</Text>
            ) : (
              snapshot.next.map((upcoming) => (
                <View
                  key={upcoming.routineId}
                  className="gap-1 rounded-xl border border-border p-3"
                >
                  <Text className="text-sm text-foreground">{upcoming.name}</Text>
                  <Text className="text-xs text-foreground-muted">
                    {gt`Next run ${{ time: formatarQuando(upcoming.nextRunAt) }}`}
                  </Text>
                  {podeOperar ? (
                    <View className="flex-row justify-end">
                      <Button
                        label={gt`Stop routine`}
                        size="compact"
                        disabled={aParar.has(upcoming.routineId)}
                        onPress={() =>
                          void parar(upcoming.routineId, {
                            type: "routine",
                            routineId: upcoming.routineId,
                          })
                        }
                      />
                    </View>
                  ) : null}
                </View>
              ))
            )}
          </View>

          <View className="gap-2">
            <Text className="text-sm font-t3-medium text-foreground">{gt`Done`}</Text>
            {feito.length === 0 ? (
              <Text className="text-sm text-foreground-muted">{gt`Nothing yet.`}</Text>
            ) : (
              agruparPorDia(feito, FUSO_LOCAL).map((grupo) => (
                <View key={grupo.dia} className="gap-1">
                  <Text className="text-xs text-foreground-muted">{formatarDia(grupo.dia)}</Text>
                  {grupo.entries.map((entry) => {
                    const resultado = rotuloDoResultado(entry.result, messages, entry.kind);
                    return (
                      <View key={entry.id} className="gap-0.5 rounded-xl border border-border p-3">
                        <Text className="text-sm text-foreground">
                          {formatarHora(entry.at)} · {rotuloDaAcao(entry, messages)}
                        </Text>
                        <Text className="text-xs text-foreground-muted">
                          {rotuloDaOrigem(entry.origin, messages)}
                          {resultado === null ? "" : ` · ${resultado}`}
                          {entry.detail === undefined ? "" : ` · ${entry.detail}`}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              ))
            )}
            {feito.length > 0 && haMais ? (
              <Button
                label={gt`Show more`}
                size="compact"
                disabled={aLer}
                onPress={() => void mostrarMais()}
              />
            ) : null}
            <Text className="text-xs text-foreground-muted">
              {gt`Kept for ${{ days: snapshot.retentionDays }} days.`}
            </Text>
          </View>
        </>
      )}
    </View>
  );
}
