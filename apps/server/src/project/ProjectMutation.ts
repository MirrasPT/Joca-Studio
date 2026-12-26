import { type ProjectMutation } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

import { WorkspacePathsError } from "../workspace/WorkspacePaths.ts";
import { type ProjectCloneTracker } from "./ProjectCloneTracker.ts";
import {
  ProjectConflictError,
  ProjectInvalidError,
  ProjectNotEmptyError,
  ProjectNotFoundError,
  ProjectOperationError,
  type ProjectService,
} from "./ProjectService.ts";

type ProjectMutations = Pick<ProjectService["Service"], "create" | "delete" | "update">;

export const projectMutationOperation = Effect.fn("projectMutationOperation")(function* (
  projects: ProjectMutations,
  mutation: ProjectMutation,
) {
  switch (mutation.type) {
    case "project.create":
      return yield* projects.create({
        commandId: mutation.commandId,
        projectId: mutation.projectId,
        title: mutation.title,
        workspaceRoot: mutation.workspaceRoot,
        ...(mutation.createWorkspaceRootIfMissing === undefined
          ? {}
          : { createWorkspaceRootIfMissing: mutation.createWorkspaceRootIfMissing }),
        ...(mutation.defaultModelSelection === undefined
          ? {}
          : { defaultModelSelection: mutation.defaultModelSelection }),
        ...(mutation.scripts === undefined ? {} : { scripts: mutation.scripts }),
        // JOCA: MULTI-PC
        ...(mutation.linkedProject === undefined ? {} : { linkedProject: mutation.linkedProject }),
        ...(mutation.trackedFolders === undefined
          ? {}
          : { trackedFolders: mutation.trackedFolders }),
      });

    case "project.update":
      return yield* projects.update({
        commandId: mutation.commandId,
        projectId: mutation.projectId,
        ...(mutation.title === undefined ? {} : { title: mutation.title }),
        ...(mutation.workspaceRoot === undefined ? {} : { workspaceRoot: mutation.workspaceRoot }),
        ...(mutation.defaultModelSelection === undefined
          ? {}
          : { defaultModelSelection: mutation.defaultModelSelection }),
        ...(mutation.autoPull === undefined ? {} : { autoPull: mutation.autoPull }),
        // JOCA: MULTI-PC
        ...(mutation.linkedProject === undefined ? {} : { linkedProject: mutation.linkedProject }),
        ...(mutation.projectIcon === undefined ? {} : { projectIcon: mutation.projectIcon }),
        ...(mutation.faviconPath === undefined ? {} : { faviconPath: mutation.faviconPath }),
        ...(mutation.defaultThreadEnvMode === undefined
          ? {}
          : { defaultThreadEnvMode: mutation.defaultThreadEnvMode }),
        ...(mutation.scripts === undefined ? {} : { scripts: mutation.scripts }),
        ...(mutation.trackedFolders === undefined
          ? {}
          : { trackedFolders: mutation.trackedFolders }),
        ...(mutation.trackFolders === undefined ? {} : { trackFolders: mutation.trackFolders }),
        ...(mutation.untrackFolders === undefined
          ? {}
          : { untrackFolders: mutation.untrackFolders }),
        ...(mutation.pinned === undefined ? {} : { pinned: mutation.pinned }),
        ...(mutation.archived === undefined ? {} : { archived: mutation.archived }),
      });

    case "project.delete":
      return yield* projects.delete({
        commandId: mutation.commandId,
        projectId: mutation.projectId,
        ...(mutation.force === undefined ? {} : { force: mutation.force }),
        ...(mutation.expectedThreadIds === undefined
          ? {}
          : { expectedThreadIds: mutation.expectedThreadIds }),
        ...(mutation.snapshotSequence === undefined
          ? {}
          : { snapshotSequence: mutation.snapshotSequence }),
      });
  }
});

// A disconnect after deletion commits must not leave the in-memory clone record behind.
export const mutateProjectWithClone = Effect.fn("mutateProjectWithClone")(function* (
  projects: ProjectMutations,
  clones: Pick<ProjectCloneTracker["Service"], "discard">,
  mutation: ProjectMutation,
) {
  if (mutation.type !== "project.delete")
    return yield* projectMutationOperation(projects, mutation);
  return yield* projectMutationOperation(projects, mutation).pipe(
    Effect.tap(() => clones.discard(mutation.projectId)),
    Effect.uninterruptible,
  );
});

const COULD_NOT = {
  "project.create": "Could not create the project. Try again.",
  "project.update": "Could not save the project. Try again.",
  "project.delete": "Could not delete the project. Try again.",
} as const;

const isNotEmpty = Schema.is(ProjectNotEmptyError);
const isInvalid = Schema.is(ProjectInvalidError);
const isNotFound = Schema.is(ProjectNotFoundError);
const isConflict = Schema.is(ProjectConflictError);
const isOperation = Schema.is(ProjectOperationError);
const isWorkspacePaths = Schema.is(WorkspacePathsError);

/** Why a project change failed, in words the person can act on; the screens translate each one. */
export function projectMutationFailureMessage(
  type: ProjectMutation["type"],
  error: unknown,
): string {
  if (isNotEmpty(error) || isInvalid(error)) {
    return error.message;
  }
  if (isNotFound(error)) return "This project no longer exists.";
  if (isConflict(error)) {
    return `The folder ${error.workspaceRoot} already belongs to another project.`;
  }
  const cause =
    isOperation(error) && error.operation === "normalize-workspace" ? error.cause : undefined;
  if (!isWorkspacePaths(cause) || cause._tag === "WorkspacePathOutsideRootError") {
    return COULD_NOT[type];
  }
  const folder = cause.normalizedWorkspaceRoot;
  if (cause._tag === "WorkspaceRootNotExistsError") return `The folder ${folder} does not exist.`;
  if (cause._tag === "WorkspaceRootNotDirectoryError") return `${folder} is a file, not a folder.`;
  if (isPermissionDenied(cause.cause)) {
    return `Joca Studio does not have permission to use the folder ${folder}.`;
  }
  return cause._tag === "WorkspaceRootCreateFailedError"
    ? `Could not create the folder ${folder}.`
    : `Could not open the folder ${folder}.`;
}

const isPermissionDenied = (error: unknown) =>
  PlatformError.isPlatformError(error) && error.reason._tag === "PermissionDenied";
