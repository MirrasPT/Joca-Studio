// Joca Studio — Início do telemóvel como a barra do computador (M-INICIO): por enviar, soltos e
// pastas, na ordem do computador (`jocaFolders`); sem prateleiras. BARRA-CHATS: chats na ordem manual
// (mover só dentro da pasta). Os chats das rotinas ficam num grupo no fim.

import {
  buildThreadListItems,
  buildThreadListRowItems,
  resolveThreadListStatus,
  threadListRowsAreEqual,
  type ThreadListThreadRow,
} from "@t3tools/client-runtime/state/thread-list";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import {
  jocaAttentionRank,
  jocaChaveDoChat,
  jocaFolders,
  jocaPlanoNaPasta,
} from "@t3tools/client-runtime/state/joca-pastas";

import {
  homeThreadSort,
  type HomeProjectScope,
  type HomeThreadSortOrder,
} from "../../features/home/homeThreadList";
import type { ThreadListRowItem } from "../../features/threads/threadList";
import type { MessageResolver } from "../../i18n/messages";
import type { GrupoDasRotinas } from "./rotinas";

export interface JocaPastaListItem {
  readonly type: "joca-pasta";
  readonly key: string;
  readonly scopeKey: string;
  readonly title: string;
  /** The No project section: always open, its button starts a loose chat. */
  readonly loose: boolean;
  readonly count: number;
  readonly expanded: boolean;
  /** Highest attention among the folder's threads (2 waiting on the owner, 1 working). */
  readonly attention: number;
  /** Shows the favicon and receives a new chat; null for a loose section with no scratch project yet. */
  readonly project: EnvironmentProject | null;
  /** Every project of the group, machines that are off included: archiving takes them all. */
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly archived: boolean;
}

/** The chats of the assistants' routines, together after everything else. */
export interface JocaRotinasListItem {
  readonly type: "joca-rotinas";
  readonly key: "joca-rotinas";
  readonly total: number;
  /** Chats waiting for the person's answer. */
  readonly waiting: number;
  readonly expanded: boolean;
}

/** A machine that came out of a backup says so, and offers to go on, above the chats. */
export interface JocaAvisoDaCopiaListItem {
  readonly type: "joca-aviso-copia";
  readonly key: string;
  readonly environmentId: EnvironmentId;
}

/** M-INICIO: visual separator between loose chats at the top and the project folders below. */
export interface JocaSeparadorProjetosListItem {
  readonly type: "joca-separador-projetos";
  readonly key: "joca-separador-projetos";
}

export type JocaInicioListItem =
  | JocaAvisoDaCopiaListItem
  | ThreadListRowItem
  | JocaPastaListItem
  | JocaRotinasListItem
  | JocaSeparadorProjetosListItem;

/** One notice per restored machine. A search lists only what it found, so it has none. */
export function itensDoAvisoDaCopia(
  restauradas: ReadonlyArray<EnvironmentId>,
  searching: boolean,
): Array<JocaAvisoDaCopiaListItem> {
  if (searching) return [];
  return restauradas.map((environmentId) => ({
    type: "joca-aviso-copia",
    key: `joca-aviso-copia:${environmentId}`,
    environmentId,
  }));
}

export function jocaInicioItems(input: {
  /** Machines still stopped because they came out of a backup. */
  readonly restauradas: ReadonlyArray<EnvironmentId>;
  /** The T3 rows, built with every shelf open. */
  readonly items: ReadonlyArray<ThreadListRowItem>;
  /** Project scopes in folder order; the scratch scope is the loose section. */
  readonly scopes: ReadonlyArray<HomeProjectScope>;
  readonly openKeys: ReadonlySet<string>;
  /** A search lists only folders with matches, all open. */
  readonly searching: boolean;
  /** Show the No project section even with no loose chats (a machine can start one). */
  readonly looseAvailable: boolean;
  /** `<environmentId>:<threadId>` of the routines' chats, which leave the folders for their group. */
  readonly rotinas: ReadonlySet<string>;
  readonly grupoDasRotinas: GrupoDasRotinas;
  /** Machines that take a reorder now (`activeReorderEnvironmentIds`). */
  readonly reordenaveis: ReadonlySet<string>;
  // JOCA: ordenacao-sidebar — the folders' chat order; "manual" (the default) keeps the stored one.
  readonly threadSortOrder?: HomeThreadSortOrder | undefined;
}): JocaInicioListItem[] {
  const pending = input.items.filter((item) => item.type === "list-pending");
  const chats = input.items.filter((item) => item.type === "list-thread");
  const eDeRotina = (row: ThreadListThreadRow) =>
    input.rotinas.has(jocaChaveDoChat(row.item.thread));
  const rows = chats.filter((row) => !eDeRotina(row));
  const groups = input.scopes.map((scope) => ({
    scope,
    isScratch: scope.representative.isScratch === true,
    memberProjectRefs: scope.projectRefs,
  }));
  const folders = jocaFolders(
    groups,
    rows.map((row) => ({
      row,
      id: row.item.thread.id,
      environmentId: row.item.thread.environmentId,
      projectId: row.item.thread.projectId,
      createdAt: row.item.thread.createdAt,
      unsettledAt: row.item.thread.unsettledAt,
      activeOrderKey: row.item.thread.activeOrderKey,
      lineage: row.item.thread.lineage,
      bot: row.item.thread.bot,
    })),
    {
      keepEmpty: (group) => !input.searching && !group.scope.archived,
      attention: (thread) => jocaAttentionRank(resolveThreadListStatus(thread.row.item.thread)),
      sort: homeThreadSort(input.threadSortOrder ?? "manual", (thread) => thread.row.item.thread),
    },
  );
  const placed = new Set(
    folders.flatMap((folder) =>
      [...folder.threads, ...folder.botThreads].map((thread) => thread.row),
    ),
  );
  // A thread whose project is not loaded has no folder; it lists with the loose ones, never hidden.
  const orphans = rows.filter((row) => !placed.has(row));
  const looseFolder = folders.find((folder) => folder.group.isScratch);
  const loose = [
    ...movable(looseFolder?.threads ?? [], input),
    ...orphans.map((row) => fixed(row)),
  ];
  const result: JocaInicioListItem[] = [
    ...itensDoAvisoDaCopia(input.restauradas, input.searching),
    ...pending,
  ];
  // Loose chats sit directly at the top (level 0) without a "No project" folder header.
  result.push(...loose);
  const projectFolders = folders.filter((folder) => !folder.group.isScratch);
  if (loose.length > 0 && projectFolders.length > 0) {
    result.push({ type: "joca-separador-projetos", key: "joca-separador-projetos" });
  }
  for (const folder of projectFolders) {
    const scope = folder.group.scope;
    const expanded = input.searching || input.openKeys.has(scope.key);
    const threads = expanded ? movable(folder.threads, input) : [];
    result.push({
      type: "joca-pasta",
      key: `joca-pasta:${scope.key}`,
      scopeKey: scope.key,
      title: scope.title,
      loose: false,
      count: folder.threads.length,
      expanded,
      attention: maxAttention(folder.threads.map((thread) => thread.row)),
      project: scope.representative,
      projects: scope.projects,
      archived: scope.archived,
    });
    result.push(...threads);
  }
  result.push(...grupoDasRotinas(chats.filter(eDeRotina), input));
  // Same divider rule as the T3 list: a row draws one only when another row follows it.
  return result.map((entry, index) => {
    if (entry.type !== "list-thread" && entry.type !== "list-pending") return entry;
    const next = result[index + 1];
    const showTrailingDivider =
      next?.type === "list-thread" || (next?.type === "list-pending" && !next.showPendingDivider);
    return showTrailingDivider === entry.showTrailingDivider
      ? entry
      : { ...entry, showTrailingDivider };
  });
}

/** A row that does not move by hand (routines' chats, threads with no folder). */
function fixed(row: ThreadListThreadRow): ThreadListThreadRow {
  return row.canMoveUp || row.canMoveDown ? { ...row, canMoveUp: false, canMoveDown: false } : row;
}

/** A folder's normal chats, with Move up/down planned inside the folder (none while searching). */
function movable(
  threads: ReadonlyArray<{
    readonly row: ThreadListThreadRow;
    readonly environmentId: string;
    readonly id: string;
    readonly createdAt: string;
    readonly unsettledAt?: string | null | undefined;
    readonly activeOrderKey?: string | null | undefined;
  }>,
  input: {
    readonly searching: boolean;
    readonly reordenaveis: ReadonlySet<string>;
    readonly threadSortOrder?: HomeThreadSortOrder | undefined;
  },
): ThreadListThreadRow[] {
  const gravaveis = new Set(
    threads.filter((thread) => input.reordenaveis.has(thread.environmentId)).map(jocaChaveDoChat),
  );
  return threads.map((thread) => {
    const pode = (destino: "up" | "down") =>
      !input.searching &&
      // JOCA: ordenacao-sidebar — moving by hand only shows in the manual order.
      (input.threadSortOrder ?? "manual") === "manual" &&
      gravaveis.has(jocaChaveDoChat(thread)) &&
      jocaPlanoNaPasta({
        ordenados: threads,
        movido: jocaChaveDoChat(thread),
        destino,
        gravaveis,
      }) !== null;
    const canMoveUp = pode("up");
    const canMoveDown = pode("down");
    return canMoveUp === thread.row.canMoveUp && canMoveDown === thread.row.canMoveDown
      ? thread.row
      : { ...thread.row, canMoveUp, canMoveDown };
  });
}

/** The routines' group, newest first; nothing when there are none or the person hid it. */
function grupoDasRotinas(
  rows: ReadonlyArray<ThreadListThreadRow>,
  input: { readonly searching: boolean; readonly grupoDasRotinas: GrupoDasRotinas },
): Array<JocaRotinasListItem | ThreadListThreadRow> {
  if (rows.length === 0 || (input.grupoDasRotinas === "hidden" && !input.searching)) return [];
  const expanded = input.searching || input.grupoDasRotinas === "open";
  return [
    {
      type: "joca-rotinas",
      key: "joca-rotinas",
      total: rows.length,
      waiting: rows.filter(
        (row) => jocaAttentionRank(resolveThreadListStatus(row.item.thread)) === 2,
      ).length,
      expanded,
    },
    ...(expanded
      ? [...rows]
          .sort((a, b) => b.item.thread.createdAt.localeCompare(a.item.thread.createdAt))
          .map(fixed)
      : []),
  ];
}

/** The same group for a list that keeps the T3's shelves, whatever shelf each chat would be in. */
export function grupoDasRotinasDosChats(input: {
  readonly rotinas: ReadonlyArray<EnvironmentThreadShell>;
  readonly grupoDasRotinas: GrupoDasRotinas;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }> | null;
  readonly now: string;
  readonly resolve: MessageResolver;
}): Array<JocaRotinasListItem | ThreadListThreadRow> {
  if (input.rotinas.length === 0) return [];
  const abertas = { settledShelfExpanded: true, snoozedShelfExpanded: true };
  const layout = buildThreadListItems({
    threads: input.rotinas,
    environmentId: input.environmentId,
    projectRefs: input.projectRefs,
    searchQuery: "",
    now: input.now,
    workingShelfEnabled: false,
    ...abertas,
  });
  const rows = buildThreadListRowItems({
    ...layout,
    pendingTasks: [],
    ...abertas,
    resolve: input.resolve,
  }).filter((item) => item.type === "list-thread");
  return grupoDasRotinas(rows, { searching: false, grupoDasRotinas: input.grupoDasRotinas });
}

function maxAttention(rows: ReadonlyArray<ThreadListThreadRow>): number {
  return rows.reduce(
    (highest, row) =>
      Math.max(highest, jocaAttentionRank(resolveThreadListStatus(row.item.thread))),
    0,
  );
}

export function jocaInicioItemsAreEqual(
  previous: JocaInicioListItem,
  item: JocaInicioListItem,
): boolean {
  if (item.type === "joca-aviso-copia" || previous.type === "joca-aviso-copia") {
    return item.type === previous.type && item.key === previous.key;
  }
  if (item.type === "joca-separador-projetos" || previous.type === "joca-separador-projetos") {
    return item.type === previous.type && item.key === previous.key;
  }
  if (item.type === "joca-rotinas" || previous.type === "joca-rotinas") {
    return (
      item.type === "joca-rotinas" &&
      previous.type === "joca-rotinas" &&
      previous.expanded === item.expanded &&
      previous.total === item.total &&
      previous.waiting === item.waiting
    );
  }
  if (item.type !== "joca-pasta" || previous.type !== "joca-pasta") {
    return (
      item.type !== "joca-pasta" &&
      previous.type !== "joca-pasta" &&
      threadListRowsAreEqual(previous, item)
    );
  }
  return (
    previous.key === item.key &&
    previous.title === item.title &&
    previous.count === item.count &&
    previous.expanded === item.expanded &&
    previous.attention === item.attention &&
    previous.project === item.project &&
    previous.archived === item.archived &&
    previous.projects.length === item.projects.length &&
    previous.projects.every((project, index) => project === item.projects[index])
  );
}
