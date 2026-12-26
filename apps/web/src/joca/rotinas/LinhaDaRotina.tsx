import { giveToAssistant, groupRoutines } from "@t3tools/client-runtime/state/joca-rotinas";
import type { EnvironmentId, JocaRoutineMissed, ScheduledTask } from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react";
import { Fragment, type ReactNode, useEffect, useState } from "react";

import { ScheduledRelativeLabel } from "../../components/settings/ScheduledRelativeLabel";
import { Button } from "../../components/ui/button";
import { MenuItem, MenuSeparator } from "../../components/ui/menu";
import { stackedThreadToast, toastManager } from "../../components/ui/toast";
import { serverEnvironment } from "../../state/server";
import { textDirection } from "../../textDirection";
import { avisarSeFalhou, correrEm } from "../assistente/avisos/rpc";
import { decidirFalhada, retomarTudo, useAssistentes } from "./assistentes";
import { recarregarRotinas, useRotinasDoAmbiente } from "./rotinasDoAmbiente";
import { textoDoEcra } from "~/joca/i18n/texto";

/** The results and the missed runs come from another read than the tasks. */
export function useRecarregarRotinas(
  environmentId: EnvironmentId,
  tasks: ReadonlyArray<ScheduledTask> | undefined,
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- that read goes stale when the server changes a task.
  useEffect(() => {
    if (tasks !== undefined) void recarregarRotinas(environmentId);
  }, [environmentId, tasks]);
}

/** The tasks of a machine, each under its assistant. */
export function TarefasPorAssistente(props: {
  readonly environmentId: EnvironmentId;
  readonly tasks: ReadonlyArray<ScheduledTask>;
  readonly children: (task: ScheduledTask) => ReactNode;
}) {
  const gt = useGT();
  const { environmentId, tasks } = props;
  const { assistentes, parado, reposto } = useAssistentes(environmentId);

  useRecarregarRotinas(environmentId, tasks);

  return (
    <>
      {parado ? <TudoParado environmentId={environmentId} reposto={reposto} /> : null}
      {groupRoutines(tasks, assistentes).map(({ assistant, tasks: grupo }) => (
        <Fragment key={assistant?.id ?? ""}>
          {assistentes.length === 0 ? null : (
            <h3
              className="px-3 pt-4 pb-1 text-xs font-medium text-muted-foreground sm:px-4"
              dir={assistant === null ? undefined : textDirection(assistant.name)}
            >
              {assistant?.name ?? gt`Without an assistant`}
            </h3>
          )}
          {grupo.map(props.children)}
        </Fragment>
      ))}
    </>
  );
}

export function TudoParado(props: {
  readonly environmentId: EnvironmentId;
  /** Stopped because this came from a backup: the old computer may still be running the same. */
  readonly reposto?: boolean;
}) {
  const gt = useGT();
  const [ocupado, setOcupado] = useState(false);
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 bg-muted/40 px-3 py-2.5 text-sm sm:px-4"
    >
      <span>
        {props.reposto === true
          ? gt`This came from a backup. Routines, alarms and waiting messages are stopped, because the old computer may be doing the same work. Resume once it is off.`
          : gt`Everything is stopped. Routines don't run until you resume.`}
      </span>
      <Button
        size="xs"
        disabled={ocupado}
        onClick={async () => {
          setOcupado(true);
          avisarSeFalhou(gt`Couldn't resume`, await retomarTudo(props.environmentId));
          setOcupado(false);
        }}
      >
        {gt`Resume`}
      </Button>
    </div>
  );
}

/** What the last run found, for a routine of an assistant. */
export function ResultadoDaRotina(props: {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask;
}) {
  const gt = useGT();
  const { snapshot } = useRotinasDoAmbiente(props.environmentId);
  if (props.task.assistantId === undefined) return null;
  const ultimo = snapshot?.routines.find((routine) => routine.id === props.task.id)?.lastOutcome;
  const quando = ultimo?.at ?? props.task.lastRunAt;
  const espera =
    props.task.waitingForAssistant === true ? <span>{gt`Waiting for the assistant`}</span> : null;
  if (quando === null) return espera ?? <span>{gt`Hasn't run yet`}</span>;
  return (
    <>
      {espera}
      <span className="wrap-anywhere">
        {gt`Last run`} <ScheduledRelativeLabel value={quando} />
        {ultimo == null ? null : <span dir="auto">: {ultimo.summary}</span>}
      </span>
    </>
  );
}

/** The same question the notice asks: whichever is answered first counts. */
export function PerguntaDaFalhada(props: {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask;
}) {
  const { snapshot } = useRotinasDoAmbiente(props.environmentId);
  const falhada = snapshot?.missed?.find((item) => item.taskId === props.task.id);
  return falhada === undefined ? null : (
    <Pergunta
      environmentId={props.environmentId}
      falhada={falhada}
      alarme={props.task.schedule.type === "once"}
    />
  );
}

function Pergunta(props: {
  readonly environmentId: EnvironmentId;
  readonly falhada: JocaRoutineMissed;
  readonly alarme: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { environmentId, falhada, alarme } = props;
  const [ocupado, setOcupado] = useState(false);
  const responder = async (decision: "run" | "dismiss") => {
    setOcupado(true);
    const resultado = await decidirFalhada(environmentId, falhada, decision);
    avisarSeFalhou(gt`Couldn't save the answer`, resultado);
    if (resultado._tag === "Success" && resultado.value.status === "waiting") {
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: gt`It runs next`,
          description: textoDoEcra(resultado.value.notRun),
        }),
      );
    }
    await recarregarRotinas(environmentId);
    setOcupado(false);
  };
  const time = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(falhada.lastDueAt));
  return (
    <div
      role="status"
      className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md bg-warning-surface px-3 py-2 text-sm text-warning-foreground"
    >
      <span className="min-w-0 grow basis-56">
        {falhada.stillOpen === "hourly-limit"
          ? gt`You said yes, but it reached its limit of runs per hour. Answer again later, or raise the limit.`
          : falhada.stillOpen === "failed"
            ? gt`You said yes, but it couldn't start. You can try again.`
            : alarme
              ? gt`It didn't ring on ${{ time }}. Run it now?`
              : falhada.missedCount === 1
                ? gt`It didn't run on ${{ time }}. Run it now?`
                : gt`It didn't run ${{ count: falhada.missedCount }} times, the last on ${{ time }}. Run it once now?`}
      </span>
      <span className="flex gap-2">
        <Button
          size="xs"
          variant="outline"
          disabled={ocupado}
          onClick={() => void responder("dismiss")}
        >
          {gt`Don't run it`}
        </Button>
        <Button size="xs" disabled={ocupado} onClick={() => void responder("run")}>
          {gt`Run it now`}
        </Button>
      </span>
    </div>
  );
}

/** In the menu of a task from before assistants. */
export function DarAUmAssistente(props: {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask;
}) {
  const gt = useGT();
  const { assistentes } = useAssistentes(props.environmentId);
  if (assistentes.some((item) => item.id === props.task.assistantId)) return null;
  if (assistentes.length === 0) return null;
  return (
    <>
      <MenuSeparator />
      {assistentes.map((assistant) => (
        <MenuItem
          key={assistant.id}
          onClick={async () => {
            avisarSeFalhou(
              gt`Could not update scheduled task`,
              await correrEm(
                props.environmentId,
                serverEnvironment.upsertScheduledTask,
                giveToAssistant(props.task, assistant),
              ),
            );
          }}
        >
          {gt`Give to ${{ name: assistant.name }}`}
        </MenuItem>
      ))}
    </>
  );
}
