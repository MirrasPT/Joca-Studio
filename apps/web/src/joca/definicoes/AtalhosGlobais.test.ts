import type { JocaSettingsAccess } from "@t3tools/client-runtime/state/joca-definicoes";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { jocaPersonSettings } from "@t3tools/contracts";
import { mSource } from "gt-react";
import { expect, it } from "vite-plus/test";

import { globalShortcutConflicts, globalShortcuts, takenShortcutLabels } from "./AtalhosGlobais";

const refuse = async () => {
  throw new Error("Reading only.");
};
const access: JocaSettingsAccess = {
  client: {
    ...DEFAULT_CLIENT_SETTINGS,
    jocaAssistantWindowEnabled: true,
    snapShotEnabled: true,
    snapShotShortcut: {
      key: " ",
      ctrlKey: true,
      altKey: true,
      metaKey: false,
      shiftKey: false,
      modKey: false,
    },
  },
  server: null,
  person: jocaPersonSettings({}),
  updateClient: refuse,
  updateServer: refuse,
  updatePerson: refuse,
};

it("warns when two shortcuts share the same keys, wherever each one is set", () => {
  const list = globalShortcuts(
    access,
    access.client,
    { capture: true, assistantWindow: true },
    "Win32",
  );
  const [capture] = list.filter(({ id }) => id === "snapShotShortcut");
  expect(globalShortcutConflicts(capture!, list, [], mSource, "Win32")).toEqual([
    "Talk to the assistant",
  ]);
  expect(takenShortcutLabels(list, "mod+alt+space", "", mSource, "Win32")).toEqual([
    "Capture shortcut",
    "Talk to the assistant",
  ]);
  expect(takenShortcutLabels(list, "mod+shift+d", "", mSource, "Win32")).toEqual([]);
  expect(takenShortcutLabels(list, "mod+alt+space", "false", mSource, "Win32")).toEqual([]);
});
