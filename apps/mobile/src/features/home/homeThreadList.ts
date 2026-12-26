// JOCA: ordenacao-sidebar
// JOCA: ordenacao-sidebar
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-list";
import { jocaAttentionRank } from "@t3tools/client-runtime/state/joca-pastas";
import {
  buildProjectGroups,
  pickableProjectGroups,
  resolveScratchProjectScopeKey,
} from "@t3tools/client-runtime/state/project-grouping";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  getThreadSortTimestamp,
  // JOCA: ordenacao-sidebar
  sortThreads,
  toSortableTimestamp,
} from "@t3tools/client-runtime/state/thread-sort";
import type {
  EnvironmentId,
  ScopedProjectRef,
  SidebarProjectGroupingMode,
  SidebarProjectSortOrder,
  // JOCA: ordenacao-sidebar
  SidebarThreadSortOrder,
} from "@t3tools/contracts";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import { mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import { scopedProjectKey } from "../../lib/scopedEntities";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";

// JOCA: ordenacao-sidebar — the T3 moved this list to @t3tools/client-runtime/state/home-project-scopes
// (for mobile-nitro); the Android app keeps its own copy, with the desktop's sort orders.
export { homeProjectIconFallbacksByKey } from "@t3tools/client-runtime/state/home-project-scopes";

// JOCA: ordenacao-sidebar — the phone offers the desktop's orders (`SortMenu.tsx`).
export type HomeProjectSortOrder = SidebarProjectSortOrder;
/** Newest first, whatever the desktop starts with: the phone does not know the order made there by hand. */
export const HOME_PROJECT_SORT_ORDER: HomeProjectSortOrder = "updated_at";
// JOCA: ordenacao-sidebar
export type HomeThreadSortOrder = SidebarThreadSortOrder;

/** JOCA: ordenacao-sidebar — the desktop's `sidebarThreadAttention`: waiting on the owner 2, working 1. */
export function homeThreadAttention(thread: EnvironmentThreadShell): number {
  return jocaAttentionRank(resolveThreadListStatus(thread));
}

/**
 * JOCA: ordenacao-sidebar — a folder's chats in `order`, as `jocaSidebarFolders` sorts them on
 * desktop (apps/web/src/joca/sidebar/layout.ts): undefined for "manual", so `jocaFolders` keeps
 * the stored order (`activeOrderKey`, the same on every device); by creation oldest first;
 * otherwise `sortThreads`, with "working" by attention.
 */
export function homeThreadSort<T>(
  order: HomeThreadSortOrder,
  shellOf: (item: T) => EnvironmentThreadShell,
): ((items: readonly T[]) => T[]) | undefined {
  if (order === "manual") return undefined;
  return (items) => {
    const itemByShell = new Map(items.map((item) => [shellOf(item), item] as const));
    const shells = [...itemByShell.keys()];
    const sorted =
      order === "created_at"
        ? shells.sort(
            (left, right) =>
              (toSortableTimestamp(left.createdAt) ?? 0) -
                (toSortableTimestamp(right.createdAt) ?? 0) || left.id.localeCompare(right.id),
          )
        : sortThreads(shells, order, homeThreadAttention);
    return sorted.map((shell) => itemByShell.get(shell)!);
  };
}

export interface HomeProjectScope {
  readonly key: string;
  readonly title: string;
  readonly representative: EnvironmentProject;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly projectRefs: ReadonlyArray<ScopedProjectRef>;
  readonly pinned: boolean;
  readonly archived: boolean;
}

function getProjectSortTimestamp(
  project: EnvironmentProject,
  sortOrder: HomeProjectSortOrder,
): number {
  return sortOrder === "created_at"
    ? (toSortableTimestamp(project.createdAt) ?? Number.NEGATIVE_INFINITY)
    : (toSortableTimestamp(project.updatedAt) ??
        toSortableTimestamp(project.createdAt) ??
        Number.NEGATIVE_INFINITY);
}

export function buildHomeProjectScopes(
  input: {
    readonly projects: ReadonlyArray<EnvironmentProject>;
    readonly environmentId: EnvironmentId | null;
    readonly projectGroupingMode: SidebarProjectGroupingMode;
  },
  resolve: MessageResolver = mSource,
): ReadonlyArray<HomeProjectScope> {
  const projects = input.projects.filter(
    (project) => input.environmentId === null || project.environmentId === input.environmentId,
  );
  return buildProjectGroups(
    {
      projects,
      groupScratchProjects: true,
      settings: {
        sidebarProjectGroupingMode: input.projectGroupingMode,
        sidebarProjectGroupingOverrides: {},
      },
    },
    resolve,
  ).map((group) => {
    return {
      key: group.key,
      title: group.label,
      representative: group.representative,
      projects: group.members.map((member) => member.project),
      projectRefs: group.memberProjectRefs,
      pinned: group.pinned,
      archived: group.archived,
    };
  });
}

/** The scope the thread list's project filter shows; an archived or unknown key shows all projects. */
export function resolveHomeProjectFilterScope(
  scopes: ReadonlyArray<HomeProjectScope>,
  projects: ReadonlyArray<EnvironmentProject>,
  options: {
    readonly selectedProjectKey: string | null;
    readonly projectGroupingMode: SidebarProjectGroupingMode;
  },
): HomeProjectScope | null {
  // A legacy per-environment scratch key resolves here; the stored value is only
  // rewritten when the user picks a filter.
  const key = resolveScratchProjectScopeKey(options.selectedProjectKey, projects, {
    sidebarProjectGroupingMode: options.projectGroupingMode,
    sidebarProjectGroupingOverrides: {},
  });
  return pickableProjectGroups(scopes).find((scope) => scope.key === key) ?? null;
}

export function findHomeProjectScope(
  scopes: ReadonlyArray<HomeProjectScope>,
  key: string | null,
): HomeProjectScope | null {
  if (key === null) {
    return null;
  }
  return (
    scopes.find((scope) => scope.key === key) ??
    scopes.find((scope) =>
      scope.projectRefs.some(
        (projectRef) => scopedProjectKey(projectRef.environmentId, projectRef.projectId) === key,
      ),
    ) ??
    null
  );
}

export function sortHomeProjectScopes(input: {
  readonly scopes: ReadonlyArray<HomeProjectScope>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly projectSortOrder: HomeProjectSortOrder;
}): ReadonlyArray<HomeProjectScope> {
  // JOCA: ordenacao-sidebar — the desktop keeps its manual project order in its own browser
  // storage (`uiStateStore.projectOrder`), out of the phone's reach: the scopes keep their order.
  if (input.projectSortOrder === "manual") return input.scopes;
  // JOCA: ordenacao-sidebar
  if (input.projectSortOrder === "alphabetical") {
    return Arr.sort(
      input.scopes,
      Order.mapInput(
        Order.Struct({ title: Order.String, key: Order.String }),
        (scope: HomeProjectScope) => ({ title: scope.title, key: scope.key }),
      ),
    );
  }
  const scopeKeyByProjectRef = new Map(
    input.scopes.flatMap((scope) =>
      scope.projectRefs.map(
        (projectRef) =>
          [scopedProjectKey(projectRef.environmentId, projectRef.projectId), scope.key] as const,
      ),
    ),
  );
  const latestActivityByScope = new Map<string, number>();
  // JOCA: ordenacao-sidebar — "working": the scope's most urgent thread first.
  const attentionByScope = new Map<string, number>();
  const recordActivity = (scopeKey: string | undefined, timestamp: number) => {
    if (!scopeKey || !Number.isFinite(timestamp)) return;
    latestActivityByScope.set(
      scopeKey,
      Math.max(latestActivityByScope.get(scopeKey) ?? Number.NEGATIVE_INFINITY, timestamp),
    );
  };

  for (const thread of input.threads) {
    if (thread.archivedAt !== null) continue;
    const scopeKey = scopeKeyByProjectRef.get(
      scopedProjectKey(thread.environmentId, thread.projectId),
    );
    recordActivity(scopeKey, getThreadSortTimestamp(thread, input.projectSortOrder));
    // JOCA: ordenacao-sidebar
    if (scopeKey && input.projectSortOrder === "working") {
      attentionByScope.set(
        scopeKey,
        Math.max(attentionByScope.get(scopeKey) ?? 0, homeThreadAttention(thread)),
      );
    }
  }
  for (const pendingTask of input.pendingTasks) {
    recordActivity(
      scopeKeyByProjectRef.get(scopedProjectKey(pendingTask.environmentId, pendingTask.projectId)),
      Date.parse(pendingTask.createdAt),
    );
  }

  return Arr.sort(
    input.scopes,
    Order.mapInput(
      Order.Struct({
        // JOCA: ordenacao-sidebar
        attention: Order.flip(Order.Number),
        timestamp: Order.flip(Order.Number),
        title: Order.String,
        key: Order.String,
      }),
      (scope: HomeProjectScope) => ({
        // JOCA: ordenacao-sidebar
        attention: attentionByScope.get(scope.key) ?? 0,
        timestamp:
          latestActivityByScope.get(scope.key) ??
          Math.max(
            ...scope.projects.map((project) =>
              getProjectSortTimestamp(project, input.projectSortOrder),
            ),
          ),
        title: scope.title,
        key: scope.key,
      }),
    ),
  );
}
