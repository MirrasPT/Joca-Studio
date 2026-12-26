// JOCA: ROT
import { ProjectId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { chatPrincipalDoJoca, eFioRestritoDoJoca } from "./projeto.ts";

const joca = ProjectId.make("project:joca");
const outro = ProjectId.make("project:outro");
const topo = (id: string) => ({
  parentThreadId: null,
  relationshipToParent: null,
  rootThreadId: ThreadId.make(id),
});
const subagente = (pai: string) => ({
  parentThreadId: ThreadId.make(pai),
  relationshipToParent: "subagent" as const,
  rootThreadId: ThreadId.make(pai),
});

describe("eFioRestritoDoJoca", () => {
  it("treats routine threads and subagents in JOCA's project as running without the owner", () => {
    expect(
      eFioRestritoDoJoca({ projectId: joca, createdBy: "system", lineage: topo("t1") }, joca),
    ).toBe(true);
    expect(
      eFioRestritoDoJoca({ projectId: joca, createdBy: "user", lineage: topo("t1") }, joca),
    ).toBe(false);
    expect(
      eFioRestritoDoJoca({ projectId: joca, createdBy: "user", lineage: subagente("t1") }, joca),
    ).toBe(true);
    expect(
      eFioRestritoDoJoca({ projectId: outro, createdBy: "system", lineage: topo("t1") }, joca),
    ).toBe(false);
  });
});

describe("chatPrincipalDoJoca", () => {
  const shell = (id: string, criado: string, extra: object = {}) => ({
    id: ThreadId.make(id),
    createdAt: DateTime.makeUnsafe(criado),
    createdBy: "user" as const,
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    lineage: topo(id),
    ...extra,
  });

  it("picks the oldest open top-level chat the owner made", () => {
    const escolhido = chatPrincipalDoJoca([
      shell("novo", "2026-11-30T10:00:00Z"),
      shell("rotina", "2026-11-01T10:00:00Z", { createdBy: "system" }),
      shell("arquivado", "2026-11-02T10:00:00Z", {
        archivedAt: DateTime.makeUnsafe("2026-11-03T00:00:00Z"),
      }),
      shell("concluido", "2026-11-04T10:00:00Z", { settledOverride: "settled" }),
      shell("antigo", "2026-11-10T10:00:00Z"),
    ]);
    expect(escolhido?.id).toBe("antigo");
    expect(chatPrincipalDoJoca([])).toBeNull();
  });
});
