// Joca Studio T3 — A1: barra no modo por pastas, com a ordem do JOCA OS (decisão do dono, 14 nov):
// soltos em cima (à espera do dono, depois a trabalhar, depois os outros); projetos na ordem do T3
// (`sidebarProjectSortOrder`), com os chats na `sidebarThreadSortOrder` (no fork, por omissão,
// projetos manuais e chats do mais antigo para o mais recente). Fora das pastas o T3 fica igual.

import { jocaFolders } from "@t3tools/client-runtime/state/joca-pastas";
import { sortThreads, type ThreadSortInput } from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentId } from "@t3tools/contracts";
import type { SidebarThreadSortOrder } from "@t3tools/contracts/settings";

import {
  sidebarThreadAttention,
  type SidebarListItem,
  type SidebarListMarker,
  type SidebarSection,
} from "../../components/Sidebar.logic";
import type { SidebarThreadSummary } from "../../types";

interface FolderGroup {
  readonly isScratch?: true;
  readonly archived: boolean;
  readonly memberProjectRefs: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: string;
  }>;
}

type FolderThread = Pick<
  SidebarThreadSummary,
  | "environmentId"
  | "projectId"
  | "id"
  | "createdAt"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "runtime"
  | "blockedOnThreadWait"
  // BARRA-CHATS: whether another chat opened it (with `delegatedFrom` and `source`, optional).
  | "lineage"
> &
  ThreadSortInput;

/**
 * No project folder first, then projects in T3's order; threads in `threadOrder`, loose ones by
 * attention (`jocaFolders`, shared with the phone's home). The bots that get here are those whose
 * chat is not listed, so each has its own row, after the chats. Open projects keep their folder
 * even when empty; archived ones only with threads.
 */
export function jocaSidebarFolders<TGroup extends FolderGroup, TThread extends FolderThread>(
  groups: readonly TGroup[],
  threads: readonly TThread[],
  keepEmpty: (group: TGroup) => boolean,
  threadOrder: SidebarThreadSortOrder,
): Array<{ group: TGroup; threads: TThread[] }> {
  return jocaFolders(groups, threads, {
    keepEmpty: (group) => group.isScratch === true || !group.archived || keepEmpty(group),
    attention: sidebarThreadAttention,
    // JOCA: ordenacao-sidebar — by creation the folders keep the JOCA OS order, oldest first.
    // BARRA-CHATS: with no `sort` the folders take the manual order (the same on the phone).
    sort:
      threadOrder === "manual"
        ? undefined
        : threadOrder === "created_at"
          ? oldestFirst
          : (list) => sortThreads(list, threadOrder, sidebarThreadAttention),
  }).map(({ group, threads: chats, botThreads }) => ({
    group,
    threads: [...chats, ...botThreads],
  }));
}

/**
 * An assistant's folder is no project in the sidebar, so a bot of its that became a chat sits with
 * the loose ones, even before the machine has a «No project».
 */
export function comSoltosDosAssistentes<TGroup extends FolderGroup>(
  groups: readonly TGroup[],
  dosAssistentes: readonly TGroup[],
): readonly TGroup[] {
  if (dosAssistentes.length === 0) return groups;
  const soltos = [...groups.filter((group) => group.isScratch === true), ...dosAssistentes];
  return [
    {
      ...soltos[0]!,
      isScratch: true,
      memberProjectRefs: soltos.flatMap((group) => group.memberProjectRefs),
    },
    ...groups.filter((group) => group.isScratch !== true),
  ];
}

function createdAtMs(thread: { readonly createdAt: string }): number {
  const parsed = Date.parse(thread.createdAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** Oldest first by creation; the id breaks ties, whatever order the threads arrive in. */
function oldestFirst<T extends { readonly createdAt: string; readonly id: string }>(
  threads: readonly T[],
): T[] {
  return [...threads].sort(
    (left, right) => createdAtMs(left) - createdAtMs(right) || left.id.localeCompare(right.id),
  );
}

/**
 * The folder sidebar has no Pinned, Snoozed or Settled sections: those threads keep their state in
 * the data and list in their own folder with the others, so nothing leaves the sidebar silently
 * (the server settles idle threads on its own after `sidebarAutoSettleAfterDays`).
 */
export function jocaSidebarPartition<
  TPartition extends {
    readonly pinnedThreads: readonly unknown[];
    readonly activeThreads: readonly unknown[];
    readonly snoozedThreads: readonly unknown[];
    readonly settledThreads: readonly unknown[];
  },
>(partition: TPartition, folders: boolean): TPartition {
  if (!folders) return partition;
  const { pinnedThreads, activeThreads, snoozedThreads, settledThreads } = partition;
  if (pinnedThreads.length + snoozedThreads.length + settledThreads.length === 0) return partition;
  return {
    ...partition,
    pinnedThreads: [],
    snoozedThreads: [],
    settledThreads: [],
    activeThreads: [...pinnedThreads, ...activeThreads, ...snoozedThreads, ...settledThreads],
  };
}

const HIDDEN_SHELF_HEADERS: ReadonlySet<SidebarListMarker> = new Set([
  "working-header",
  "snoozed-header",
  "settled-header",
]);

/**
 * The folder sidebar draws no Working, Snoozed or Settled shelf headers (`jocaSidebarPartition`
 * already moved those threads into their folders). The invisible drag markers stay, so the drag
 * code keeps the list shape it expects.
 */
export function jocaSidebarListItems(
  items: readonly SidebarListItem[],
  folders: boolean,
): readonly SidebarListItem[] {
  if (!folders) return items;
  return items.filter((item) =>
    item.kind === "thread" || item.kind === "group"
      ? item.section === "active" || item.section === "pinned"
      : !HIDDEN_SHELF_HEADERS.has(item.marker),
  );
}

/**
 * The folder sidebar has no Settled shelf, but the server leaves older settled threads out of the
 * shells and the T3 reads them only while that shelf is open. With folders the shelf counts as
 * open and reads every page (25 threads each, one after the other), so those threads list in their
 * folders like the rest instead of disappearing from the sidebar.
 */
export function jocaOlderSettledShelfInput(
  input: { readonly expanded: boolean; readonly visibleCount: number },
  folders: boolean,
): { readonly expanded: boolean; readonly visibleCount: number } {
  return folders ? { expanded: true, visibleCount: Number.POSITIVE_INFINITY } : input;
}

/**
 * Which rows an action sweep (dragging Settle, Un-settle or Wake over several rows) may reach.
 * The T3 compares list sections; in the folder sidebar every row sits in "active"
 * (`jocaSidebarPartition`), so the sweep compares the thread's own state instead: a sweep that
 * started on a settled row never un-settles an active one (that would pin it active for good).
 */
export function jocaSweepSection(
  key: string,
  sectionByKey: ReadonlyMap<string, SidebarSection>,
  state: {
    readonly settledKeys: ReadonlySet<string>;
    readonly snoozedKeys: ReadonlySet<string>;
    readonly pinned: (key: string) => boolean;
  },
  folders: boolean,
): SidebarSection | undefined {
  const section = sectionByKey.get(key);
  if (!folders || section === undefined) return section;
  if (state.settledKeys.has(key)) return "settled";
  if (state.snoozedKeys.has(key)) return "snoozed";
  return state.pinned(key) ? "pinned" : section;
}
