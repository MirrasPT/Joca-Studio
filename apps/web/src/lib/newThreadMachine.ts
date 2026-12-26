// JOCA: MULTI-PC — which machine a new chat in a project opens on (rules in
// `chooseNewThreadMachine`), read from the client's state at the moment it is asked.
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  chooseNewThreadMachine,
  isPickableProjectMember,
  newThreadMachineCandidates,
  projectGroupCheckouts,
  type ProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ScopedProjectRef } from "@t3tools/contracts";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShells } from "../state/entities";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { environmentSummaries } from "../state/presentation";
import { readNewThreadProjectRef } from "./newThreadProject";

export function pickNewThreadProjectRef(
  requested: ScopedProjectRef,
  projects: ReadonlyArray<EnvironmentProject>,
  settings: ProjectGroupingSettings,
): ScopedProjectRef {
  const project = projects.find(
    (candidate) =>
      candidate.environmentId === requested.environmentId && candidate.id === requested.projectId,
  );
  if (!project || project.isScratch) return readNewThreadProjectRef(requested);
  const choice = chooseNewThreadMachine({
    localEnvironmentId: appAtomRegistry.get(localEnvironmentIdAtom),
    members: newThreadMachineCandidates({
      checkouts: projectGroupCheckouts(project, projects, settings).filter(isPickableProjectMember),
      connectedEnvironmentIds: new Set(
        appAtomRegistry.get(environmentSummaries.connectedEnvironmentIdsAtom),
      ),
      threads: readThreadShells(),
    }),
  });
  // Two folders of one project on the chosen machine: keep the one that was asked for.
  // The chosen machine may have no usable provider; the last step then moves to one that does.
  return readNewThreadProjectRef(
    !choice || choice.environmentId === requested.environmentId
      ? requested
      : scopeProjectRef(choice.environmentId, choice.projectId),
  );
}
