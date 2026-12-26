// JOCA: MULTI-PC — giving a machine a folder for a project whose checkouts live on other
// machines: pick an existing folder (checked first), or clone the repository here. The
// owning machine may be off; the clone URL comes from the project's cached identity.
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  getAddProjectInitialQuery,
  getCloneDestinationPath,
  getCloneDirectoryPath,
  projectSubdirectory,
} from "@t3tools/client-runtime/operations/projects";
import { findProjectByPath } from "@t3tools/client-runtime/state/projects";
import {
  executeAtomQuery,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  repositoryGroupingKeyOf,
  type EnvironmentId,
  type ProjectId,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import { getMessages, msg } from "gt-react";
import { create } from "zustand";

import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readProjects, waitForProject } from "../state/entities";
import { readEnvironment } from "../state/environments";
import { environmentProjects, projectEnvironment } from "../state/projects";
import { waitForAtomValue } from "../state/waitForAtomValue";
import {
  addProjectToMachine,
  COPYABLE_FILE_MAX_BYTES,
  isDefaultCopiedFile,
  noteProjectFilesNotCopied,
} from "./addProjectToMachine";
import { seedDraftModelSelection } from "./seedDraftModelSelection";
import { newProjectId } from "./utils";

const FOLDER_CHECK_TIMEOUT_MS = 15_000;
/** How long a picked folder's repository identity may take to resolve before it is "unknown". */
const IDENTITY_CHECK_TIMEOUT_MS = 10_000;

/** Drafts whose user picked a machine without the project's folder ("Mac (no folder)") in Run on. */
const useLocalFolderRequests = create<{ drafts: Readonly<Record<string, EnvironmentId>> }>(() => ({
  drafts: {},
}));

export function useLocalFolderRequested(draftId: DraftId | null): EnvironmentId | null {
  return useLocalFolderRequests((state) => (draftId ? (state.drafts[draftId] ?? null) : null));
}

export function setLocalFolderRequested(draftId: DraftId, environmentId: EnvironmentId | null) {
  useLocalFolderRequests.setState(({ drafts }) => {
    const { [draftId]: _previous, ...rest } = drafts;
    return { drafts: environmentId ? { ...rest, [draftId]: environmentId } : rest };
  });
}

/** The remote a clone here would use, from the project's cached identity. */
export function projectCloneUrl(project: Pick<EnvironmentProject, "repositoryIdentity">) {
  return (
    project.repositoryIdentity?.origin?.remoteUrl ??
    project.repositoryIdentity?.locator.remoteUrl ??
    null
  );
}

/** `<add-project folder>/<repository folder>` on the given machine, like Add to another machine. */
export function defaultLocalFolderPath(environmentId: EnvironmentId, project: EnvironmentProject) {
  const settings = readEnvironment(environmentId)?.serverConfig?.settings;
  const remoteUrl = projectCloneUrl(project);
  return getCloneDestinationPath(
    getAddProjectInitialQuery(settings?.addProjectBaseDirectory),
    remoteUrl ? getCloneDirectoryPath(remoteUrl, settings?.ghqCloneLayout === true) : project.title,
  );
}

function withTimeout<A>(promise: Promise<A>, timeoutMs: number, onTimeout: () => A): Promise<A> {
  return new Promise((resolve, reject) => {
    const timer = globalThis.setTimeout(() => resolve(onTimeout()), timeoutMs);
    promise.then(
      (value) => {
        globalThis.clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        globalThis.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Rejects with "did not answer" when the machine takes longer than the folder check allows. */
function answerInTime<A>(promise: Promise<A>): Promise<A> {
  return withTimeout(
    promise.then((value) => ({ value })),
    FOLDER_CHECK_TIMEOUT_MS,
    () => null,
  ).then(async (result) => {
    if (result === null)
      throw new Error((await getMessages())(msg`That machine did not answer in time.`));
    return result.value;
  });
}

export type LocalFolderCheck =
  | { readonly kind: "has-files" }
  | { readonly kind: "empty" }
  | { readonly kind: "unreadable"; readonly reason: string };

export async function checkLocalFolder(
  environmentId: EnvironmentId,
  path: string,
): Promise<LocalFolderCheck> {
  const m = await getMessages();
  const result = await withTimeout(
    executeAtomQuery(
      appAtomRegistry,
      projectEnvironment.listEntries({ environmentId, input: { cwd: path } }),
      { label: "Check folder for project", reportFailure: false, refresh: true },
    ),
    FOLDER_CHECK_TIMEOUT_MS,
    () => null,
  );
  if (result === null) {
    return { kind: "unreadable", reason: m(msg`That machine did not answer in time.`) };
  }
  if (result._tag === "Failure") {
    return {
      kind: "unreadable",
      reason: thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(msg`An error occurred.`),
    };
  }
  return result.value.entries.length === 0 ? { kind: "empty" } : { kind: "has-files" };
}

/**
 * Adds the folder as the machine's checkout of `owner`. A project without a git remote keeps an
 * explicit link to `owner`, since nothing else ties the two folders together.
 */
export async function linkLocalFolder(input: {
  readonly environmentId: EnvironmentId;
  readonly owner: EnvironmentProject;
  readonly path: string;
}): Promise<ScopedProjectRef> {
  const linkedProject =
    input.owner.repositoryIdentity == null
      ? scopeProjectRef(input.owner.environmentId, input.owner.id)
      : undefined;
  const existing = findProjectByPath(
    readProjects().filter((project) => project.environmentId === input.environmentId),
    input.path,
  );
  if (existing) {
    const result = await answerInTime(
      runAtomCommand(
        appAtomRegistry,
        projectEnvironment.update,
        {
          environmentId: input.environmentId,
          input: {
            projectId: existing.id,
            ...(linkedProject ? { linkedProject } : {}),
            ...(existing.archivedAt != null ? { archived: false } : {}),
          },
        },
        { label: "Link folder to project", reportFailure: false },
      ),
    );
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    return scopeProjectRef(input.environmentId, existing.id);
  }
  const projectId = newProjectId();
  const result = await answerInTime(
    runAtomCommand(
      appAtomRegistry,
      projectEnvironment.create,
      {
        environmentId: input.environmentId,
        input: {
          projectId,
          title: input.owner.title,
          workspaceRoot: input.path,
          createWorkspaceRootIfMissing: false,
          defaultModelSelection: null,
          ...(linkedProject ? { linkedProject } : {}),
        },
      },
      { label: "Add folder for project", reportFailure: false },
    ),
  );
  if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  return scopeProjectRef(input.environmentId, projectId);
}

/**
 * Whether a picked folder holds `owner`'s repository. "unknown" when its identity did not
 * resolve in time, which is also what a folder outside git looks like.
 */
export async function checkLinkedRepository(
  ref: ScopedProjectRef,
  owner: EnvironmentProject,
): Promise<"same" | "different" | "unknown"> {
  if (owner.repositoryIdentity == null) return "same";
  const expected = repositoryGroupingKeyOf(owner.repositoryIdentity);
  const atom = environmentProjects.projectAtom(ref);
  await waitForAtomValue({
    registry: appAtomRegistry,
    atom,
    predicate: (project) => project?.repositoryIdentity != null,
    timeoutMs: IDENTITY_CHECK_TIMEOUT_MS,
  });
  const identity = appAtomRegistry.get(atom)?.repositoryIdentity;
  if (identity == null) return "unknown";
  return repositoryGroupingKeyOf(identity) === expected ? "same" : "different";
}

/**
 * Clones `owner`'s repository onto the target machine. Its .env files come along only while the owner
 * is on; otherwise the new project shows that they were left behind.
 */
export async function cloneProjectHere(input: {
  readonly target: { readonly environmentId: EnvironmentId; readonly label: string };
  readonly owner: EnvironmentProject;
  readonly destinationPath: string;
}): Promise<ScopedProjectRef> {
  const m = await getMessages();
  const remoteUrl = projectCloneUrl(input.owner);
  if (!remoteUrl) throw new Error(m(msg`This project has no git remote to clone.`));
  const ownerEnvironment = readEnvironment(input.owner.environmentId);
  const ownerOn = ownerEnvironment?.connection.phase === "connected";
  const canList = ownerEnvironment?.serverConfig?.environment.capabilities.ignoredFileListing;
  let files: string[] = [];
  let filesLeftBehind: string | null = null;
  if (ownerOn && canList === true) {
    const listed = await withTimeout(
      executeAtomQuery(
        appAtomRegistry,
        projectEnvironment.listIgnoredFiles({
          environmentId: input.owner.environmentId,
          input: { cwd: input.owner.workspaceRoot },
        }),
        { label: "List files to copy", reportFailure: false, refresh: true },
      ),
      FOLDER_CHECK_TIMEOUT_MS,
      () => null,
    );
    if (listed === null) {
      filesLeftBehind = m(msg`That machine did not answer in time.`);
    } else if (listed._tag === "Success") {
      files = listed.value.files
        .filter((file) => file.byteLength <= COPYABLE_FILE_MAX_BYTES)
        .map((file) => file.path)
        .filter(isDefaultCopiedFile);
    } else {
      filesLeftBehind =
        thrownErrorMessage(squashAtomCommandFailure(listed), m) ?? m(msg`An error occurred.`);
    }
  } else {
    const machine = ownerEnvironment?.label ?? input.owner.environmentId;
    filesLeftBehind = ownerOn
      ? m(msg`${{ machine }} cannot list its local files. Copy the .env files by hand.`)
      : m(msg`${{ machine }} is off. Copy the .env files from it by hand when you can.`);
  }
  const projectId: ProjectId = await answerInTime(
    addProjectToMachine({
      source: { environmentId: input.owner.environmentId, cwd: input.owner.workspaceRoot },
      subdirectory: projectSubdirectory(
        input.owner.repositoryIdentity?.rootPath,
        input.owner.workspaceRoot,
      ),
      target: input.target,
      projectId: newProjectId(),
      title: input.owner.title,
      remoteUrl,
      destinationPath: input.destinationPath,
      files,
    }),
  );
  const ref = scopeProjectRef(input.target.environmentId, projectId);
  if (filesLeftBehind !== null) {
    noteProjectFilesNotCopied(ref, m(msg`The .env files were not copied`), [filesLeftBehind]);
  }
  return ref;
}

/** Moves an unsent draft onto the machine's new checkout, keeping what was typed. */
export async function moveDraftToLocalFolder(draftId: DraftId, ref: ScopedProjectRef) {
  // Without the project loaded the draft would point at nothing, so a slow PC is reported instead.
  await waitForProject(ref, FOLDER_CHECK_TIMEOUT_MS).catch(async () => {
    throw new Error((await getMessages())(msg`That machine did not answer in time.`));
  });
  useComposerDraftStore.getState().setDraftThreadContext(draftId, {
    projectRef: ref,
    environmentSelection: "manual",
    loadBalancedEnvironmentId: null,
  });
  seedDraftModelSelection(draftId, ref);
  setLocalFolderRequested(draftId, null);
}
