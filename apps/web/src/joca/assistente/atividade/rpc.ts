// Joca Studio — REG: o painel de atividade do JOCA no servidor local (`joca.activity*`).
import { useAtomValue } from "@effect/atom-react";
import {
  type JocaActivityHistoryInput,
  type JocaActivityStopInput,
  WS_METHODS,
} from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { useMessages } from "gt-react";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { useEnvironmentQuery } from "../../../state/query";
import { ambienteDoJocaAtom } from "../casa";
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

export const lerHistorico = (input: JocaActivityHistoryInput) => correr(historicoCommand, input);
export const pararAtividade = (input: JocaActivityStopInput) => correr(pararCommand, input);

/** O que o JOCA fez, está a fazer e vai fazer, ao vivo enquanto o painel está aberto. */
export function useAtividadeDoJoca() {
  const environmentId = useAtomValue(ambienteDoJocaAtom);
  return useEnvironmentQuery(
    environmentId === null ? null : atividadeAoVivo({ environmentId, input: {} }),
    useMessages(),
  );
}

/** O servidor manda; isto só esconde «Parar» a quem não tem permissão para operar. */
export function usePodeOperar(): boolean {
  return useAtomValue(pararCommand.permissionAtom(useAtomValue(ambienteDoJocaAtom)));
}
