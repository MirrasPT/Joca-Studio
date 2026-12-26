import { foldSearchText } from "@t3tools/shared/path";
import type { ArchivedSnapshotEntry } from "@t3tools/client-runtime/state/threads";
import {
  scopeProject,
  scopeThreadShell,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
// JOCA: MULTI-PC
import {
  joinProjectsAcrossMachines,
  type ProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  foldSearchQuery,
  projectSearchPathTerm,
  rankSearchItems,
  scoreThreadSearch,
} from "@t3tools/shared/paletteSearch";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";

import { scopedProjectKey } from "../../lib/scopedEntities";
// JOCA: MULTI-PC
import { DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS } from "../../state/project-grouping.logic";
import { threadOpens } from "../../state/threadOpens";

export type ArchivedThreadSortOrder = "newest" | "oldest";

export interface ArchivedThreadGroup {
  readonly key: string;
  readonly project: EnvironmentProject;
  // JOCA: MULTI-PC — the same project on every machine; `project` is the group's root.
  readonly members: ReadonlyArray<EnvironmentProject>;
  // JOCA: MULTI-PC — any member archived.
  readonly archived: boolean;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}

// JOCA: MULTI-PC
const SCRATCH_GROUP_KEY = "archive:no-project";

function archiveTimestamp(thread: EnvironmentThreadShell): number {
  const timestamp = Date.parse(thread.archivedAt ?? thread.updatedAt);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

function matchesQuery(value: string | null, query: string): boolean {
  return value !== null && foldSearchText(value).includes(query);
}

export function buildArchivedThreadGroups(input: {
  readonly snapshots: ReadonlyArray<ArchivedSnapshotEntry>;
  readonly environmentLabels: Readonly<Record<string, string>>;
  readonly environmentId: EnvironmentId | null;
  readonly searchQuery: string;
  readonly sortOrder: ArchivedThreadSortOrder;
  // JOCA: MULTI-PC — how projects join across machines, as in the sidebar.
  readonly projectGroupingSettings?: ProjectGroupingSettings;
  // JOCA: MULTI-PC — the screen knows each machine's scratch folder; every «No project» joins one group.
  readonly isScratchProject?: (project: EnvironmentProject) => boolean;
}): ReadonlyArray<ArchivedThreadGroup> {
  const query = foldSearchText(input.searchQuery.trim());
  const foldedQuery = foldSearchQuery(input.searchQuery);
  const groups: ArchivedThreadGroup[] = [];

  // JOCA: MULTI-PC — one group per logical project with the chats of every machine, like the
  // desktop Archive (`joca/arquivo/ArquivoPage.tsx`), instead of one group per machine.
  const projects: EnvironmentProject[] = [];
  const threadsByProjectKey = new Map<string, EnvironmentThreadShell[]>();
  for (const entry of input.snapshots) {
    if (input.environmentId !== null && input.environmentId !== entry.environmentId) {
      continue;
    }
    for (const thread of entry.snapshot.threads) {
      if (thread.archivedAt === null) {
        continue;
      }
      const projectKey = scopedProjectKey(entry.environmentId, thread.projectId);
      const threads = threadsByProjectKey.get(projectKey) ?? [];
      threads.push(scopeThreadShell(entry.environmentId, thread));
      threadsByProjectKey.set(projectKey, threads);
    }
    for (const rawProject of entry.snapshot.projects) {
      projects.push(scopeProject(entry.environmentId, rawProject));
    }
  }
  const rootOf = joinProjectsAcrossMachines(
    projects,
    input.projectGroupingSettings ?? DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS,
  );
  const isScratch = input.isScratchProject ?? ((project) => project.isScratch === true);
  const membersByGroupKey = new Map<string, EnvironmentProject[]>();
  for (const project of projects) {
    const root = isScratch(project) ? null : (rootOf(project) ?? project);
    const groupKey =
      root === null ? SCRATCH_GROUP_KEY : scopedProjectKey(root.environmentId, root.id);
    const members = membersByGroupKey.get(groupKey) ?? [];
    members.push(project);
    membersByGroupKey.set(groupKey, members);
  }

  for (const [groupKey, members] of membersByGroupKey) {
    const first = members[0]!;
    const project = groupKey === SCRATCH_GROUP_KEY ? first : (rootOf(first) ?? first);
    const projectThreads = members.flatMap(
      (member) => threadsByProjectKey.get(scopedProjectKey(member.environmentId, member.id)) ?? [],
    );
    const archived = members.some((member) => member.archivedAt != null);
    const groupMatches =
      query.length === 0 ||
      members.some(
        (member) =>
          matchesQuery(member.title, query) ||
          matchesQuery(projectSearchPathTerm(member.workspaceRoot), query) ||
          matchesQuery(input.environmentLabels[member.environmentId] ?? null, query),
      );
    // Threads match as in every other thread search; the list keeps its own order.
    const matchingThreads = groupMatches
      ? projectThreads
      : rankSearchItems(projectThreads, (thread, options) =>
          scoreThreadSearch(foldedQuery, threadOpens.subject(thread, null), 0, {
            ...options,
            picks: false,
          }),
        ).map(({ item }) => item);

    // JOCA: ARQ (an archived project stays listed even without archived chats)
    if (matchingThreads.length === 0 && !(archived && groupMatches)) {
      continue;
    }

    const timestampOrder = input.sortOrder === "newest" ? Order.flip(Order.Number) : Order.Number;
    groups.push({
      key: groupKey,
      project,
      members,
      archived,
      threads: Arr.sort(
        matchingThreads,
        Order.mapInput(
          Order.Struct({ timestamp: timestampOrder, title: Order.String, id: Order.String }),
          (thread: EnvironmentThreadShell) => ({
            timestamp: archiveTimestamp(thread),
            title: thread.title,
            id: thread.id,
          }),
        ),
      ),
    });
  }

  const timestampOrder = input.sortOrder === "newest" ? Order.flip(Order.Number) : Order.Number;
  return Arr.sort(
    groups,
    Order.mapInput(
      Order.Struct({ timestamp: timestampOrder, title: Order.String, key: Order.String }),
      (group: ArchivedThreadGroup) => ({
        timestamp: group.threads[0]
          ? archiveTimestamp(group.threads[0])
          : // JOCA: ARQ
            Math.max(0, ...group.members.map((member) => Date.parse(member.archivedAt ?? "") || 0)),
        title: group.project.title,
        key: group.key,
      }),
    ),
  );
}
