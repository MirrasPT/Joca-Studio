// Joca Studio — quem pode chamar os RPC de `jocaCofreRpc.ts`. Os que mudam ou mostram o cofre pedem o
// âmbito das definições, que nenhum agente tem; mostrar, mudar de casa e trocar a frase pedem ainda a
// prova assinada depois da biometria (`joca.vaultChallenge`).
import { AuthOrchestrationReadScope, AuthSettingsWriteScope } from "./auth.ts";
import { methods } from "./jocaCofreRpc.ts";

export const clientScopes = {
  [methods.jocaVaultChallenge]: AuthSettingsWriteScope,
  [methods.jocaRecoveryStart]: AuthSettingsWriteScope,
  [methods.jocaRecoveryConfirm]: AuthSettingsWriteScope,
  [methods.jocaVaultMove]: AuthSettingsWriteScope,
  [methods.jocaVaultMoveExpect]: AuthSettingsWriteScope,
  [methods.jocaVaultMoveCancel]: AuthSettingsWriteScope,
  [methods.jocaVaultChangeMark]: AuthSettingsWriteScope,
  [methods.jocaVaultItemSave]: AuthSettingsWriteScope,
  [methods.jocaVaultItemRemove]: AuthSettingsWriteScope,
  [methods.jocaVaultItemReveal]: AuthSettingsWriteScope,
  [methods.jocaVaultImportPlan]: AuthSettingsWriteScope,
  [methods.jocaVaultImportApply]: AuthSettingsWriteScope,
  [methods.jocaVaultAsideList]: AuthSettingsWriteScope,
  [methods.jocaVaultVersions]: AuthSettingsWriteScope,
  [methods.jocaVaultVersionReveal]: AuthSettingsWriteScope,
  [methods.jocaVaultVersionRestore]: AuthSettingsWriteScope,
  [methods.jocaBackupConfigure]: AuthSettingsWriteScope,
  [methods.jocaBackupRun]: AuthSettingsWriteScope,
  [methods.jocaBackupList]: AuthSettingsWriteScope,
  [methods.jocaBackupPreview]: AuthSettingsWriteScope,
  [methods.jocaBackupOpen]: AuthSettingsWriteScope,
  [methods.jocaBackupRestore]: AuthSettingsWriteScope,
  [methods.jocaBackupRestoreCancel]: AuthSettingsWriteScope,
  [methods.jocaBackupRestoreDrop]: AuthSettingsWriteScope,
} as const;

export const serverScopes = {
  [methods.jocaVaultItemsList]: AuthOrchestrationReadScope,
  [methods.jocaBackupStatus]: AuthOrchestrationReadScope,
} as const;

export const aggregates = {
  [methods.jocaVaultChallenge]: "joca",
  [methods.jocaRecoveryStart]: "joca",
  [methods.jocaRecoveryConfirm]: "joca",
  [methods.jocaVaultMove]: "joca",
  [methods.jocaVaultMoveExpect]: "joca",
  [methods.jocaVaultMoveCancel]: "joca",
  [methods.jocaVaultChangeMark]: "joca",
  [methods.jocaVaultItemsList]: "joca",
  [methods.jocaVaultItemSave]: "joca",
  [methods.jocaVaultItemRemove]: "joca",
  [methods.jocaVaultItemReveal]: "joca",
  [methods.jocaVaultImportPlan]: "joca",
  [methods.jocaVaultImportApply]: "joca",
  [methods.jocaVaultAsideList]: "joca",
  [methods.jocaVaultVersions]: "joca",
  [methods.jocaVaultVersionReveal]: "joca",
  [methods.jocaVaultVersionRestore]: "joca",
  [methods.jocaBackupStatus]: "joca",
  [methods.jocaBackupConfigure]: "joca",
  [methods.jocaBackupRun]: "joca",
  [methods.jocaBackupList]: "joca",
  [methods.jocaBackupPreview]: "joca",
  [methods.jocaBackupOpen]: "joca",
  [methods.jocaBackupRestore]: "joca",
  [methods.jocaBackupRestoreCancel]: "joca",
  [methods.jocaBackupRestoreDrop]: "joca",
} as const;
