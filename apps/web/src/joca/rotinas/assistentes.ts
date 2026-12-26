import { useAtomValue } from "@effect/atom-react";
import type { RoutineOwner } from "@t3tools/client-runtime/state/joca-rotinas";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { type EnvironmentId, type JocaRoutineMissed, WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../../connection/runtime";
import { correrEm } from "../assistente/avisos/rpc";
import { leituraDaMaquinaAtom } from "../assistentes/dados";

const decidirFalhadaCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:routine-missed-decide",
  tag: WS_METHODS.jocaRoutineMissedDecide,
});
const pararTudoCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:assistants-suspend",
  tag: WS_METHODS.jocaAssistantsSuspend,
});

const NENHUM: ReadonlyArray<RoutineOwner> = [];
const SEM_MAQUINA = Atom.make(null);

/** A server from before assistants answers nothing: its tasks stay in one list. */
export function useAssistentes(environmentId: EnvironmentId | null) {
  const retrato = useAtomValue(
    environmentId === null ? SEM_MAQUINA : leituraDaMaquinaAtom(environmentId),
  )?.snapshot;
  return {
    assistentes: retrato?.assistants.filter((item) => item.state !== "deleting") ?? NENHUM,
    parado: retrato?.suspendedAt != null,
    reposto: retrato?.suspendedByRestore === true,
  };
}

export const decidirFalhada = (
  environmentId: EnvironmentId,
  falhada: JocaRoutineMissed,
  decision: "run" | "dismiss",
) =>
  correrEm(environmentId, decidirFalhadaCommand, {
    taskId: falhada.taskId,
    firstDueAt: falhada.firstDueAt,
    decision,
  });

export const retomarTudo = (environmentId: EnvironmentId) =>
  correrEm(environmentId, pararTudoCommand, { suspended: false });
