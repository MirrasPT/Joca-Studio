import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  filterVisibleThreadListThreads,
  searchThreadList,
} from "@t3tools/client-runtime/state/thread-list";
import { filterSearchableThreads } from "@t3tools/client-runtime/state/thread-search";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";

import { type SidebarListItem } from "../../components/Sidebar.logic";
import type { SidebarThreadSummary, ThreadSession } from "../../types";
import {
  comSoltosDosAssistentes,
  jocaSidebarFolders,
  jocaSidebarListItems,
  jocaSidebarPartition,
} from "./layout";

const environmentId = EnvironmentId.make("environment-local");

const folder = (
  projectKey: string,
  options: { readonly isScratch?: true; readonly archived?: boolean } = {},
) => ({
  projectKey,
  archived: options.archived ?? false,
  ...(options.isScratch ? { isScratch: options.isScratch } : {}),
  memberProjectRefs: [{ environmentId, projectId: ProjectId.make(projectKey) }],
});

type ThreadState = Pick<
  SidebarThreadSummary,
  | "runtime"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "blockedOnThreadWait"
>;

const runtime = (status: ThreadSession["status"]): ThreadSession => ({
  status,
  activeRunId: null,
  providerInstanceId: ProviderInstanceId.make("codex"),
  providerName: "Codex",
  lastError: null,
  updatedAt: "2026-11-14T09:00:00.000Z",
});

const quiet: ThreadState = {
  runtime: null,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  pendingSubagentRequest: null,
  pendingGuestMessageCount: 0,
  blockedOnThreadWait: false,
};

type ThreadExtra = Partial<ThreadState> & {
  readonly activeOrderKey?: string | null;
  readonly delegatedFrom?: {
    environmentId: EnvironmentId;
    threadId: ThreadId;
    title: string;
  } | null;
  readonly bot?: { promotedAt: string | null };
};

const thread = (id: string, projectKey: string, createdAt: string, state: ThreadExtra = {}) => ({
  ...quiet,
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
  ...state,
  id: ThreadId.make(id),
  environmentId,
  projectId: ProjectId.make(projectKey),
  title: id,
  createdAt,
  updatedAt: createdAt,
});

const launchedByAgent = { bot: { promotedAt: null } } as const;

const folderIds = (
  folders: ReadonlyArray<{
    readonly group: ReturnType<typeof folder>;
    readonly threads: ReadonlyArray<ReturnType<typeof thread>>;
  }>,
) =>
  folders.map((entry) => ({
    folder: entry.group.projectKey,
    threads: entry.threads.map((item) => item.id),
  }));

describe("jocaSidebarFolders", () => {
  // JOCA: ordenacao-sidebar
  it("lists project threads in the chosen order: by title, or waiting and working first", () => {
    const groups = [folder("app")];
    const threads = [
      thread("b-idle", "app", "2026-11-03T09:00:00.000Z"),
      thread("c-working", "app", "2026-11-01T09:00:00.000Z", { runtime: runtime("running") }),
      thread("a-waiting", "app", "2026-11-02T09:00:00.000Z", { hasPendingUserInput: true }),
    ];
    const order = (threadOrder: "alphabetical" | "working" | "updated_at") =>
      folderIds(jocaSidebarFolders(groups, threads, () => false, threadOrder))[0]?.threads;

    expect(order("alphabetical")).toEqual(["a-waiting", "b-idle", "c-working"]);
    expect(order("working")).toEqual(["a-waiting", "c-working", "b-idle"]);
    expect(order("updated_at")).toEqual(["b-idle", "a-waiting", "c-working"]);
  });

  it("puts the No project folder first and lists project threads oldest first by creation", () => {
    const groups = [folder("app"), folder("scratch", { isScratch: true }), folder("site")];
    // Input in last-activity order; the newest app thread wants the owner, which must not move it.
    const threads = [
      thread("app-old", "app", "2026-11-01T09:00:00.000Z"),
      thread("site-new", "site", "2026-11-10T09:00:00.000Z"),
      thread("loose-old", "scratch", "2026-11-02T09:00:00.000Z"),
      thread("app-new", "app", "2026-11-12T09:00:00.000Z", { hasPendingApprovals: true }),
      thread("loose-new", "scratch", "2026-11-13T09:00:00.000Z"),
      thread("app-mid", "app", "2026-11-05T09:00:00.000Z", { runtime: runtime("running") }),
    ];

    expect(folderIds(jocaSidebarFolders(groups, threads, () => false, "created_at"))).toEqual([
      { folder: "scratch", threads: ["loose-old", "loose-new"] },
      { folder: "app", threads: ["app-old", "app-mid", "app-new"] },
      { folder: "site", threads: ["site-new"] },
    ]);
  });

  it("lists a chat from an assistant's folder with the loose ones, with or without No project", () => {
    const threads = [
      thread("app", "app", "2026-11-01T09:00:00.000Z"),
      thread("loose", "scratch", "2026-11-02T09:00:00.000Z"),
      thread("from-ana", "ana", "2026-11-03T09:00:00.000Z", { hasPendingApprovals: true }),
    ];
    const listed = (groups: ReadonlyArray<ReturnType<typeof folder>>) =>
      jocaSidebarFolders(
        comSoltosDosAssistentes(groups, [folder("ana")]),
        threads,
        () => false,
        "created_at",
      ).map((entry) => [entry.group.isScratch === true, entry.threads.map((item) => item.id)]);

    expect(listed([folder("app"), folder("scratch", { isScratch: true })])).toEqual([
      [true, ["from-ana", "loose"]],
      [false, ["app"]],
    ]);
    expect(listed([folder("app")])).toEqual([
      [true, ["from-ana"]],
      [false, ["app"]],
    ]);
  });

  it("keeps T3's project order after the No project folder", () => {
    const groups = [folder("zeta"), folder("alpha"), folder("scratch", { isScratch: true })];

    expect(folderIds(jocaSidebarFolders(groups, [], () => false, "created_at"))).toEqual([
      { folder: "scratch", threads: [] },
      { folder: "zeta", threads: [] },
      { folder: "alpha", threads: [] },
    ]);
  });

  it("breaks creation ties by id, whatever order the threads arrive in", () => {
    const groups = [folder("app")];
    const sameTime = "2026-11-10T09:00:00.000Z";
    const threads = [
      thread("c", "app", "2026-11-11T09:00:00.000Z"),
      thread("b", "app", sameTime),
      thread("a", "app", sameTime),
    ];

    const forward = folderIds(jocaSidebarFolders(groups, threads, () => false, "created_at"));
    const reversed = folderIds(
      jocaSidebarFolders(groups, threads.toReversed(), () => false, "created_at"),
    );
    expect(forward).toEqual([{ folder: "app", threads: ["a", "b", "c"] }]);
    expect(reversed).toEqual(forward);
  });

  it("lists loose threads waiting on the owner, then working, then the rest, oldest first in each", () => {
    const groups = [folder("scratch", { isScratch: true })];
    const loose = [
      thread("ready", "scratch", "2026-11-01T09:00:00.000Z"),
      thread("running", "scratch", "2026-11-02T09:00:00.000Z", { runtime: runtime("running") }),
      thread("approval", "scratch", "2026-11-03T09:00:00.000Z", { hasPendingApprovals: true }),
      thread("failed", "scratch", "2026-11-04T09:00:00.000Z", { runtime: runtime("failed") }),
      thread("idle", "scratch", "2026-11-05T09:00:00.000Z", { runtime: runtime("idle") }),
      thread("input", "scratch", "2026-11-06T09:00:00.000Z", { hasPendingUserInput: true }),
      thread("preparing", "scratch", "2026-11-07T09:00:00.000Z", {
        runtime: runtime("preparing"),
      }),
      thread("guest", "scratch", "2026-11-08T09:00:00.000Z", { pendingGuestMessageCount: 1 }),
      thread("blocked", "scratch", "2026-11-09T09:00:00.000Z", {
        runtime: runtime("running"),
        blockedOnThreadWait: true,
      }),
      thread("completed", "scratch", "2026-11-10T09:00:00.000Z", {
        runtime: runtime("completed"),
      }),
      thread("subagent", "scratch", "2026-11-11T09:00:00.000Z", {
        pendingSubagentRequest: "user_input",
      }),
    ];
    // The fixtures cover every status the attention levels name.
    expect(loose.map((item) => resolveThreadListStatus(item))).toEqual([
      "ready",
      "working",
      "approval",
      "failed",
      "waiting",
      "input",
      "preparing",
      "request",
      "waiting",
      "ready",
      "input",
    ]);

    expect(
      folderIds(jocaSidebarFolders(groups, loose.toReversed(), () => false, "created_at")),
    ).toEqual([
      {
        folder: "scratch",
        threads: [
          "approval",
          "input",
          "guest",
          "subagent",
          "running",
          "idle",
          "preparing",
          "blocked",
          "ready",
          "failed",
          "completed",
        ],
      },
    ]);
  });

  // JOCA: BARRA-CHATS
  it("sorts by hand by the stored key, with a new chat on top", () => {
    const groups = [folder("app")];
    const threads = [
      thread("first", "app", "2026-11-01T09:00:00.000Z", { activeOrderKey: "b" }),
      thread("second", "app", "2026-11-02T09:00:00.000Z", { activeOrderKey: "a" }),
      thread("new", "app", "2026-11-20T09:00:00.000Z"),
    ];
    expect(folderIds(jocaSidebarFolders(groups, threads, () => false, "manual"))).toEqual([
      { folder: "app", threads: ["new", "second", "first"] },
    ]);
  });

  // JOCA: BARRA-CHATS
  it("lists the bots it gets, those whose chat is not listed, after the folder's chats", () => {
    const groups = [folder("app"), folder("scratch", { isScratch: true }), folder("site")];
    const threads = [
      thread("app-own", "app", "2026-11-01T09:00:00.000Z"),
      thread("app-delegated", "app", "2026-11-02T09:00:00.000Z", {
        ...launchedByAgent,
        delegatedFrom: {
          environmentId: EnvironmentId.make("pc"),
          threadId: ThreadId.make("parent-a"),
          title: "A",
        },
      }),
      thread("app-launched", "app", "2026-11-03T09:00:00.000Z", launchedByAgent),
      thread("loose-launched", "scratch", "2026-11-04T09:00:00.000Z", launchedByAgent),
      thread("site-bot-only", "site", "2026-11-05T09:00:00.000Z", {
        ...launchedByAgent,
        delegatedFrom: {
          environmentId: EnvironmentId.make("pc"),
          threadId: ThreadId.make("parent-b"),
          title: "B",
        },
      }),
    ];
    const folders = jocaSidebarFolders(groups, threads, () => false, "manual");

    expect(folderIds(folders)).toEqual([
      { folder: "scratch", threads: ["loose-launched"] },
      { folder: "app", threads: ["app-own", "app-launched", "app-delegated"] },
      { folder: "site", threads: ["site-bot-only"] },
    ]);
  });

  // JOCA: BARRA-CHATS
  it("search follows T3: finds launched bot chats, not delegated ones", () => {
    const searchable = (id: string, state: ThreadExtra = {}) => ({
      ...thread(id, "app", "2026-11-01T09:00:00.000Z", state),
      title: `Deploy ${id}`,
      archivedAt: null,
      branch: null,
      latestUserMessageAt: null,
      latestUserAuthoredMessageAt: null,
      opens: null,
    });
    const threads = [
      searchable("own"),
      searchable("delegated", {
        ...launchedByAgent,
        delegatedFrom: {
          environmentId: EnvironmentId.make("pc"),
          threadId: ThreadId.make("parent-a"),
          title: "A",
        },
      }),
      searchable("launched", launchedByAgent),
    ];
    // The folder still lists delegated chats; search leaves them out, as T3 does.
    const visible = filterVisibleThreadListThreads(threads);
    const { titleMatches } = searchThreadList(filterSearchableThreads(visible), "deploy");

    expect(folderIds(jocaSidebarFolders([folder("app")], visible, () => false, "manual"))).toEqual([
      { folder: "app", threads: ["own", "delegated", "launched"] },
    ]);
    expect(titleMatches.map((item) => item.id).toSorted()).toEqual(["launched", "own"]);
  });

  it("keeps an open project with no threads and drops an archived one", () => {
    const groups = [folder("open"), folder("archived", { archived: true }), folder("busy")];
    const threads = [thread("t1", "busy", "2026-11-10T09:00:00.000Z")];

    expect(folderIds(jocaSidebarFolders(groups, threads, () => false, "created_at"))).toEqual([
      { folder: "open", threads: [] },
      { folder: "busy", threads: ["t1"] },
    ]);
  });
});

describe("jocaSidebarPartition", () => {
  const pinned = thread("pinned-old", "app", "2026-11-01T09:00:00.000Z");
  const active = thread("active-mid", "app", "2026-11-05T09:00:00.000Z");
  const snoozed = thread("snoozed-new", "app", "2026-11-09T09:00:00.000Z");
  const settled = thread("settled-newest", "app", "2026-11-12T09:00:00.000Z");
  const partition = {
    pinnedThreads: [pinned],
    activeThreads: [active],
    workingThreads: [],
    snoozedThreads: [snoozed],
    settledThreads: [settled],
    snoozeNow: 42,
  };

  it("moves pinned, snoozed and settled threads into their folder and empties those sections", () => {
    const folders = jocaSidebarPartition(partition, true);

    expect(folders.pinnedThreads).toEqual([]);
    expect(folders.snoozedThreads).toEqual([]);
    expect(folders.settledThreads).toEqual([]);
    expect(folders.snoozeNow).toBe(42);
    // In the folder, state does not move a thread: creation order alone decides.
    expect(
      folderIds(
        jocaSidebarFolders([folder("app")], folders.activeThreads, () => false, "created_at"),
      ),
    ).toEqual([
      { folder: "app", threads: ["pinned-old", "active-mid", "snoozed-new", "settled-newest"] },
    ]);
  });

  it("leaves the T3 partition untouched outside folder mode", () => {
    expect(jocaSidebarPartition(partition, false)).toBe(partition);
  });
});

describe("jocaSidebarListItems", () => {
  const items: SidebarListItem[] = [
    { kind: "marker", marker: "pinned-header" },
    { kind: "thread", key: "pinned-1", section: "pinned" },
    { kind: "marker", marker: "pinned-divider" },
    { kind: "marker", marker: "active-placeholder" },
    { kind: "thread", key: "active-1", section: "active" },
    { kind: "marker", marker: "working-header" },
    { kind: "thread", key: "working-1", section: "working" },
    { kind: "marker", marker: "snoozed-header" },
    { kind: "thread", key: "snoozed-1", section: "snoozed" },
    { kind: "marker", marker: "settled-header" },
    { kind: "marker", marker: "settled-placeholder" },
    { kind: "thread", key: "settled-1", section: "settled" },
  ];

  it("drops the Working, Snoozed and Settled headers but keeps the drag markers", () => {
    expect(jocaSidebarListItems(items, true)).toEqual([
      { kind: "marker", marker: "pinned-header" },
      { kind: "thread", key: "pinned-1", section: "pinned" },
      { kind: "marker", marker: "pinned-divider" },
      { kind: "marker", marker: "active-placeholder" },
      { kind: "thread", key: "active-1", section: "active" },
      { kind: "marker", marker: "settled-placeholder" },
    ]);
  });

  it("leaves the T3 list untouched outside folder mode", () => {
    expect(jocaSidebarListItems(items, false)).toBe(items);
  });
});
