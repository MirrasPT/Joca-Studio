// Joca Studio (COFRE-SRV): o cofre do JOCA no telemóvel, pelos RPC `joca.vaultStatus`, `joca.payment*` e
// `joca.approver*`. Aprovar leva sempre a prova assinada depois da impressão digital.
import {
  createJocaVaultCommands,
  JOCA_BACKUP_TIMEOUT_MS,
} from "@t3tools/client-runtime/state/joca-cofre-comandos";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type JocaApproverEnrollInput,
  type JocaApproverReadInput,
  type JocaBackupConfigureInput,
  type JocaBackupOpenInput,
  type JocaBackupPlace,
  type JocaBackupRestoreInput,
  type JocaPaymentDecideInput,
  type JocaPaymentReadInput,
  type JocaRecoveryConfirmInput,
  type JocaVaultChallengeInput,
  type JocaVaultChangeMarkInput,
  type JocaVaultHostSetInput,
  type JocaVaultImportApplyInput,
  type JocaVaultImportSource,
  type JocaVaultItemSaveInput,
  type JocaVaultMoveCancelInput,
  type JocaVaultMoveExpectInput,
  type JocaVaultMoveInput,
  type JocaVaultProof,
  type JocaVaultVersionInput,
  type JocaVaultVersionRevealInput,
  WS_METHODS,
} from "@t3tools/contracts";

import { connectionAtomRuntime } from "../../connection/runtime";
import { correr } from "../avisos/rpc";

const estadoCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:vault-status",
  tag: WS_METHODS.jocaVaultStatus,
});
const maquinaCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:vault-host-set",
  tag: WS_METHODS.jocaVaultHostSet,
});
const lerPagamentoCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:payment-read",
  tag: WS_METHODS.jocaPaymentRead,
});
const decidirPagamentoCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:payment-decide",
  tag: WS_METHODS.jocaPaymentDecide,
});
const inscreverCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:approver-enroll",
  tag: WS_METHODS.jocaApproverEnroll,
});
const lerInscricaoCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:approver-read",
  tag: WS_METHODS.jocaApproverRead,
});

export const lerEstadoDoCofre = (environmentId: EnvironmentId) =>
  correr(estadoCommand, environmentId, {});
export const definirMaquinaDoCofre = (environmentId: EnvironmentId, input: JocaVaultHostSetInput) =>
  correr(maquinaCommand, environmentId, input);
export const lerPagamento = (environmentId: EnvironmentId, input: JocaPaymentReadInput) =>
  correr(lerPagamentoCommand, environmentId, input);
export const decidirPagamento = (environmentId: EnvironmentId, input: JocaPaymentDecideInput) =>
  correr(decidirPagamentoCommand, environmentId, input);
export const inscreverAprovador = (environmentId: EnvironmentId, input: JocaApproverEnrollInput) =>
  correr(inscreverCommand, environmentId, input);
export const lerInscricao = (environmentId: EnvironmentId, input: JocaApproverReadInput) =>
  correr(lerInscricaoCommand, environmentId, input);

const comandos = createJocaVaultCommands(connectionAtomRuntime);

export const pedirProva = (environmentId: EnvironmentId, input: JocaVaultChallengeInput) =>
  correr(comandos.challenge, environmentId, input);
export const criarFrase = (
  environmentId: EnvironmentId,
  input: { readonly language: "pt" | "en"; readonly proof: JocaVaultProof },
) => correr(comandos.recoveryStart, environmentId, input);
export const confirmarFrase = (environmentId: EnvironmentId, input: JocaRecoveryConfirmInput) =>
  correr(comandos.recoveryConfirm, environmentId, input, JOCA_BACKUP_TIMEOUT_MS);
export const mudarCofre = (environmentId: EnvironmentId, input: JocaVaultMoveInput) =>
  correr(comandos.move, environmentId, input, JOCA_BACKUP_TIMEOUT_MS);
export const esperarCofre = (environmentId: EnvironmentId, input: JocaVaultMoveExpectInput) =>
  correr(comandos.moveExpect, environmentId, input);
export const cancelarMudanca = (environmentId: EnvironmentId, input: JocaVaultMoveCancelInput) =>
  correr(comandos.moveCancel, environmentId, input, JOCA_BACKUP_TIMEOUT_MS);

export const marcarTroca = (environmentId: EnvironmentId, input: JocaVaultChangeMarkInput) =>
  correr(comandos.changeMark, environmentId, input);

export const lerItens = (environmentId: EnvironmentId) =>
  correr(comandos.itemsList, environmentId, {});
export const guardarItem = (environmentId: EnvironmentId, input: JocaVaultItemSaveInput) =>
  correr(comandos.itemSave, environmentId, input);
export const apagarItem = (environmentId: EnvironmentId, id: string) =>
  correr(comandos.itemRemove, environmentId, { id });
export const mostrarItem = (
  environmentId: EnvironmentId,
  input: { readonly id: string; readonly proof: JocaVaultProof },
) => correr(comandos.itemReveal, environmentId, input);

export const planearImportacao = (environmentId: EnvironmentId, source: JocaVaultImportSource) =>
  correr(comandos.importPlan, environmentId, { source }, JOCA_BACKUP_TIMEOUT_MS);
export const importar = (environmentId: EnvironmentId, input: JocaVaultImportApplyInput) =>
  correr(comandos.importApply, environmentId, input, JOCA_BACKUP_TIMEOUT_MS);
export const lerPostosDeLado = (environmentId: EnvironmentId) =>
  correr(comandos.asideList, environmentId, {});
export const lerVersoes = (environmentId: EnvironmentId) =>
  correr(comandos.versions, environmentId, {});
export const mostrarVersao = (environmentId: EnvironmentId, input: JocaVaultVersionRevealInput) =>
  correr(comandos.versionReveal, environmentId, input);
export const reporVersao = (environmentId: EnvironmentId, input: JocaVaultVersionInput) =>
  correr(comandos.versionRestore, environmentId, input);

export const lerCopias = (environmentId: EnvironmentId) =>
  correr(comandos.backupStatus, environmentId, {});
export const configurarCopias = (environmentId: EnvironmentId, input: JocaBackupConfigureInput) =>
  correr(comandos.backupConfigure, environmentId, input, JOCA_BACKUP_TIMEOUT_MS);
export const fazerCopia = (environmentId: EnvironmentId, requestId: string) =>
  correr(comandos.backupRun, environmentId, { requestId }, JOCA_BACKUP_TIMEOUT_MS);
export const listarCopias = (environmentId: EnvironmentId, lugar: JocaBackupPlace) =>
  correr(comandos.backupList, environmentId, lugar, JOCA_BACKUP_TIMEOUT_MS);
export const medirCopia = (environmentId: EnvironmentId) =>
  correr(comandos.backupPreview, environmentId, {}, JOCA_BACKUP_TIMEOUT_MS);
export const abrirCopia = (environmentId: EnvironmentId, input: JocaBackupOpenInput) =>
  correr(comandos.backupOpen, environmentId, input, JOCA_BACKUP_TIMEOUT_MS);
export const reporCopia = (environmentId: EnvironmentId, input: JocaBackupRestoreInput) =>
  correr(comandos.backupRestore, environmentId, input, JOCA_BACKUP_TIMEOUT_MS);
export const desistirDaReposicao = (environmentId: EnvironmentId) =>
  correr(comandos.backupRestoreDrop, environmentId, {});
export const podeDesistirDaReposicao = comandos.backupRestoreDrop.permissionAtom;
export const largarCopia = (environmentId: EnvironmentId, requestId: string) =>
  correr(comandos.backupRestoreCancel, environmentId, { requestId });
