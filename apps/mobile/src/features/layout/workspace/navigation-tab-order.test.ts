import { describe, expect, it, vi } from "vite-plus/test";
import { effectiveHiddenNavigationTabs, visibleNavigationTabs } from "./navigation-tab-order";

// JOCA: M-INICIO
vi.mock("../../../joca/navegacao/separadores", () => ({ jocaSeparadorEscondido: () => false }));

describe("navigation tab order", () => {
  it("keeps the other shared entry available when its remembered holder is hidden", () => {
    const hidden = effectiveHiddenNavigationTabs(
      ["usage", "pullRequests"],
      "threads",
      "pullRequests",
    );
    expect(visibleNavigationTabs(undefined, hidden)).toEqual(["threads", "assistants", "issues"]);
    const activeHidden = effectiveHiddenNavigationTabs(["issues"], "issues", "issues");
    expect(visibleNavigationTabs(undefined, activeHidden)).toEqual([
      "threads",
      "assistants",
      "pullRequests",
      "usage",
    ]);
    expect(
      visibleNavigationTabs(
        undefined,
        effectiveHiddenNavigationTabs(["issues", "pullRequests"], "threads", "issues"),
      ),
    ).toEqual(["threads", "assistants", "usage"]);
    expect(
      visibleNavigationTabs(undefined, effectiveHiddenNavigationTabs([], "threads", "issues")),
    ).toEqual(["threads", "assistants", "issues", "usage"]);
  });
});
