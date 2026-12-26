import type { AssistantId, EnvironmentId, JocaPersonSettings, ProjectId } from "@t3tools/contracts";

export interface MutedWithoutOwner {
  readonly id: string;
  readonly kind: "project" | "assistant";
  /**
   * `false` while a machine has not answered: it may live there. Even `true` only speaks for the
   * machines this device knows.
   */
  readonly gone: boolean;
  /** What to change so it is no longer muted. */
  readonly remove: Partial<JocaPersonSettings>;
}

/** What one machine says it has. `null` while it has not answered. */
export interface OwnersOnMachine {
  readonly environmentId: EnvironmentId;
  readonly projects: ReadonlySet<ProjectId> | null;
  readonly assistants: ReadonlySet<AssistantId> | null;
}

/** Muted projects and assistants with no row of their own any more, so nothing else could undo it. */
export function mutedWithoutOwner(
  person: Pick<JocaPersonSettings, "jocaMutedProjects" | "jocaMutedAssistants">,
  machines: ReadonlyArray<OwnersOnMachine>,
): ReadonlyArray<MutedWithoutOwner> {
  const heard = {
    projects: machines.length > 0 && machines.every(({ projects }) => projects !== null),
    assistants: machines.length > 0 && machines.every(({ assistants }) => assistants !== null),
  };
  const { jocaMutedProjects: projects, jocaMutedAssistants: assistants } = person;
  return [
    ...projects
      .filter((id) => !machines.some((machine) => machine.projects?.has(id)))
      .map((id): MutedWithoutOwner => ({
        id,
        kind: "project",
        gone: heard.projects,
        remove: { jocaMutedProjects: projects.filter((other) => other !== id) },
      })),
    ...assistants
      .filter((id) => !machines.some((machine) => machine.assistants?.has(id)))
      .map((id): MutedWithoutOwner => ({
        id,
        kind: "assistant",
        gone: heard.assistants,
        remove: { jocaMutedAssistants: assistants.filter((other) => other !== id) },
      })),
  ];
}
