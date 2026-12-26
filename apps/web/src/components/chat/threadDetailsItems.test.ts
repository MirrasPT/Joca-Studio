import { describe, expect, it } from "vite-plus/test";

import {
  moveThreadDetailsBlock,
  resolveThreadDetailsOrder,
  resolveThreadDetailsVisibility,
  setThreadDetailsItem,
  THREAD_DETAILS_ITEMS,
} from "./threadDetailsItems";

const usage = THREAD_DETAILS_ITEMS.find((item) => item.id === "usage")!;
const servers = THREAD_DETAILS_ITEMS.find((item) => item.id === "servers")!;

describe("thread details items", () => {
  // JOCA: D-PAINEL — no Joca os limites aparecem sempre por omissão e só o computador os acompanha.
  it.each([
    { legacy: false, items: {}, usage: true, context: false, gitActions: false },
    {
      legacy: true,
      items: { usage: false },
      usage: false,
      context: true,
      // JOCA: D-PAINEL — Git actions is hidden by default.
      gitActions: false,
    },
    {
      legacy: false,
      items: { usage: true, retired: false, gitActions: false },
      usage: true,
      context: false,
      gitActions: false,
    },
  ])("resolves Usage and Context from overrides and the retired Labs flag: %o", (row) => {
    const visibility = resolveThreadDetailsVisibility({
      threadDetailsItems: row.items,
      threadDetailsUsageEnabled: row.legacy,
    });
    expect(visibility.usage).toBe(row.usage);
    expect(visibility.context).toBe(row.context);
    // JOCA: D-PAINEL
    expect(visibility.environment).toBe(true);
    expect(visibility.servers).toBe(false);
    expect(visibility.openIn).toBe(false);
    expect(visibility.gitActions).toBe(row.gitActions);
    expect(visibility.repositories).toBe(false);
    expect(visibility.workspace).toBe(false);
  });

  it("stores only choices that differ from the default", () => {
    const legacyOn = { threadDetailsItems: {}, threadDetailsUsageEnabled: true };
    expect(setThreadDetailsItem(legacyOn, usage, false)).toEqual({ usage: false });
    expect(setThreadDetailsItem(legacyOn, usage, true)).toEqual({});

    // JOCA: D-PAINEL — «Servers» está escondido por omissão no Joca.
    const shown = { threadDetailsItems: { servers: true }, threadDetailsUsageEnabled: false };
    expect(setThreadDetailsItem(shown, servers, false)).toEqual({});
    expect(setThreadDetailsItem(shown, servers, true)).toEqual({ servers: true });
  });

  it.each([{}, { gitActions: false }, { gitActions: true, repositories: false }])(
    "keeps Repositories where it was when Git actions changes: %o",
    (items) => {
      const settings = { threadDetailsItems: items, threadDetailsUsageEnabled: false };
      const before = resolveThreadDetailsVisibility(settings);
      const gitActions = THREAD_DETAILS_ITEMS.find((item) => item.id === "gitActions")!;
      const after = resolveThreadDetailsVisibility({
        ...settings,
        threadDetailsItems: setThreadDetailsItem(settings, gitActions, !before.gitActions),
      });
      expect(after.gitActions).toBe(!before.gitActions);
      expect(after.repositories).toBe(before.repositories);
    },
  );

  it("orders blocks from the saved list, keeping unknown ids out and missing ones near their default neighbor", () => {
    expect(
      resolveThreadDetailsOrder({
        threadDetailsOrder: ["relationships", "retired", "environment", "branch", "relationships"],
      }),
    ).toEqual([
      "relationships",
      "tasks",
      "usage",
      "context",
      "machineLoad",
      "environment",
      "workspace",
      "openIn",
      "scripts",
      "branch",
      "git",
      "repositories",
      "servers",
      "automations",
    ]);
  });

  it("saves an order equal to the default as empty", () => {
    const order = resolveThreadDetailsOrder({ threadDetailsOrder: [] });
    const moved = moveThreadDetailsBlock(order, "usage", "environment");
    expect(moved[0]).toBe("usage");
    expect(
      moveThreadDetailsBlock(
        resolveThreadDetailsOrder({ threadDetailsOrder: moved }),
        "usage",
        "tasks",
      ),
    ).toEqual([]);
    expect(moveThreadDetailsBlock(order, "environment", "workspace").slice(0, 2)).toEqual([
      "workspace",
      "environment",
    ]);
  });
});
