// Joca Studio (REG): a atividade do JOCA no telemóvel (`joca.activity*`), pelo servidor que tem o JOCA.
import { useAtomValue } from "@effect/atom-react";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type JocaActivityHistoryInput,
  type JocaActivityStopInput,
  WS_METHODS,
} from "@t3tools/contracts";

import { connectionAtomRuntime } from "../../connection/runtime";
import { useEnvironmentQuery } from "../../state/query";
import { correr } from "../avisos/rpc";

export const atividadeAoVivo = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "environment-data:joca:activity:live",
  tag: WS_METHODS.jocaActivitySubscribe,
});

const historicoCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:activity-history",
  tag: WS_METHODS.jocaActivityHistory,
});
const pararCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:activity-stop",
  tag: WS_METHODS.jocaActivityStop,
});

export const lerHistorico = (environmentId: EnvironmentId, input: JocaActivityHistoryInput) =>
  correr(historicoCommand, environmentId, input);
export const pararAtividade = (environmentId: EnvironmentId, input: JocaActivityStopInput) =>
  correr(pararCommand, environmentId, input);

/** Só subscreve com o ecrã à vista: `ativo` falso larga a subscrição. */
export function useAtividadeDoJoca(environmentId: EnvironmentId | null, ativo: boolean) {
  return useEnvironmentQuery(
    environmentId === null || !ativo ? null : atividadeAoVivo({ environmentId, input: {} }),
  );
}

export function usePodeOperar(environmentId: EnvironmentId | null): boolean {
  return useAtomValue(pararCommand.permissionAtom(environmentId));
}
