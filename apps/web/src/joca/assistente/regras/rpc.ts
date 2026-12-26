// Joca Studio — REG: limites de gasto e gasto das rotinas do JOCA no servidor local.
// Só o dono as muda (`AuthSettingsWriteScope`); a interface só esconde, o servidor recusa.
import { useAtomValue } from "@effect/atom-react";
import { type JocaSpendLimitsSetInput, WS_METHODS } from "@t3tools/contracts";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { ambienteDoJocaAtom } from "../casa";
import { correr } from "../avisos/rpc";

const limitesLerCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:spend-limits-read",
  tag: WS_METHODS.jocaSpendLimitsRead,
});
const limitesDefinirCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:spend-limits-set",
  tag: WS_METHODS.jocaSpendLimitsSet,
});
const gastoRotinasCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:routine-spend-read",
  tag: WS_METHODS.jocaRoutineSpendRead,
});

export const lerLimites = () => correr(limitesLerCommand, {});
export const definirLimites = (input: JocaSpendLimitsSetInput) =>
  correr(limitesDefinirCommand, input);
export const lerGastoDasRotinas = () => correr(gastoRotinasCommand, {});

export function usePodeDefinirLimites(): boolean {
  return useAtomValue(limitesDefinirCommand.permissionAtom(useAtomValue(ambienteDoJocaAtom)));
}
