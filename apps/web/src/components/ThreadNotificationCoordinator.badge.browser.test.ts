import type { AnyRouter } from "@tanstack/react-router";
import { EnvironmentId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { fakeTimers, stubGlobal } from "../../test/render";
import { criarToque, INTERVALO_ENTRE_TOQUES_MS } from "@t3tools/shared/jocaAvisos";
import { RELEASED_COMPLETION_GRACE_MS } from "./ThreadNotificationCoordinator.logic";

const state = vi.hoisted(() => ({
  mode: "notifications",
  inApp: false,
  onlyWhenNeeded: false,
  toast: vi.fn(),
  closeToast: vi.fn(),
  shells: null as unknown as { set: (id: string, value: unknown) => void },
  navigate: vi.fn(),
  sound: vi.fn(),
  unlock: vi.fn(),
  badge: vi.fn(),
  settingsListeners: new Set<() => void>(),
  podeTocar: (() => true) as () => boolean,
  /** The muted assistants. */
  calados: new Set<string>(),
  /** The clock of the sound limit. */
  agora: 0,
}));
// JOCA: ROT — what is muted, set by the test.
vi.mock(import("../joca/avisos/calados"), () => ({
  chatCalado: (_project: unknown, acabou: boolean, assistantId?: string) =>
    acabou && assistantId !== undefined && state.calados.has(assistantId),
}));
// One sound limit per window: each test starts its own, or an earlier one would silence it.
vi.mock(import("../joca/avisos/toque"), () => ({ podeTocar: () => state.podeTocar() }));
vi.mock(import("./ui/toast"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    toastManager: {
      ...actual.toastManager,
      add: state.toast as never,
      close: state.closeToast as never,
    },
  };
});
vi.mock(import("../state/shell"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentShell: {
      ...actual.environmentShell,
      stateValueAtom: ((id: string) => shellAtom(id)) as never,
    },
  };
});
vi.mock(import("../state/presentation"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentSummaries: {
      ...actual.environmentSummaries,
      // Read lazily: the factory runs before this module's own bindings exist.
      get environmentIdsAtom() {
        return environmentIdsAtom as never;
      },
    },
  };
});
vi.mock(import("../state/threads"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentThreadShells: {
      ...actual.environmentThreadShells,
      pendingSubagentRequestsAtom: (() => noRequestsAtom) as never,
      get delegatedUnderParentAtom() {
        return noDelegatedAtom as never;
      },
    },
  };
});
vi.mock(import("../state/projects"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentProjects: {
      ...actual.environmentProjects,
      get projectsAtom() {
        return projectsAtom as never;
      },
    },
  };
});
// JOCA: ROT — the server's notices and which servers make them, both set by the test.
vi.mock(import("../joca/avisos/chatsFontes"), () => ({
  avisosDosChatsAtom: Atom.make<ReadonlyArray<unknown> | null>(null) as never,
  servidoresQueAvisamAtom: Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
    Atom.keepAlive,
  ) as never,
}));
vi.mock(import("../hooks/useSettings"), async (original) => ({
  ...(await original()),
  subscribeClientSettings: ((listener: () => void) => {
    state.settingsListeners.add(listener);
    return () => state.settingsListeners.delete(listener);
  }) as never,
  getClientSettings: (() => ({
    notificationMode: state.mode,
    inAppNotificationsEnabled: state.inApp,
    notificationsOnlyWhenNeeded: state.onlyWhenNeeded,
    sidebarProjectGroupingMode: "repository",
    sidebarProjectGroupingOverrides: {},
  })) as never,
}));
vi.mock(import("../threadNotifications"), async (original) => ({
  ...(await original()),
  playNotificationSound: state.sound,
  unlockNotificationAudio: state.unlock,
  setNotificationBadge: state.badge,
}));

import { avisosDosChatsAtom, servidoresQueAvisamAtom } from "../joca/avisos/chatsFontes";
import { useUiStateStore } from "../uiStateStore";
import { startThreadNotifications } from "./ThreadNotificationCoordinator";

let registry: AtomRegistry.AtomRegistry;
const shellAtom = Atom.family((_id: string) => Atom.make<unknown>(null));
const environmentIdsAtom = Atom.make<ReadonlyArray<string>>([]);
const noRequestsAtom = Atom.make<ReadonlyMap<string, "approval" | "user_input">>(new Map());
const noDelegatedAtom = Atom.make<ReadonlySet<string>>(new Set<string>());
const projectsAtom = Atom.make(
  ["project", "other"].map((id) => ({
    id,
    environmentId: "one",
    title: id,
    workspaceRoot: `/repo/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-09-13T07:00:00.000Z",
    updatedAt: "2026-09-13T07:00:00.000Z",
    scripts: [],
  })),
);
state.shells = { set: (id, value) => registry.set(shellAtom(id), value) };

class TestNotification extends EventTarget {
  static permission = "granted";
  static sent: TestNotification[] = [];
  close = vi.fn();
  get tag() {
    return this.options.tag ?? "";
  }
  constructor(
    readonly title: string,
    readonly options: NotificationOptions,
  ) {
    super();
    TestNotification.sent.push(this);
  }
}

const thread = {
  id: "thread",
  title: "Test thread",
  archivedAt: null as string | null,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  pendingRequestId: "request-1",
  session: null as { status: string } | null,
  latestTurn: { turnId: "turn", state: "running", completedAt: null as string | null },
  bot: undefined as { promotedAt: string | null } | undefined,
};
let focused = false;
let visibility = "visible";

const SHELL_NOW = DateTime.makeUnsafe("2026-09-13T07:00:00.000Z");

function toV2ThreadShell(input: typeof thread) {
  const latestTurn = input.latestTurn;
  return {
    id: input.id,
    projectId: "project",
    title: input.title,
    bot: input.bot,
    providerInstanceId: "codex",
    modelSelection: { instanceId: "codex", model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: {
      rootThreadId: input.id,
      parentThreadId: null,
      relationshipToParent: null,
    },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    latestRunId: latestTurn.turnId,
    activeRunId: null,
    status:
      latestTurn.state === "completed"
        ? "completed"
        : latestTurn.state === "error" || input.session?.status === "error"
          ? "failed"
          : "running",
    pendingRuntimeRequest: input.hasPendingUserInput
      ? { id: input.pendingRequestId, kind: "user_input", createdAt: SHELL_NOW }
      : input.hasPendingApprovals
        ? { id: input.pendingRequestId, kind: "command", createdAt: SHELL_NOW }
        : null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: SHELL_NOW,
    updatedAt: SHELL_NOW,
    latestRunRequestedAt: SHELL_NOW,
    latestRunStartedAt: SHELL_NOW,
    latestRunCompletedAt: latestTurn.completedAt
      ? DateTime.makeUnsafe(latestTurn.completedAt)
      : undefined,
    archivedAt: input.archivedAt ? DateTime.makeUnsafe(input.archivedAt) : null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
}

function shell(overrides: Partial<typeof thread> = {}, ...others: Partial<typeof thread>[]) {
  return {
    status: "live",
    snapshot: Option.some({
      threads: [overrides, ...others].map((override) =>
        toV2ThreadShell({ ...thread, ...override }),
      ),
    }),
  };
}
// The mocked modules read `state` and the focus flags, so every test resets them before
// starting the service.
function setup() {
  vi.clearAllMocks();
  localStorage.removeItem("joca:avisos-chats-mostrados");
  const stack = new AsyncDisposableStack();
  registry = AtomRegistry.make();
  const testRegistry = registry;
  stack.defer(() => testRegistry.dispose());
  state.mode = "notifications";
  state.inApp = false;
  state.onlyWhenNeeded = false;
  state.settingsListeners.clear();
  state.calados = new Set();
  state.agora = 0;
  state.podeTocar = criarToque(() => state.agora);
  useUiStateStore.setState({ sidebarProjectScopeKeys: [] });
  stack.defer(() => useUiStateStore.setState({ sidebarProjectScopeKeys: [] }));
  registry.set(environmentIdsAtom, ["one", "two"]);
  registry.set(noRequestsAtom, new Map());
  state.shells.set("one", shell());
  state.shells.set("two", shell());
  focused = false;
  visibility = "visible";
  TestNotification.permission = "granted";
  TestNotification.sent = [];
  stack.use(stubGlobal("Notification", TestNotification));
  stack.use(vi.spyOn(window, "focus").mockImplementation(() => undefined));
  stack.use(vi.spyOn(document, "hasFocus").mockImplementation(() => focused));
  stack.use(
    vi
      .spyOn(document, "visibilityState", "get")
      .mockImplementation(() => visibility as DocumentVisibilityState),
  );
  const routeListeners = new Set<() => void>();
  const route = { params: {} as Record<string, string> };
  const router = {
    state: { matches: [route] },
    navigate: state.navigate,
    subscribe: (_event: string, listener: () => void) => {
      routeListeners.add(listener);
      return () => routeListeners.delete(listener);
    },
  } as unknown as AnyRouter;
  return {
    start: () => {
      stack.defer(startThreadNotifications(testRegistry, router));
    },
    setEnvironmentIds: (ids: ReadonlyArray<string>) => testRegistry.set(environmentIdsAtom, ids),
    openThread: (environmentId: string, threadId: string) => {
      route.params = { environmentId, threadId };
      for (const listener of routeListeners) listener();
    },
    changeSettings: () => {
      for (const listener of state.settingsListeners) listener();
    },
    [Symbol.asyncDispose]: () => stack.disposeAsync(),
  };
}

it("notifies for a request added while a cursor-only snapshot keeps the thread list", async () => {
  await using app = setup();
  const initial = shell();
  app.setEnvironmentIds(["one"]);
  state.shells.set("one", initial);
  app.start();

  state.shells.set("one", {
    ...initial,
    snapshot: Option.map(initial.snapshot, (value) => ({ ...value, snapshotSequence: 1 })),
  });
  registry.set(noRequestsAtom, new Map([["thread", "approval"]]));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  expect(TestNotification.sent[0]?.title).toBe("Approval needed");
});

it.each(["hasPendingApprovals"] as const)(
  "badges %s and clears when notifications are disabled",
  async (flag) => {
    await using app = setup();
    app.start();
    state.shells.set("one", shell({ [flag]: true }));
    await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
    expect(state.badge).toHaveBeenLastCalledWith(1);
    const notification = TestNotification.sent[0]!;
    notification.dispatchEvent(new Event("click"));
    expect(state.navigate).toHaveBeenCalledWith({
      to: "/$environmentId/$threadId",
      params: { environmentId: EnvironmentId.make("one"), threadId: "thread" },
    });
    state.mode = "sound";
    app.changeSettings();
    expect(state.badge).toHaveBeenLastCalledWith(0);
    expect(notification.close).toHaveBeenCalled();
  },
);

it.each(["hasPendingApprovals"] as const)(
  "notifies once per %s request, not again as queued runs start behind it",
  async (flag) => {
    await using app = setup();
    app.start();
    const waiting = (turnId: string, pendingRequestId: string) =>
      shell({
        [flag]: true,
        pendingRequestId,
        latestTurn: { turnId, state: "running", completedAt: null },
      });
    state.shells.set("one", waiting("turn-1", "request-1"));
    state.shells.set("one", waiting("turn-2", "request-1"));
    state.shells.set("one", waiting("turn-2", "request-2"));
    const title = flag === "hasPendingApprovals" ? "Approval needed" : "Input needed";
    await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(2));
    expect(TestNotification.sent.map(({ title }) => title)).toEqual([title, title]);
  },
);

it.each([false])(
  "presents one completion when a monitor ends with a final wake (disconnected: %s)",
  async (disconnect) => {
    await using app = setup();
    using _timers = fakeTimers();
    state.mode = "notifications-and-sound";
    app.start();
    const watching = (
      turnId: string,
      turnState: string,
      completedAt: string | null,
      latestRunBackgroundWake: boolean,
      pendingBackgroundTasks: ReadonlyArray<{ taskId: string; kind: "monitor" }>,
    ) => ({
      status: "live",
      snapshot: Option.some({
        threads: [
          {
            ...toV2ThreadShell({
              ...thread,
              latestTurn: { turnId, state: turnState, completedAt },
            }),
            latestRunBackgroundWake,
            pendingBackgroundTasks,
          },
        ],
      }),
    });
    const monitor = [{ taskId: "watch", kind: "monitor" as const }];
    const titles = () => TestNotification.sent.map(({ title }) => title);
    state.shells.set(
      "one",
      watching("turn", "completed", "2026-09-13T07:00:01.000Z", false, monitor),
    );
    await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
    expect(titles()).toEqual(["Chat completed"]);

    state.shells.set("one", watching("wake", "running", null, true, monitor));
    state.shells.set(
      "one",
      watching("wake", "completed", "2026-09-13T07:00:09.000Z", true, monitor),
    );
    expect(titles()).toEqual(["Chat completed"]);

    // The adapter drains the roster before the final wake starts.
    state.shells.set("one", watching("wake", "completed", "2026-09-13T07:00:09.000Z", true, []));
    expect(titles()).toEqual(["Chat completed"]);
    if (disconnect) {
      state.shells.set("one", {
        ...watching("wake", "completed", "2026-09-13T07:00:09.000Z", true, []),
        status: "cached",
      });
      vi.advanceTimersByTime(RELEASED_COMPLETION_GRACE_MS);
      expect(titles()).toEqual(["Chat completed"]);
    }

    state.shells.set("one", watching("final", "running", null, false, []));
    vi.advanceTimersByTime(RELEASED_COMPLETION_GRACE_MS);
    // The last run ends long enough after the first notice to ring too.
    state.agora += INTERVALO_ENTRE_TOQUES_MS;
    state.shells.set("one", watching("final", "completed", "2026-09-13T07:00:11.000Z", false, []));
    await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(2));
    expect(titles()).toEqual(["Chat completed", "Chat completed"]);
    expect(state.sound).toHaveBeenCalledTimes(2);
  },
);

it.each(["hasPendingApprovals", "hasPendingUserInput"] as const)(
  "notifies for offline completion and %s once across reconnects",
  async (flag) => {
    await using app = setup();
    const asking = { id: "asking", hasPendingApprovals: true };
    const offline = { id: "offline", [flag]: true };
    const done = {
      id: "done",
      latestTurn: {
        turnId: "done-turn",
        state: "completed",
        completedAt: "2026-09-13T07:00:00.000Z",
      },
    };
    state.shells.set("one", shell({ id: "working" }, { id: "asking" }, { id: "offline" }, done));
    app.start();
    state.shells.set("one", shell({ id: "working" }, asking, { id: "offline" }, done));
    state.shells.set("one", {
      ...shell({ id: "working" }, asking, { id: "offline" }, done),
      status: "cached",
    });

    const completed = {
      id: "working",
      latestTurn: { turnId: "turn", state: "completed", completedAt: "2026-09-13T07:05:00.000Z" },
    };
    state.shells.set("one", {
      ...shell(completed, asking, offline, done),
      status: "synchronizing",
    });
    state.shells.set("one", shell(completed, asking, offline, done));

    await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(3));
    expect(TestNotification.sent.map(({ title }) => title)).toEqual([
      "Approval needed",
      "Chat completed",
      flag === "hasPendingApprovals" ? "Approval needed" : "Input needed",
    ]);
    state.shells.set("one", { ...shell(completed, asking, offline, done), status: "cached" });
    state.shells.set("one", shell(completed, asking, offline, done));
    expect(TestNotification.sent.map(({ title }) => title)).toEqual([
      "Approval needed",
      "Chat completed",
      flag === "hasPendingApprovals" ? "Approval needed" : "Input needed",
    ]);
  },
);

it("closes a completion notification once the thread is read on another client", async () => {
  await using app = setup();
  app.start();
  const completedAt = "2026-09-13T07:05:00.000Z";
  const completed = (lastVisitedAt: string | null) => ({
    status: "live",
    snapshot: Option.some({
      threads: [
        {
          ...toV2ThreadShell({
            ...thread,
            latestTurn: { turnId: "turn", state: "completed", completedAt },
          }),
          lastVisitedAt: lastVisitedAt === null ? null : DateTime.makeUnsafe(lastVisitedAt),
        },
      ],
    }),
  });
  state.shells.set("one", completed(null));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  const notification = TestNotification.sent[0]!;
  expect(notification.title).toBe("Chat completed");
  expect(state.badge).toHaveBeenLastCalledWith(1);

  state.shells.set("one", completed("2026-09-13T07:06:00.000Z"));
  expect(notification.close).toHaveBeenCalled();
  expect(state.badge).toHaveBeenLastCalledWith(0);
});

it("leaves how a bot ended to who launched it, but still asks for what it waits on", async () => {
  await using app = setup();
  app.start();
  state.shells.set(
    "one",
    shell({
      bot: { promotedAt: null },
      latestTurn: { turnId: "turn", state: "completed", completedAt: "2026-09-13T07:05:00.000Z" },
    }),
  );
  state.shells.set("two", shell({ bot: { promotedAt: null }, hasPendingApprovals: true }));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
});

it("rings once for notices that come together, and shows them all", async () => {
  await using app = setup();
  state.mode = "notifications-and-sound";
  app.start();
  const done = {
    latestTurn: { turnId: "turn", state: "completed", completedAt: "2026-09-13T07:05:00.000Z" },
  };
  state.shells.set("one", shell(done));
  state.shells.set("two", shell({ hasPendingApprovals: true }));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(2));
  expect(state.sound).toHaveBeenCalledTimes(1);
});

it("stays quiet for finished turns but still alerts approvals when only notifying on need", async () => {
  await using app = setup();
  state.mode = "notifications-and-sound";
  state.onlyWhenNeeded = true;
  app.start();
  state.shells.set(
    "one",
    shell({
      latestTurn: { turnId: "turn", state: "completed", completedAt: "2026-09-13T07:05:00.000Z" },
    }),
  );
  state.shells.set("two", shell({ hasPendingApprovals: true }));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  expect(TestNotification.sent[0]?.title).toBe("Approval needed");
  expect(state.sound).toHaveBeenCalledTimes(1);
  expect(state.sound).toHaveBeenCalledWith("input", expect.any(Function));
});

it("gives each Windows notification for a thread its own tag and closes the previous one", async () => {
  await using app = setup();
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  app.start();
  const waiting = (pendingRequestId: string) =>
    shell({ hasPendingApprovals: true, pendingRequestId });
  state.shells.set("one", waiting("request-1"));
  state.shells.set("one", waiting("request-2"));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(2));
  const [first, second] = TestNotification.sent;
  expect(second!.tag).not.toBe(first!.tag);
  expect(first!.close).toHaveBeenCalled();
  expect(state.badge).toHaveBeenLastCalledWith(1);
  second!.dispatchEvent(new Event("click"));
  expect(state.navigate).toHaveBeenCalledWith({
    to: "/$environmentId/$threadId",
    params: { environmentId: EnvironmentId.make("one"), threadId: "thread" },
  });
});

it("follows this tab's project filter without replaying suppressed alerts", async () => {
  await using app = setup();
  app.start();
  const completed = (turnId: string, completedAt: string) =>
    shell({ latestTurn: { turnId, state: "completed", completedAt } });
  const titles = () => TestNotification.sent.map(({ title }) => title);

  useUiStateStore.setState({ sidebarProjectScopeKeys: ["one:/repo/other"] });
  state.shells.set("one", completed("turn", "2026-09-13T07:00:01.000Z"));
  expect(titles()).toEqual([]);
  expect(state.sound).not.toHaveBeenCalled();

  useUiStateStore.setState({ sidebarProjectScopeKeys: [] });
  expect(titles()).toEqual([]);

  state.shells.set(
    "one",
    shell({ latestTurn: { turnId: "next", state: "running", completedAt: null } }),
  );
  state.shells.set("one", completed("next", "2026-09-13T07:00:05.000Z"));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  expect(titles()).toEqual(["Chat completed"]);

  useUiStateStore.setState({ sidebarProjectScopeKeys: ["one:/repo/other"] });
  expect(TestNotification.sent[0]!.close).toHaveBeenCalled();
  expect(state.badge).toHaveBeenLastCalledWith(0);
});

it("notifies like the sidebar when the filtered project has not loaded", async () => {
  await using app = setup();
  useUiStateStore.setState({ sidebarProjectScopeKeys: ["offline:/repo/elsewhere"] });
  app.start();
  state.shells.set(
    "one",
    shell({
      latestTurn: { turnId: "turn", state: "completed", completedAt: "2026-09-13T07:00:01.000Z" },
    }),
  );
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  expect(TestNotification.sent.map(({ title }) => title)).toEqual(["Chat completed"]);
});

// JOCA: ROT — one owner: the server decides, this window shows its notice once. Titles come in the
// browser's language, so what counts is how many ring.
it("rings once for a request and once for an end, from the server's notices alone", async () => {
  await using app = setup();
  registry.set(servidoresQueAvisamAtom as never, new Set(["one"]) as never);
  app.setEnvironmentIds(["one"]);
  app.start();
  const aviso = (id: string, kind: "needsYou" | "done") => ({
    id,
    kind,
    status: "open",
    quiet: false,
    // After the window opened, whatever the clock says.
    createdAt: "2999-01-01T00:00:00.000Z",
    source: { type: "system", chat: true },
    target: { environmentId: "one", threadId: "thread" },
    maquina: "one",
  });

  state.shells.set("one", shell({ hasPendingApprovals: true }));
  const pedido = aviso("pedido", "needsYou");
  registry.set(avisosDosChatsAtom as never, [pedido] as never);
  await vi.waitFor(() => expect(TestNotification.sent.length).toBeGreaterThan(0));
  expect(TestNotification.sent).toHaveLength(1);

  state.shells.set(
    "one",
    shell({
      latestTurn: { turnId: "turn", state: "completed", completedAt: "2026-09-13T07:01:00.000Z" },
    }),
  );
  registry.set(avisosDosChatsAtom as never, [pedido, aviso("fim", "done")] as never);
  await vi.waitFor(() => expect(TestNotification.sent.length).toBeGreaterThan(1));
  expect(TestNotification.sent).toHaveLength(2);
});

const avisoDoChat = (
  id: string,
  kind: "needsYou" | "done",
  campos: Record<string, unknown> = {},
) => ({
  id,
  kind,
  status: "open",
  quiet: false,
  // After the window opened, whatever the clock says.
  createdAt: "2999-01-01T00:00:00.000Z",
  source: { type: "system", chat: true },
  target: { environmentId: "one", threadId: "thread" },
  maquina: "one",
  ...campos,
});
const servidorAvisa = (app: ReturnType<typeof setup>) => {
  registry.set(servidoresQueAvisamAtom as never, new Set(["one"]) as never);
  app.setEnvironmentIds(["one"]);
  app.start();
};
const darAvisos = (...avisos: ReadonlyArray<ReturnType<typeof avisoDoChat>>) =>
  registry.set(avisosDosChatsAtom as never, avisos as never);
const comChats = (...threads: ReadonlyArray<unknown>) => ({
  status: "live",
  snapshot: Option.some({ threads }),
});
const ajudante = (pedido: "command" | "user_input") => ({
  ...toV2ThreadShell({
    ...thread,
    id: "ajudante",
    hasPendingApprovals: pedido === "command",
    hasPendingUserInput: pedido === "user_input",
    pendingRequestId: `ajudante-${pedido}`,
  }),
  lineage: { rootThreadId: "thread", parentThreadId: "thread", relationshipToParent: "subagent" },
  creationSource: "agent",
  activityRunStatus: "running",
});

it("rings once for a helper's request, and still for one the server leaves to the chat", async () => {
  await using app = setup();
  servidorAvisa(app);
  state.shells.set("one", shell());

  state.shells.set("one", comChats(toV2ThreadShell(thread), ajudante("command")));
  registry.set(noRequestsAtom, new Map([["thread", "approval"]]));
  darAvisos(avisoDoChat("chat:ajudante:1", "needsYou"));
  await vi.waitFor(() => expect(TestNotification.sent.length).toBeGreaterThan(0));
  expect(TestNotification.sent).toHaveLength(1);

  // A question a helper leaves to an idle chat: no notice of the server's, this window says it.
  const parado = toV2ThreadShell({
    ...thread,
    latestTurn: { turnId: "turn", state: "completed", completedAt: "2026-09-13T06:00:00.000Z" },
  });
  registry.set(noRequestsAtom, new Map());
  state.shells.set("one", comChats(parado, ajudante("user_input")));
  registry.set(noRequestsAtom, new Map([["thread", "user_input"]]));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(2));
});

it("keeps a notice for a chat not here yet, and says a failure as one over an old state", async () => {
  await using app = setup();
  state.inApp = true;
  focused = true;
  servidorAvisa(app);
  darAvisos(
    avisoDoChat("chat:novo:run", "done", {
      failed: true,
      target: { environmentId: "one", threadId: "novo" },
    }),
  );
  expect(state.toast).not.toHaveBeenCalled();

  // It arrives still looking like it works.
  state.shells.set("one", shell({}, { id: "novo" }));
  await vi.waitFor(() => expect(state.toast).toHaveBeenCalledTimes(1));
  expect(state.toast).toHaveBeenCalledWith(expect.objectContaining({ type: "error" }));
});

it("takes a chat's notification and badge off once it is answered elsewhere", async () => {
  await using app = setup();
  servidorAvisa(app);
  state.shells.set("one", shell({ hasPendingApprovals: true }));
  const pedido = avisoDoChat("chat:thread:1", "needsYou");
  darAvisos(pedido);
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  expect(state.badge).toHaveBeenLastCalledWith(1);

  darAvisos({ ...pedido, status: "seen" });
  expect(TestNotification.sent[0]!.close).toHaveBeenCalled();
  expect(state.badge).toHaveBeenLastCalledWith(0);
});

it("shows nothing in the window for a muted assistant's end, when only called if needed", async () => {
  await using app = setup();
  state.inApp = true;
  state.onlyWhenNeeded = true;
  state.calados = new Set(["calado"]);
  focused = true;
  servidorAvisa(app);
  state.shells.set("one", shell({}, { id: "outro" }));
  darAvisos(
    avisoDoChat("chat:thread:run", "done", { quiet: true, assistantId: "calado" }),
    avisoDoChat("chat:outro:run", "done", {
      quiet: true,
      target: { environmentId: "one", threadId: "outro" },
    }),
  );
  await vi.waitFor(() => expect(state.toast).toHaveBeenCalled());
  expect(state.toast).toHaveBeenCalledTimes(1);
});

it("shows a request that already waited when the window opened, once, reloads included", async () => {
  await using app = setup();
  state.shells.set("one", shell({ hasPendingApprovals: true }));
  darAvisos(
    avisoDoChat("chat:thread:antigo", "needsYou", { createdAt: "2000-01-01T00:00:00.000Z" }),
  );
  servidorAvisa(app);
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));

  // A reload: the notice is still there, and the computer already showed it.
  app.start();
  darAvisos(
    avisoDoChat("chat:thread:antigo", "needsYou", { createdAt: "2000-01-01T00:00:00.000Z" }),
    avisoDoChat("chat:thread:novo", "needsYou"),
  );
  await vi.waitFor(() => expect(TestNotification.sent.length).toBeGreaterThan(1));
  // The new one in both windows, the old one in neither.
  expect(TestNotification.sent).toHaveLength(3);
});
