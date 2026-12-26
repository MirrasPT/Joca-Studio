import { JOCA_SETTINGS_GROUPS } from "@t3tools/client-runtime/state/joca-definicoes";
import { expect, it } from "vite-plus/test";

import { groupOfRoute, PAGE_GROUPS, SETTINGS_GROUP_LINK } from "./grupos";
import { changedPhoneRows, PHONE_RESTORE_ROWS, phoneRestorePatch } from "./repor";

it("gives every page and every phone choice one of the ten groups", () => {
  const groups = JOCA_SETTINGS_GROUPS.map(({ id }) => id as string);
  for (const group of Object.values(PAGE_GROUPS)) expect(groups).toContain(group);
  const keys = PHONE_RESTORE_ROWS.flatMap((row) => Object.keys(row.keys));
  expect(keys).toHaveLength(new Set(keys).size);
});

it("marks the group of a page opened from anywhere", () => {
  expect(groupOfRoute({ name: "SettingsVoice" })).toBe("voice");
  expect(groupOfRoute({ name: "SettingsGroup", params: { groupId: "vault" } })).toBe("vault");
  expect(groupOfRoute({ name: "SettingsGroup", params: { groupId: "gone" } })).toBeNull();
  expect(SETTINGS_GROUP_LINK.alias[0]).toContain("integrations-skills");
});

it("restores one group without touching another, and never turns crash reports on", () => {
  const preferences = {
    streamingHapticsEnabled: true,
    dictationEnabled: false,
    resizeImageAttachments: true,
    crashReportsEnabled: false,
  };
  const rows = changedPhoneRows("chats", preferences);
  expect(phoneRestorePatch(rows)).toEqual({ streamingHapticsEnabled: undefined });
  expect(PHONE_RESTORE_ROWS.some(({ keys }) => "crashReportsEnabled" in keys)).toBe(false);
});
