import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

/** Sealing, copying and checking whole conversations takes as long as the disk or the link needs. */
export const JOCA_BACKUP_TIMEOUT_MS = 30 * 60_000;

export function createJocaVaultCommands<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    challenge: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:vault-challenge",
      tag: WS_METHODS.jocaVaultChallenge,
    }),
    recoveryStart: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:recovery-start",
      tag: WS_METHODS.jocaRecoveryStart,
    }),
    recoveryConfirm: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:recovery-confirm",
      tag: WS_METHODS.jocaRecoveryConfirm,
    }),
    move: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:vault-move",
      tag: WS_METHODS.jocaVaultMove,
    }),
    moveExpect: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:vault-move-expect",
      tag: WS_METHODS.jocaVaultMoveExpect,
    }),
    moveCancel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:vault-move-cancel",
      tag: WS_METHODS.jocaVaultMoveCancel,
    }),
    changeMark: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:vault-change-mark",
      tag: WS_METHODS.jocaVaultChangeMark,
    }),
    itemsList: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:vault-items-list",
      tag: WS_METHODS.jocaVaultItemsList,
    }),
    itemSave: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:vault-item-save",
      tag: WS_METHODS.jocaVaultItemSave,
    }),
    itemRemove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:vault-item-remove",
      tag: WS_METHODS.jocaVaultItemRemove,
    }),
    itemReveal: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:vault-item-reveal",
      tag: WS_METHODS.jocaVaultItemReveal,
    }),
    importPlan: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:vault-import-plan",
      tag: WS_METHODS.jocaVaultImportPlan,
    }),
    importApply: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:vault-import-apply",
      tag: WS_METHODS.jocaVaultImportApply,
    }),
    asideList: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:vault-aside-list",
      tag: WS_METHODS.jocaVaultAsideList,
    }),
    versions: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:vault-versions",
      tag: WS_METHODS.jocaVaultVersions,
    }),
    versionReveal: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:vault-version-reveal",
      tag: WS_METHODS.jocaVaultVersionReveal,
    }),
    versionRestore: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:vault-version-restore",
      tag: WS_METHODS.jocaVaultVersionRestore,
    }),
    backupStatus: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:backup-status",
      tag: WS_METHODS.jocaBackupStatus,
    }),
    backupConfigure: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:backup-configure",
      tag: WS_METHODS.jocaBackupConfigure,
    }),
    backupRun: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:backup-run",
      tag: WS_METHODS.jocaBackupRun,
    }),
    backupList: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:backup-list",
      tag: WS_METHODS.jocaBackupList,
    }),
    backupPreview: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:backup-preview",
      tag: WS_METHODS.jocaBackupPreview,
    }),
    backupOpen: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:backup-open",
      tag: WS_METHODS.jocaBackupOpen,
    }),
    backupRestore: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:backup-restore",
      tag: WS_METHODS.jocaBackupRestore,
    }),
    backupRestoreCancel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:backup-restore-cancel",
      tag: WS_METHODS.jocaBackupRestoreCancel,
    }),
    backupRestoreDrop: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:backup-restore-drop",
      tag: WS_METHODS.jocaBackupRestoreDrop,
    }),
  };
}
