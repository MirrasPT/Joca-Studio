import { createJocaAssistantsAtoms } from "@t3tools/client-runtime/state/joca-assistentes";
import type { RoutineOwner } from "@t3tools/client-runtime/state/joca-rotinas";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type JocaRoutineMissed,
  type JocaRoutinesSnapshot,
  type ScheduledTask,
  WS_METHODS,
} from "@t3tools/contracts";
import { useEffect, useState } from "react";

import { connectionAtomRuntime } from "../../connection/runtime";
import { useEnvironmentQuery } from "../../state/query";
import { correr, lerRotinas } from "../avisos/rpc";

export const assistentesAoVivo = createJocaAssistantsAtoms(connectionAtomRuntime);

const decidirFalhadaCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:routine-missed-decide",
  tag: WS_METHODS.jocaRoutineMissedDecide,
});
const pararTudoCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:assistants-suspend",
  tag: WS_METHODS.jocaAssistantsSuspend,
});

const NENHUM: ReadonlyArray<RoutineOwner> = [];

/** A server from before assistants answers nothing: its tasks stay in one list. */
export function useAssistentes(environmentId: EnvironmentId | null) {
  const { data } = useEnvironmentQuery(
    environmentId === null ? null : assistentesAoVivo({ environmentId, input: {} }),
  );
  return {
    assistentes: data?.assistants?.filter((item) => item.state !== "deleting") ?? NENHUM,
    parado: data?.suspendedAt != null,
    reposto: data?.suspendedByRestore === true,
  };
}

/** The results and the missed runs, which come from another read than the tasks. */
export function useRotinas(
  environmentId: EnvironmentId,
  tasks: ReadonlyArray<ScheduledTask> | undefined,
) {
  const [snapshot, setSnapshot] = useState<JocaRoutinesSnapshot | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- that read goes stale when the server changes a task.
  useEffect(() => {
    if (tasks === undefined) return;
    let montado = true;
    void lerRotinas(environmentId).then((resultado) => {
      if (montado && resultado._tag === "Success") setSnapshot(resultado.value);
    });
    return () => {
      montado = false;
    };
  }, [environmentId, tasks]);
  const reler = () =>
    void lerRotinas(environmentId).then((resultado) => {
      if (resultado._tag === "Success") setSnapshot(resultado.value);
    });
  return { snapshot, reler };
}

export const decidirFalhada = (
  environmentId: EnvironmentId,
  falhada: JocaRoutineMissed,
  decision: "run" | "dismiss",
) =>
  correr(decidirFalhadaCommand, environmentId, {
    taskId: falhada.taskId,
    firstDueAt: falhada.firstDueAt,
    decision,
  });

export const retomarTudo = (environmentId: EnvironmentId) =>
  correr(pararTudoCommand, environmentId, { suspended: false });
