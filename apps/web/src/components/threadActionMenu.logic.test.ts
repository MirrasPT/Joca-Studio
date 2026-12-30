import { describe, expect, it } from "vite-plus/test";

import type { ContextMenuItem } from "@t3tools/contracts";

import {
  buildSidebarThreadMenuItems,
  buildThreadActionMenuItems,
  type ThreadActionMenuState,
} from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

describe("buildThreadActionMenuItems", () => {
  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isSettled: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? ["unpin", "unsnooze", "rename", "regenerate-title", "archive", "delete"]
        : ["pin", "rename", "regenerate-title", "archive", "delete"];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
    },
  );

  // JOCA: Snooze is out of sight; a chat already snoozed can still be woken.
  it("offers Wake but never Snooze", () => {
    for (const build of [buildThreadActionMenuItems, buildSidebarThreadMenuItems]) {
      const lifecycle = (isSnoozed: boolean) =>
        build({ ...baseState, canTriage: true, isSnoozed, confirmsDelete: true })
          .map((item) => item.id)
          .filter((id) => id.includes("snooze"));
      expect(lifecycle(false)).toEqual([]);
      expect(lifecycle(true)).toEqual(["unsnooze"]);
    }
  });

  // JOCA: a chat is open, archived or deleted, so no menu settles it.
  it("offers Archive and Delete but never Settle", () => {
    for (const build of [buildThreadActionMenuItems, buildSidebarThreadMenuItems]) {
      for (const isSettled of [false, true]) {
        const ids = build({ ...baseState, isSettled, confirmsDelete: true }).map((item) => item.id);
        expect(ids.filter((id) => id.includes("settle"))).toEqual([]);
        expect(ids).toEqual(expect.arrayContaining(["archive", "delete"]));
      }
    }
  });

  it("disables archive, moving and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
      canContinueElsewhere: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "continue-elsewhere")?.disabled).toBe(true);
  });
});

describe("buildSidebarThreadMenuItems", () => {
  it("keeps copying and triage open to read-only clients", () => {
    const items = buildSidebarThreadMenuItems({
      ...baseState,
      canOperate: false,
      canTriage: true,
      grouped: false,
      branch: "main",
      canContinueElsewhere: true,
      canMoveWorkspace: true,
      confirmsDelete: true,
    });
    const disabled = (list: ReadonlyArray<ContextMenuItem>): string[] =>
      list.flatMap((item) => [
        ...(item.disabled ? [item.id] : []),
        ...disabled(item.children ?? []),
      ]);
    expect(disabled(items)).toEqual([
      "pin",
      "rename",
      "regenerate-title",
      "organize",
      "group",
      "move-workspace",
      "continue-elsewhere",
      "archive",
      "delete",
    ]);
  });
});
