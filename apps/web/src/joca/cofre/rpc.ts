// Joca Studio — recuperação, cópias, mudança e tipos novos do cofre, no servidor deste computador. O que
// mexe em segredos leva a prova assinada depois da biometria (`comProva`).
import { moveVault, withOwnerProof } from "@t3tools/client-runtime/state/joca-cofre";
import {
  createJocaVaultCommands,
  JOCA_BACKUP_TIMEOUT_MS,
} from "@t3tools/client-runtime/state/joca-cofre-comandos";
import type {
  EnvironmentId,
  JocaBackupConfigureInput,
  JocaBackupOpenInput,
  JocaBackupPlace,
  JocaBackupRestoreInput,
  JocaRecoveryConfirmInput,
  JocaVaultChangeMarkInput,
  JocaVaultImportApplyInput,
  JocaVaultImportSource,
  JocaVaultItemSaveInput,
  JocaVaultMoveCancelInput,
  JocaVaultProof,
  JocaVaultProofAction,
  JocaVaultStatus,
  JocaVaultVersionInput,
} from "@t3tools/contracts";
import { getMessages } from "gt-react";

import { connectionAtomRuntime } from "../../connection/runtime";
import { correrAqui, correrEm, type Resultado } from "../assistente/avisos/rpc";
import { aprovarNoComputador } from "../assistente/cofre/aprovar";

const comandos = createJocaVaultCommands(connectionAtomRuntime);

export const comProva = <A>(
  action: JocaVaultProofAction,
  target: string,
  run: (proof: JocaVaultProof) => Promise<Resultado<A>>,
) =>
  withOwnerProof({
    action,
    target,
    challenge: (input) => correrAqui(comandos.challenge, input),
    sign: (challenge) => aprovarNoComputador(challenge),
    run,
  });

export const criarFrase = (language: "pt" | "en") =>
  comProva("recovery", "", (proof) => correrAqui(comandos.recoveryStart, { language, proof }));
export const confirmarFrase = (input: JocaRecoveryConfirmInput) =>
  correrAqui(comandos.recoveryConfirm, input, JOCA_BACKUP_TIMEOUT_MS);

export const mudarCofre = async (
  from: JocaVaultStatus,
  vaultId: string,
  destinationId: EnvironmentId,
) =>
  moveVault({
    from,
    vaultId,
    random: crypto.getRandomValues(new Uint8Array(32)),
    say: await getMessages(),
    expect: (order) => correrEm(destinationId, comandos.moveExpect, order),
    move: (moveId) =>
      comProva("move", destinationId, (proof) =>
        correrAqui(
          comandos.move,
          { destinationId, expectedVaultId: vaultId, moveId, proof },
          JOCA_BACKUP_TIMEOUT_MS,
        ),
      ),
  });
export const cancelarMudanca = (input: JocaVaultMoveCancelInput) =>
  correrAqui(comandos.moveCancel, input, JOCA_BACKUP_TIMEOUT_MS);

export const marcarTroca = (environmentId: EnvironmentId, input: JocaVaultChangeMarkInput) =>
  correrEm(environmentId, comandos.changeMark, input);
export const podeMarcarTrocasAtom = comandos.changeMark.permissionAtom;

export const lerItens = () => correrAqui(comandos.itemsList, {});
export const guardarItem = (input: JocaVaultItemSaveInput) => correrAqui(comandos.itemSave, input);
export const apagarItem = (id: string) => correrAqui(comandos.itemRemove, { id });
export const mostrarItem = (id: string) =>
  comProva("reveal", id, (proof) => correrAqui(comandos.itemReveal, { id, proof }));

export const planearImportacao = (source: JocaVaultImportSource) =>
  correrAqui(comandos.importPlan, { source }, JOCA_BACKUP_TIMEOUT_MS);
export const importar = (input: JocaVaultImportApplyInput) =>
  correrAqui(comandos.importApply, input, JOCA_BACKUP_TIMEOUT_MS);
export const lerPostosDeLado = () => correrAqui(comandos.asideList, {});
export const lerVersoes = () => correrAqui(comandos.versions, {});
export const mostrarVersao = ({ id, version }: JocaVaultVersionInput) =>
  comProva("reveal", id, (proof) => correrAqui(comandos.versionReveal, { id, version, proof }));
export const reporVersao = (input: JocaVaultVersionInput) =>
  correrAqui(comandos.versionRestore, input);

export const lerCopias = () => correrAqui(comandos.backupStatus, {});
export const configurarCopias = (input: JocaBackupConfigureInput) =>
  correrAqui(comandos.backupConfigure, input, JOCA_BACKUP_TIMEOUT_MS);
export const fazerCopia = (requestId: string) =>
  correrAqui(comandos.backupRun, { requestId }, JOCA_BACKUP_TIMEOUT_MS);
export const medirCopia = () => correrAqui(comandos.backupPreview, {}, JOCA_BACKUP_TIMEOUT_MS);
export const listarCopias = (lugar: JocaBackupPlace) =>
  correrAqui(comandos.backupList, lugar, JOCA_BACKUP_TIMEOUT_MS);
export const abrirCopia = (input: JocaBackupOpenInput) =>
  correrAqui(comandos.backupOpen, input, JOCA_BACKUP_TIMEOUT_MS);
export const reporCopia = (input: JocaBackupRestoreInput) =>
  correrAqui(comandos.backupRestore, input, JOCA_BACKUP_TIMEOUT_MS);
export const desistirDaReposicao = (environmentId: EnvironmentId) =>
  correrEm(environmentId, comandos.backupRestoreDrop, {});
export const podeDesistirDaReposicao = comandos.backupRestoreDrop.permissionAtom;
export const largarCopia = (requestId: string) =>
  correrAqui(comandos.backupRestoreCancel, { requestId });
