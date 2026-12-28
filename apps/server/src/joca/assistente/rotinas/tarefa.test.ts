// JOCA: ROT
import { ProjectId, ProviderInstanceId, ScheduledTaskId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { rascunhoParaTarefa } from "./tarefa.ts";

const draft = {
  name: "Página",
  instructions: "Avisa-me quando aparecer «esgotado».",
  schedule: { type: "interval" as const, everyMs: 3_600_000 },
  check: { kind: "page" as const, url: "https://exemplo.test" },
};
const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" };

describe("rascunhoParaTarefa", () => {
  it("runs with the access it is given", () => {
    const tarefa = rascunhoParaTarefa(draft, {
      projectId: ProjectId.make("project:joca"),
      modelSelection,
      runtimeMode: "full-access",
    });
    expect(tarefa).toMatchObject({
      title: "Página",
      prompt: draft.instructions,
      runtimeMode: "full-access",
      interactionMode: "default",
      threadMode: "fresh_session",
      workspaceStrategy: { type: "root" },
      createdBy: "system",
      creationSource: "server",
      enabled: true,
    });
    expect(tarefa.id).toBeUndefined();
  });

  it("updates an existing routine only", () => {
    const tarefa = rascunhoParaTarefa(draft, {
      projectId: ProjectId.make("project:joca"),
      modelSelection,
      runtimeMode: "full-access",
      id: ScheduledTaskId.make("task:1"),
    });
    expect(tarefa).toMatchObject({ id: "task:1", requireExisting: true });
  });
});
