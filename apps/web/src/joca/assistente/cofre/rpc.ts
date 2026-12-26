// Joca Studio — COFRE-SRV: o cofre (`joca.vault*`, `joca.approver*`) no servidor deste computador e os pedidos
// (`joca.payment*`, `joca.approver*` ler/decidir) no JOCA da casa (MOVEL-JOCA). Só o dono muda máquina, cartões e
// aparelhos (`AuthSettingsWriteScope`); a interface só esconde, o servidor recusa. Aprovar exige a prova
// assinada depois da biometria.
import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type JocaApproverDecideInput,
  type JocaApproverReadInput,
  type JocaApproverRemoveInput,
  type JocaPaymentDecideInput,
  type JocaPaymentReadInput,
  type JocaVaultCardAddInput,
  type JocaVaultCardRemoveInput,
  type JocaVaultCardUpdateInput,
  type JocaVaultHostSetInput,
  WS_METHODS,
} from "@t3tools/contracts";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { localEnvironmentIdAtom } from "../../../state/primaryEnvironment";
import { correrAqui, correrEm, correrNaMaquina } from "../avisos/rpc";
import { ambienteDoJocaAtom } from "../casa";

const estadoCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:vault-status",
  tag: WS_METHODS.jocaVaultStatus,
});
const maquinaCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:vault-host-set",
  tag: WS_METHODS.jocaVaultHostSet,
});
const casaCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:home-set",
  tag: WS_METHODS.jocaHomeSet,
});
const cartoesCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:vault-cards-list",
  tag: WS_METHODS.jocaVaultCardsList,
});
const juntarCartaoCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:vault-card-add",
  tag: WS_METHODS.jocaVaultCardAdd,
});
const mudarCartaoCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:vault-card-update",
  tag: WS_METHODS.jocaVaultCardUpdate,
});
const tirarCartaoCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:vault-card-remove",
  tag: WS_METHODS.jocaVaultCardRemove,
});
const lerPagamentoCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:payment-read",
  tag: WS_METHODS.jocaPaymentRead,
});
const decidirPagamentoCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:payment-decide",
  tag: WS_METHODS.jocaPaymentDecide,
});
const lerInscricaoCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:approver-read",
  tag: WS_METHODS.jocaApproverRead,
});
const decidirInscricaoCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:approver-decide",
  tag: WS_METHODS.jocaApproverDecide,
});
const tirarAprovadorCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:approver-remove",
  tag: WS_METHODS.jocaApproverRemove,
});

export const lerEstadoDoCofre = () => correrAqui(estadoCommand, {});
/** On another environment this app is connected to, such as the one whose devices are on screen. */
export const lerEstadoDoCofreEm = (environmentId: EnvironmentId) =>
  correrEm(environmentId, estadoCommand, {});
export const definirMaquinaDoCofre = (input: JocaVaultHostSetInput) =>
  correrAqui(maquinaCommand, input);
export const definirCasaDoJoca = (input: JocaVaultHostSetInput) => correrAqui(casaCommand, input);
export const lerCartoes = () => correrAqui(cartoesCommand, {});
export const juntarCartao = (input: JocaVaultCardAddInput) =>
  correrAqui(juntarCartaoCommand, input);
export const mudarCartao = (input: JocaVaultCardUpdateInput) =>
  correrAqui(mudarCartaoCommand, input);
export const tirarCartao = (input: JocaVaultCardRemoveInput) =>
  correrAqui(tirarCartaoCommand, input);
/** `maquina`: the one whose notice asks; its requests live there. */
export const lerPagamento = (input: JocaPaymentReadInput, maquina: EnvironmentId | undefined) =>
  correrNaMaquina(maquina, lerPagamentoCommand, input);
export const decidirPagamento = (
  input: JocaPaymentDecideInput,
  maquina: EnvironmentId | undefined,
) => correrNaMaquina(maquina, decidirPagamentoCommand, input);
export const lerInscricao = (input: JocaApproverReadInput, maquina: EnvironmentId | undefined) =>
  correrNaMaquina(maquina, lerInscricaoCommand, input);
export const decidirInscricao = (
  input: JocaApproverDecideInput,
  maquina: EnvironmentId | undefined,
) => correrNaMaquina(maquina, decidirInscricaoCommand, input);
export const tirarAprovador = (input: JocaApproverRemoveInput) =>
  correrAqui(tirarAprovadorCommand, input);

/** Mudar a máquina do cofre, os cartões e os aparelhos: o mesmo âmbito (`AuthSettingsWriteScope`). */
export function usePodeMudarCofre(): boolean {
  return useAtomValue(maquinaCommand.permissionAtom(useAtomValue(localEnvironmentIdAtom)));
}

/** Aprovar ou recusar um pagamento ou um aparelho (`AuthOrchestrationOperateScope`), em quem o pede. */
export function usePodeDecidirNoCofre(maquina: EnvironmentId | undefined): boolean {
  const casa = useAtomValue(ambienteDoJocaAtom);
  return useAtomValue(decidirPagamentoCommand.permissionAtom(maquina ?? casa));
}
