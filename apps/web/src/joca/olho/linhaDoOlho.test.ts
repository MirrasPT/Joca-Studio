import { describe, expect, it } from "vite-plus/test";

import type { MessagesTimelineRow } from "../../components/chat/MessagesTimeline.logic";
import type { WorkLogEntry } from "../../session-logic";
import { linhaDoOlho } from "./linhaDoOlho";

const entrada = (tone: WorkLogEntry["tone"]): WorkLogEntry => ({
  id: "e",
  createdAt: "2026-11-17T10:00:00.000Z",
  label: "docker compose up",
  tone,
});

const trabalho = (id: string, active: boolean, tone: WorkLogEntry["tone"] = "tool") =>
  ({
    kind: "work-live",
    id,
    createdAt: "2026-11-17T10:00:00.000Z",
    entry: entrada(tone),
    groupedEntries: [],
    groupId: `g-${id}`,
    expanded: false,
    active,
  }) satisfies MessagesTimelineRow;

const pensar = { kind: "thinking", id: "pensar", createdAt: null } satisfies MessagesTimelineRow;

describe("linhaDoOlho", () => {
  it("gives the eye to the latest live row only", () => {
    expect(linhaDoOlho([trabalho("a", true), trabalho("b", true)], 0)).toBe("b");
    expect(linhaDoOlho([trabalho("a", true), pensar], 0)).toBe("pensar");
  });

  it("skips rows that do not animate", () => {
    expect(linhaDoOlho([trabalho("a", true), trabalho("b", false)], 0)).toBe("a");
    expect(linhaDoOlho([trabalho("a", true), trabalho("b", true, "error")], 0)).toBe("a");
    expect(linhaDoOlho([trabalho("a", true), pensar], 1)).toBe("a");
    expect(linhaDoOlho([trabalho("a", false)], 0)).toBeNull();
  });
});
