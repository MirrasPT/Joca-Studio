// Joca Studio — REG: o que o JOCA está a fazer (com «Parar»), o que vai fazer (com «Parar rotina») e o
// que fez, por dia, ao vivo pelo `joca.activitySubscribe`; «Mostrar mais» lê o histórico do registo.
// As ações e os títulos vêm do servidor como foram registados.
// JOCA-CHEFE: os trabalhadores que o JOCA lançou, com o estado da última varredura (≤ 2 min).
import type { JocaActivityStopInput, JocaLogEntry, JocaWorkerState } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Spinner } from "../../../components/ui/spinner";
import { avisarSeFalhou } from "../avisos/rpc";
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
const VARIANTE_DO_TRABALHADOR = {
  working: "secondary",
  waiting: "warning",
  done: "success",
  failed: "error",
  stalled: "error",
  unknown: "outline",
} as const satisfies Record<JocaWorkerState, string>;

export function PainelAtividade() {
  const gt = useGT();
  const messages = useMessages();
  const atividade = useAtividadeDoJoca();
  const podeOperar = usePodeOperar();
  const [aParar, setAParar] = useState<ReadonlySet<string>>(new Set());
  const [anteriores, setAnteriores] = useState<ReadonlyArray<JocaLogEntry>>([]);
  const [haMais, setHaMais] = useState(true);
  const [aLer, setALer] = useState(false);
  const snapshot = atividade.data;

  const parar = async (chave: string, input: JocaActivityStopInput) => {
    setAParar((atual) => new Set(atual).add(chave));
    const resultado = await pararAtividade(input);
    if (!avisarSeFalhou(gt`Couldn't stop it`, resultado)) {
      setAParar((atual) => {
        const novo = new Set(atual);
        novo.delete(chave);
        return novo;
      });
    }
  };

  if (atividade.error !== null && snapshot === null) {
    return (
      <div className="flex flex-col items-start gap-2 text-sm" role="alert">
        <p className="whitespace-pre-wrap text-muted-foreground">{atividade.error}</p>
        <Button variant="outline" size="sm" onClick={atividade.refresh}>
          {gt`Try again`}
        </Button>
      </div>
    );
  }
  if (snapshot === null) {
    return (
      <div className="flex justify-center py-6">
        <Spinner size="md" />
      </div>
    );
  }

  const feito = juntarEntradas(snapshot.done, anteriores);
  const mostrarMais = async () => {
    const maisAntiga = feito.at(-1);
    if (maisAntiga === undefined) return;
    setALer(true);
    const resultado = await lerHistorico({ before: maisAntiga.at, limit: PAGINA });
    setALer(false);
    avisarSeFalhou(gt`Couldn't read the activity`, resultado);
    if (resultado._tag === "Failure") return;
    setAnteriores((atual) => [...atual, ...resultado.value.entries]);
    setHaMais(resultado.value.hasMore);
  };

  return (
    <div className="flex flex-col gap-6 text-sm">
      <section className="flex flex-col gap-2">
        <h3 className="font-medium">{gt`Doing now`}</h3>
        {snapshot.doing.length === 0 ? (
          <p className="text-muted-foreground">{gt`Nothing yet.`}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {snapshot.doing.map((live) => (
              <li
                data-joca-sem-traducao="atributos"
                key={live.threadId}
                className="flex items-start gap-2 rounded-md border border-border p-3"
                aria-label={live.title}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p data-joca-sem-traducao className="font-medium wrap-anywhere">
                    {live.title}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {rotuloDaOrigem(live.origin, messages)}
                    {live.since === null ? null : ` · ${formatarHora(live.since)}`}
                  </p>
                </div>
                <Badge variant={live.state === "waitingOwner" ? "warning" : "secondary"}>
                  {live.state === "waitingOwner" ? gt`Waiting for you` : gt`Working`}
                </Badge>
                {podeOperar ? (
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={!podeParar(live, aParar)}
                    onClick={() =>
                      void parar(live.threadId, { type: "thread", threadId: live.threadId })
                    }
                  >
                    {gt`Stop`}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="font-medium">{gt`Chats it started`}</h3>
        {(snapshot.workers ?? []).length === 0 ? (
          <p className="text-muted-foreground">{gt`Nothing yet.`}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {(snapshot.workers ?? []).map((worker) => (
              <li
                data-joca-sem-traducao="atributos"
                key={`${worker.environmentId ?? "local"}:${worker.threadId}`}
                className="flex items-start gap-2 rounded-md border border-border p-3"
                aria-label={worker.title}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="font-medium wrap-anywhere">
                    <span data-joca-sem-traducao>{worker.title}</span>
                    {worker.machine === null ? null : (
                      <span className="text-muted-foreground font-normal"> · {worker.machine}</span>
                    )}
                  </p>
                  <p data-joca-sem-traducao className="text-muted-foreground text-xs wrap-anywhere">
                    {worker.task}
                  </p>
                </div>
                <Badge variant={VARIANTE_DO_TRABALHADOR[worker.state]}>
                  {rotuloDoTrabalhador(worker.state, messages)}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="font-medium">{gt`Up next`}</h3>
        {snapshot.next.length === 0 ? (
          <p className="text-muted-foreground">{gt`Nothing yet.`}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {snapshot.next.map((upcoming) => (
              <li
                data-joca-sem-traducao="atributos"
                key={upcoming.routineId}
                className="flex items-center gap-2 rounded-md border border-border p-3"
                aria-label={upcoming.name}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p data-joca-sem-traducao className="font-medium wrap-anywhere">
                    {upcoming.name}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {gt`Next run ${{ time: formatarQuando(upcoming.nextRunAt) }}`}
                  </p>
                </div>
                {podeOperar ? (
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={aParar.has(upcoming.routineId)}
                    onClick={() =>
                      void parar(upcoming.routineId, {
                        type: "routine",
                        routineId: upcoming.routineId,
                      })
                    }
                  >
                    {gt`Stop routine`}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="font-medium">{gt`Done`}</h3>
        {feito.length === 0 ? (
          <p className="text-muted-foreground">{gt`Nothing yet.`}</p>
        ) : (
          agruparPorDia(feito, FUSO_LOCAL).map((grupo) => (
            <div key={grupo.dia} className="flex flex-col gap-1">
              <h4 className="text-muted-foreground text-xs">{formatarDia(grupo.dia)}</h4>
              <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
                {grupo.entries.map((entry) => {
                  const resultado = rotuloDoResultado(entry.result, messages, entry.kind);
                  return (
                    <li key={entry.id} className="flex flex-col gap-0.5 px-3 py-2">
                      <div className="flex items-start gap-2">
                        <span className="text-muted-foreground text-xs tabular-nums">
                          {formatarHora(entry.at)}
                        </span>
                        <p className="min-w-0 flex-1 wrap-anywhere">
                          {rotuloDaAcao(entry, messages)}
                        </p>
                        {resultado === null ? null : <Badge variant="outline">{resultado}</Badge>}
                      </div>
                      <p className="text-muted-foreground text-xs wrap-anywhere">
                        {rotuloDaOrigem(entry.origin, messages)}
                        {entry.detail === undefined ? null : ` · ${entry.detail}`}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
        {feito.length > 0 && haMais ? (
          <div className="flex justify-center">
            <Button variant="ghost" size="sm" disabled={aLer} onClick={() => void mostrarMais()}>
              {gt`Show more`}
            </Button>
          </div>
        ) : null}
        <p className="text-muted-foreground text-xs">
          {gt`Kept for ${{ days: snapshot.retentionDays }} days.`}
        </p>
      </section>
    </div>
  );
}
