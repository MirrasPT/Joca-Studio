// Joca Studio — os RPC do cofre e das cópias que o registo comum junta aos seus.
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  JocaBackupConfigureInput,
  JocaBackupCopies,
  JocaBackupError,
  JocaBackupOpened,
  JocaBackupOpenInput,
  JocaBackupPlace,
  JocaBackupPreview,
  JocaBackupRestoreCancelInput,
  JocaBackupRestored,
  JocaBackupRestoreInput,
  JocaBackupRunInput,
  JocaBackupStatus,
  JocaRecoveryConfirmInput,
  JocaRecoveryPhrase,
  JocaRecoveryStartInput,
  JocaVaultChallenge,
  JocaVaultChallengeInput,
  JocaVaultChangeMarkInput,
  JocaVaultAsideList,
  JocaVaultError,
  JocaVaultImportApplyInput,
  JocaVaultImportPlan,
  JocaVaultImportPlanInput,
  JocaVaultImportResult,
  JocaVaultItemRemoveInput,
  JocaVaultItemRevealed,
  JocaVaultItemRevealInput,
  JocaVaultItemSaveInput,
  JocaVaultItemsList,
  JocaVaultMoveCancelInput,
  JocaVaultMoveExpected,
  JocaVaultMoveExpectInput,
  JocaVaultMoveInput,
  JocaVaultStatus,
  JocaVaultVersionInput,
  JocaVaultVersionRevealInput,
  JocaVaultVersionsList,
} from "./jocaCofre.ts";

export const methods = {
  jocaVaultChallenge: "joca.vaultChallenge",
  jocaRecoveryStart: "joca.recoveryStart",
  jocaRecoveryConfirm: "joca.recoveryConfirm",
  jocaVaultMove: "joca.vaultMove",
  jocaVaultMoveExpect: "joca.vaultMoveExpect",
  jocaVaultMoveCancel: "joca.vaultMoveCancel",
  jocaVaultChangeMark: "joca.vaultChangeMark",
  jocaVaultItemsList: "joca.vaultItemsList",
  jocaVaultItemSave: "joca.vaultItemSave",
  jocaVaultItemRemove: "joca.vaultItemRemove",
  jocaVaultItemReveal: "joca.vaultItemReveal",
  jocaVaultImportPlan: "joca.vaultImportPlan",
  jocaVaultImportApply: "joca.vaultImportApply",
  jocaVaultAsideList: "joca.vaultAsideList",
  jocaVaultVersions: "joca.vaultVersions",
  jocaVaultVersionReveal: "joca.vaultVersionReveal",
  jocaVaultVersionRestore: "joca.vaultVersionRestore",
  jocaBackupStatus: "joca.backupStatus",
  jocaBackupConfigure: "joca.backupConfigure",
  jocaBackupRun: "joca.backupRun",
  jocaBackupList: "joca.backupList",
  jocaBackupPreview: "joca.backupPreview",
  jocaBackupOpen: "joca.backupOpen",
  jocaBackupRestore: "joca.backupRestore",
  jocaBackupRestoreCancel: "joca.backupRestoreCancel",
  /** Gives up a restore that waits for a restart. */
  jocaBackupRestoreDrop: "joca.backupRestoreDrop",
} as const;

const VaultError = Schema.Union([JocaVaultError, EnvironmentAuthorizationError]);
const BackupError = Schema.Union([JocaBackupError, JocaVaultError, EnvironmentAuthorizationError]);

export const rpcs = [
  Rpc.make(methods.jocaVaultChallenge, {
    payload: JocaVaultChallengeInput,
    success: JocaVaultChallenge,
    error: VaultError,
  }),
  Rpc.make(methods.jocaRecoveryStart, {
    payload: JocaRecoveryStartInput,
    success: JocaRecoveryPhrase,
    error: VaultError,
  }),
  Rpc.make(methods.jocaRecoveryConfirm, {
    payload: JocaRecoveryConfirmInput,
    success: JocaVaultStatus,
    error: VaultError,
  }),
  Rpc.make(methods.jocaVaultMove, {
    payload: JocaVaultMoveInput,
    success: JocaVaultStatus,
    error: VaultError,
  }),
  Rpc.make(methods.jocaVaultMoveExpect, {
    payload: JocaVaultMoveExpectInput,
    success: JocaVaultMoveExpected,
    error: VaultError,
  }),
  Rpc.make(methods.jocaVaultMoveCancel, {
    payload: JocaVaultMoveCancelInput,
    success: JocaVaultStatus,
    error: VaultError,
  }),
  Rpc.make(methods.jocaVaultChangeMark, {
    payload: JocaVaultChangeMarkInput,
    success: JocaVaultStatus,
    error: VaultError,
  }),
  Rpc.make(methods.jocaVaultItemsList, {
    payload: Schema.Struct({}),
    success: JocaVaultItemsList,
    error: VaultError,
  }),
  Rpc.make(methods.jocaVaultItemSave, {
    payload: JocaVaultItemSaveInput,
    success: JocaVaultItemsList,
    error: VaultError,
  }),
  Rpc.make(methods.jocaVaultItemRemove, {
    payload: JocaVaultItemRemoveInput,
    success: JocaVaultItemsList,
    error: VaultError,
  }),
  Rpc.make(methods.jocaVaultItemReveal, {
    payload: JocaVaultItemRevealInput,
    success: JocaVaultItemRevealed,
    error: VaultError,
  }),
  Rpc.make(methods.jocaVaultImportPlan, {
    payload: JocaVaultImportPlanInput,
    success: JocaVaultImportPlan,
    error: VaultError,
  }),
  Rpc.make(methods.jocaVaultImportApply, {
    payload: JocaVaultImportApplyInput,
    success: JocaVaultImportResult,
    error: VaultError,
  }),
  Rpc.make(methods.jocaVaultAsideList, {
    payload: Schema.Struct({}),
    success: JocaVaultAsideList,
    error: VaultError,
  }),
  Rpc.make(methods.jocaVaultVersions, {
    payload: Schema.Struct({}),
    success: JocaVaultVersionsList,
    error: VaultError,
  }),
  Rpc.make(methods.jocaVaultVersionReveal, {
    payload: JocaVaultVersionRevealInput,
    success: JocaVaultItemRevealed,
    error: VaultError,
  }),
  Rpc.make(methods.jocaVaultVersionRestore, {
    payload: JocaVaultVersionInput,
    success: JocaVaultVersionsList,
    error: VaultError,
  }),
  Rpc.make(methods.jocaBackupStatus, {
    payload: Schema.Struct({}),
    success: JocaBackupStatus,
    error: BackupError,
  }),
  Rpc.make(methods.jocaBackupConfigure, {
    payload: JocaBackupConfigureInput,
    success: JocaBackupStatus,
    error: BackupError,
  }),
  Rpc.make(methods.jocaBackupRun, {
    payload: JocaBackupRunInput,
    success: JocaBackupStatus,
    error: BackupError,
  }),
  Rpc.make(methods.jocaBackupList, {
    payload: JocaBackupPlace,
    success: JocaBackupCopies,
    error: BackupError,
  }),
  Rpc.make(methods.jocaBackupPreview, {
    payload: Schema.Struct({}),
    success: JocaBackupPreview,
    error: BackupError,
  }),
  Rpc.make(methods.jocaBackupOpen, {
    payload: JocaBackupOpenInput,
    success: JocaBackupOpened,
    error: BackupError,
  }),
  Rpc.make(methods.jocaBackupRestore, {
    payload: JocaBackupRestoreInput,
    success: JocaBackupRestored,
    error: BackupError,
  }),
  Rpc.make(methods.jocaBackupRestoreCancel, {
    payload: JocaBackupRestoreCancelInput,
    success: JocaBackupStatus,
    error: BackupError,
  }),
  Rpc.make(methods.jocaBackupRestoreDrop, {
    payload: Schema.Struct({}),
    success: JocaBackupStatus,
    error: BackupError,
  }),
] as const;
