import { AssistantId, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { mutedWithoutOwner } from "./joca-calados.ts";

const here = ProjectId.make("project-here");
const deleted = ProjectId.make("project-deleted");
const assistant = AssistantId.make("assistant-deleted");
const person = { jocaMutedProjects: [here, deleted], jocaMutedAssistants: [assistant] };
const desk = {
  environmentId: EnvironmentId.make("desk"),
  projects: new Set([here]),
  assistants: new Set<typeof assistant>(),
};

describe("muted things whose owner was deleted", () => {
  it("lists them with a way out that leaves the others muted", () => {
    expect(mutedWithoutOwner(person, [desk])).toEqual([
      { id: deleted, kind: "project", gone: true, remove: { jocaMutedProjects: [here] } },
      { id: assistant, kind: "assistant", gone: true, remove: { jocaMutedAssistants: [] } },
    ]);
  });

  it("does not say they are gone while a machine has not answered", () => {
    const off = { environmentId: EnvironmentId.make("vps"), projects: null, assistants: null };
    expect(mutedWithoutOwner(person, [desk, off]).map(({ gone }) => gone)).toEqual([false, false]);
  });
});
