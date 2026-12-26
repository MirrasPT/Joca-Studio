import {
  AuthFilesystemReadScope,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  type AgentDirectoryGroup,
  findAgentReplyFile,
  needsWorkspaceBasenameLookup,
  pickCaseInsensitiveLinkMatch,
  pickProjectLinkMatch,
  pickWorkspaceLinkMatch,
  WORKSPACE_BASENAME_LOOKUP_LIMIT,
  workspaceLinkLookupQuery,
} from "@t3tools/client-runtime/workspace-basename-lookup";
import { resolveWorkspaceFilePath } from "@t3tools/shared/path";

import type { MarkdownFileLinkMeta } from "~/markdown-links";
import { readThreadShell, useProjects } from "~/state/entities";
import { filesystemEnvironment } from "~/state/filesystem";
import { projectEnvironment } from "~/state/projects";
import { readEnvironmentScope } from "~/state/session";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";

/**
 * Finds the file a chat link names when it is not where the link says: elsewhere in the thread's
 * folder, in another project, or where the agent and its delegates worked. Null keeps the link.
 */
export function useWorkspaceFileMatch(input: {
  readonly environmentId: EnvironmentId | null;
  readonly threadRef: ScopedThreadRef | undefined;
  readonly cwd: string | undefined;
  readonly agentDirectories?: (() => ReadonlyArray<AgentDirectoryGroup>) | undefined;
}) {
  const { environmentId, threadRef, cwd, agentDirectories } = input;
  const projects = useProjects();
  const searchProjectEntries = useAtomQueryRunner(projectEnvironment.searchEntries, {
    reportFailure: false,
  });
  const getFilesystemMetadata = useAtomQueryRunner(filesystemEnvironment.getMetadata, {
    reportFailure: false,
    refresh: true,
  });
  return async (
    fileLinkMeta: Pick<MarkdownFileLinkMeta, "workspaceLookupPath">,
  ): Promise<string | null> => {
    const workspaceRelativePath = fileLinkMeta.workspaceLookupPath;
    if (
      !workspaceRelativePath ||
      !cwd ||
      environmentId === null ||
      !readEnvironmentScope(environmentId, AuthFilesystemReadScope)
    ) {
      return null;
    }
    // A `./` path names its file exactly: never searched for, but an agent's folder can have it.
    const exactPath = workspaceRelativePath.replace(/^(?:\.[\\/]+)+/, "");
    if (workspaceLinkLookupQuery(exactPath, cwd) === null) return null;
    const basenameLookup = needsWorkspaceBasenameLookup(workspaceRelativePath);
    // Search can be truncated or still scanning, so it cannot rule out the literal
    // path. A path with a folder opens as written whenever it exists.
    if (!basenameLookup) {
      const metadata = await getFilesystemMetadata({
        environmentId,
        input: { paths: [resolveWorkspaceFilePath(exactPath, cwd)] },
      });
      if (metadata._tag !== "Success" || metadata.value.entries[0] !== null) return null;
    }
    const searchRoot = async (root: string) => {
      const rootQuery = workspaceLinkLookupQuery(workspaceRelativePath, root);
      if (rootQuery === null) return { root, entries: [] };
      const result = await searchProjectEntries({
        environmentId,
        input: {
          cwd: root,
          query: rootQuery,
          limit: WORKSPACE_BASENAME_LOOKUP_LIMIT,
          kind: "file",
        },
      });
      return { root, entries: result._tag === "Success" ? result.value.entries : [] };
    };
    const own = await searchRoot(cwd);
    const ownMatch = pickWorkspaceLinkMatch(workspaceRelativePath, cwd, own.entries);
    if (ownMatch !== null) return ownMatch;
    const threadProjectId = threadRef ? readThreadShell(threadRef)?.projectId : undefined;
    const otherRoots = projects.flatMap((project) =>
      project.environmentId === environmentId &&
      project.id !== threadProjectId &&
      project.workspaceRoot !== cwd
        ? [project.workspaceRoot]
        : [],
    );
    let projectSearches: ReadonlyArray<typeof own> = [];
    const caseInsensitiveMatch = () =>
      pickCaseInsensitiveLinkMatch(workspaceRelativePath, own, projectSearches);
    if (otherRoots.length === 0 && !agentDirectories) return caseInsensitiveMatch();
    // Another project's file never replaces a thread-local file the search missed.
    if (basenameLookup) {
      const metadata = await getFilesystemMetadata({
        environmentId,
        input: { paths: [resolveWorkspaceFilePath(workspaceRelativePath, cwd)] },
      });
      if (metadata._tag !== "Success" || metadata.value.entries[0] !== null) return null;
    }
    if (otherRoots.length > 0) {
      projectSearches = await Promise.all(otherRoots.map(searchRoot));
      const projectMatch = pickProjectLinkMatch(workspaceRelativePath, [own, ...projectSearches]);
      if (projectMatch !== null) return projectMatch;
    }
    if (!agentDirectories) return caseInsensitiveMatch();
    // An unresolved project lookup falls back to the agent's working directories.
    const groups = agentDirectories().map(
      (group) => () =>
        Promise.resolve()
          .then(group)
          .then(
            (roots) => roots.filter((root) => root !== cwd),
            () => [],
          ),
    );
    const literalFile = async (roots: ReadonlyArray<string>) => {
      const paths = roots.map((root) => resolveWorkspaceFilePath(exactPath, root));
      const metadata = await getFilesystemMetadata({ environmentId, input: { paths } });
      if (metadata._tag !== "Success") return null;
      return paths.find((_, index) => metadata.value.entries[index]?.kind === "file") ?? null;
    };
    return (
      (await findAgentReplyFile(workspaceRelativePath, groups, literalFile, searchRoot)) ??
      caseInsensitiveMatch()
    );
  };
}
