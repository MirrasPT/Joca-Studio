import { describe, expect, it } from "vite-plus/test";

import {
  enabledNavigationTabs,
  resolveSelectedNavigationTab,
  selectedNavigationTab,
  visibleNavigationTabs,
} from "../../features/layout/workspace/navigation-tab-order";
import { jocaSeparadoresDaBarra, jocaSeparadorSelecionado } from "./separadores";

describe("Pull requests fora da navegação", () => {
  it("a barra fica Chats · Assistentes · Utilização (e Definições), mesmo com uma ordem guardada", () => {
    expect(visibleNavigationTabs()).toEqual(["threads", "assistants", "usage"]);
    expect(enabledNavigationTabs(["pullRequests", "usage", "threads"])).toEqual([
      "usage",
      "threads",
      "assistants",
    ]);
  });

  it("um separador PR guardado como escolhido volta aos chats", () => {
    expect(resolveSelectedNavigationTab(undefined, undefined, "pullRequests")).toBe("threads");
    expect(selectedNavigationTab(undefined, "threads", false)).toBe("threads");
  });
});

describe("Barra Android com Assistentes e Arquivo", () => {
  it("shows the same tabs on a phone and on a tablet's rail, with no button in the middle", () => {
    for (const capacity of [4, 5]) {
      expect(
        jocaSeparadoresDaBarra([
          ...visibleNavigationTabs(undefined, undefined, capacity),
          "settings" as const,
        ]),
      ).toEqual(["threads", "assistants", "usage", "archive", "settings"]);
    }
    expect(jocaSeparadoresDaBarra(["threads", "archive", "settings"])).toEqual([
      "threads",
      "archive",
      "settings",
    ]);
  });

  it("opens the assistants as a tab of its own", () => {
    for (const capacity of [4, 5]) {
      expect(selectedNavigationTab(undefined, "assistants", false, undefined, capacity)).toBe(
        "assistants",
      );
    }
  });

  it("selects archive while Settings › Archive is open", () => {
    expect(jocaSeparadorSelecionado("settings", "SettingsArchive")).toBe("archive");
  });

  it("leaves every other selection as it was", () => {
    expect(jocaSeparadorSelecionado("settings", null)).toBe("settings");
    expect(jocaSeparadorSelecionado("settings", "SettingsGeneral")).toBe("settings");
    expect(jocaSeparadorSelecionado("threads", "SettingsArchive")).toBe("threads");
    expect(jocaSeparadorSelecionado("usage", null)).toBe("usage");
  });
});
