import { JOCA_SETTINGS_GROUPS } from "@t3tools/client-runtime/state/joca-definicoes";
import { DEFAULT_UNIFIED_SETTINGS, type UnifiedSettings } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import { changedRestoreRows, RESTORE_ROWS, restorePatch } from "./linhasRepor";

const changed: UnifiedSettings = {
  ...DEFAULT_UNIFIED_SETTINGS,
  chatWidth: "full",
  diffLayout: DEFAULT_UNIFIED_SETTINGS.diffLayout === "split" ? "stacked" : "split",
  notificationMode: DEFAULT_UNIFIED_SETTINGS.notificationMode === "off" ? "sound" : "off",
};

describe("restoring a group", () => {
  it("lists nothing when nothing was changed", () => {
    for (const { id } of JOCA_SETTINGS_GROUPS) {
      expect(changedRestoreRows(id, DEFAULT_UNIFIED_SETTINGS), id).toEqual([]);
    }
  });

  it("only touches that group's changed settings", () => {
    const { devicePatch, machinePatch } = restorePatch(
      changedRestoreRows("notifications", changed),
    );
    expect(devicePatch).toEqual({ notificationMode: DEFAULT_UNIFIED_SETTINGS.notificationMode });
    expect(machinePatch).toEqual({});
  });

  it("gives each setting to a single group", () => {
    const keys = RESTORE_ROWS.flatMap((row) => row.keys);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("never touches what the user wrote, history, approvals or access", () => {
    const keys: ReadonlyArray<string> = RESTORE_ROWS.flatMap((row) => row.keys);
    for (const kept of [
      "speechCustomWords",
      "jocaApiKeys",
      "jocaGoogleAccounts",
      "jocaComputerUseApps",
      "jocaComputerUseEnabled",
      "jocaMinimalApprovals",
      "jocaTrustedPushes",
      "enableAgentBrowserAccess",
      "defaultRuntimeMode",
      "usageHistoryRetentionDays",
      "browserProfiles",
      "telemetryTier",
      "threadTitleInstructions",
      "worktreeCleanup",
      "storageCleanup",
      "providerInstances",
    ]) {
      expect(keys, kept).not.toContain(kept);
    }
  });
});
