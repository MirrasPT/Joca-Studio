import {
  buildThreadListItems,
  buildThreadListRowItems,
} from "@t3tools/client-runtime/state/thread-list";
import { listedInChats, withoutAssistantProjects } from "@t3tools/client-runtime/state/joca-chats";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { mSource } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import { buildHomeProjectScopes } from "../../features/home/homeThreadList";
import type { MessageResolver } from "../../i18n/messages";
import { makeThreadShellFixture } from "../../test-fixtures";
import { botDeTeste } from "./botDeTeste";
import {
  grupoDasRotinasDosChats,
  jocaInicioItems,
  jocaInicioItemsAreEqual,
  type JocaInicioListItem,
} from "./pastas";

const mac = EnvironmentId.make("mac");
const windows = EnvironmentId.make("windows");
const NOW = "2026-11-20T12:00:00.000Z";

function project(
  environmentId: EnvironmentId,
  id: string,
  extra: Partial<EnvironmentProject> = {},
): EnvironmentProject {
  return {
    environmentId,
    id: ProjectId.make(id),
    title: id,
    workspaceRoot: `/${environmentId}/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...extra,
  };
}

function thread(
  environmentId: EnvironmentId,
  projectId: string,
  id: string,
  createdAt: string,
  extra: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  return makeThreadShellFixture({
    environmentId,
    projectId: ProjectId.make(projectId),
    id: ThreadId.make(id),
    title: id,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdAt,
    updatedAt: createdAt,
    archivedAt: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    ...extra,
  });
}

const projects = [
  project(mac, "scratch-mac", { title: "No project", isScratch: true }),
  project(windows, "scratch-windows", { title: "No project", isScratch: true }),
  project(mac, "app"),
  project(mac, "site"),
  project(mac, "old", { archivedAt: "2026-10-01T00:00:00.000Z" }),
];

const threads = [
  thread(mac, "app", "app-new", "2026-11-12T09:00:00.000Z", { hasPendingApprovals: true }),
  thread(mac, "app", "app-old", "2026-11-01T09:00:00.000Z"),
  thread(mac, "app", "app-settled", "2026-11-05T09:00:00.000Z", { settledOverride: "settled" }),
  thread(mac, "scratch-mac", "loose-mac", "2026-11-02T09:00:00.000Z"),
  thread(windows, "scratch-windows", "loose-windows", "2026-11-03T09:00:00.000Z", {
    hasPendingUserInput: true,
  }),
  thread(mac, "missing", "orphan", "2026-11-04T09:00:00.000Z"),
];

function build(input: {
  readonly openKeys?: ReadonlyArray<string>;
  readonly searchQuery?: string;
  readonly looseAvailable?: boolean;
  readonly threads?: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects?: ReadonlyArray<EnvironmentProject>;
  /** `<machine>:<id>` of the assistants' folders and of their permanent chats. */
  readonly dosAssistentes?: ReadonlyArray<string>;
  readonly permanentes?: ReadonlyArray<string>;
  /** The folders whose permanent chat is not known yet. */
  readonly porSaber?: ReadonlyArray<string>;
  readonly rotinas?: ReadonlyArray<string>;
  readonly grupoDasRotinas?: "closed" | "open" | "hidden";
  readonly reordenaveis?: ReadonlyArray<string>;
  readonly restauradas?: ReadonlyArray<EnvironmentId>;
}) {
  const lugares = {
    projects: new Set(input.dosAssistentes ?? []),
    permanentChats: new Set(input.permanentes ?? []),
    unsettled: new Set(input.porSaber ?? []),
  };
  const rotinas = new Set(input.rotinas ?? []);
  const scopes = buildHomeProjectScopes({
    projects: withoutAssistantProjects(input.projects ?? projects, lugares),
    environmentId: null,
    projectGroupingMode: "repository",
  });
  const layout = buildThreadListItems({
    threads: listedInChats(input.threads ?? threads, lugares, rotinas),
    environmentId: null,
    searchQuery: input.searchQuery ?? "",
    now: NOW,
    workingShelfEnabled: false,
    snoozedShelfExpanded: true,
    settledShelfExpanded: true,
  });
  const items = buildThreadListRowItems({
    ...layout,
    pendingTasks: [],
    settledShelfExpanded: true,
    snoozedShelfExpanded: true,
  });
  return jocaInicioItems({
    items,
    scopes,
    openKeys: new Set(
      (input.openKeys ?? []).map((id) => scopes.find((scope) => scope.title === id)!.key),
    ),
    searching: (input.searchQuery ?? "").length > 0,
    looseAvailable: input.looseAvailable ?? true,
    rotinas,
    grupoDasRotinas: input.grupoDasRotinas ?? "closed",
    reordenaveis: new Set(input.reordenaveis ?? []),
    restauradas: input.restauradas ?? [],
  });
}

const describeItems = (items: ReadonlyArray<JocaInicioListItem>) =>
  items.map((item) =>
    item.type === "joca-pasta"
      ? `[${item.title}${item.expanded ? "" : " +"} ${item.count}${item.attention ? ` !${item.attention}` : ""}]`
      : item.type === "joca-rotinas"
        ? `<rotinas${item.expanded ? "" : " +"} ${item.total}${item.waiting ? ` !${item.waiting}` : ""}>`
        : item.type === "list-thread"
          ? `${item.item.thread.id}${item.item.variant === "slim" ? " (slim)" : ""}`
          : item.type,
  );

describe("jocaInicioItems", () => {
  it("lists loose threads directly at the top, followed by a visual separator and closed project folders", () => {
    expect(describeItems(build({}))).toEqual([
      "loose-windows",
      "loose-mac",
      "orphan",
      "joca-separador-projetos",
      "[app + 3 !2]",
      "[site + 0]",
    ]);
  });

  // JOCA: BARRA-CHATS — the manual order, the same as the computer's in «Manual».
  it("opens a folder in the manual order (newest on top without keys), settled ones included", () => {
    const items = build({ openKeys: ["app"] });
    expect(describeItems(items).slice(4)).toEqual([
      "[app 3 !2]",
      "app-new",
      "app-settled (slim)",
      "app-old",
      "[site + 0]",
    ]);
    // No machine takes a reorder here, so nothing moves.
    expect(
      items.some((item) => item.type === "list-thread" && (item.canMoveUp || item.canMoveDown)),
    ).toBe(false);
  });

  it("draws a row divider only between two rows", () => {
    const dividers = build({ openKeys: ["app"] }).flatMap((item) =>
      item.type === "list-thread" ? [`${item.item.thread.id}:${item.showTrailingDivider}`] : [],
    );
    expect(dividers).toEqual([
      "loose-windows:true",
      "loose-mac:true",
      "orphan:false",
      "app-new:true",
      "app-settled:true",
      "app-old:false",
    ]);
  });

  it("says first that a machine came from a backup, even when it has nothing to list", () => {
    const restauradas = [mac];
    expect(describeItems(build({ restauradas })).slice(0, 2)).toEqual([
      "joca-aviso-copia",
      "loose-windows",
    ]);
    const empty = build({ restauradas, threads: [], projects: [], looseAvailable: false });
    expect(describeItems(empty)).toEqual(["joca-aviso-copia"]);
    // A search lists only what it found.
    expect(describeItems(build({ restauradas, searchQuery: "app-old" }))).toEqual([
      "[app 1]",
      "app-old",
    ]);
  });

  it("searching opens the folders with matches and hides the rest", () => {
    expect(describeItems(build({ searchQuery: "app-old" }))).toEqual(["[app 1]", "app-old"]);
  });

  it("omits the separator when there are no loose threads", () => {
    const projectThreads = threads.filter((candidate) => candidate.projectId === "app");
    expect(describeItems(build({ threads: projectThreads })).at(0)).toBe("[app + 3 !2]");
    expect(describeItems(build({ threads: projectThreads, looseAvailable: false })).at(0)).toBe(
      "[app + 3 !2]",
    );
  });
});

describe("the assistants' chats", () => {
  // A code folder with an assistant's name, and that assistant's own folder on each machine.
  const comAssistentes = (extra: Parameters<typeof build>[0] = {}) =>
    build({
      projects: [
        ...projects,
        project(mac, "codigo", { title: "Ana" }),
        project(mac, "pasta-ana", { title: "Ana" }),
        project(windows, "pasta-rui", { title: "Rui" }),
      ],
      threads: [
        ...threads,
        thread(mac, "codigo", "codigo-chat", "2026-11-09T09:00:00.000Z"),
        thread(mac, "pasta-ana", "ana-chat", "2026-11-10T09:00:00.000Z", {
          hasPendingApprovals: true,
        }),
        thread(windows, "pasta-rui", "rui-chat", "2026-11-08T09:00:00.000Z"),
        thread(mac, "pasta-ana", "ana-promovido", "2026-11-07T09:00:00.000Z", {
          bot: { ...botDeTeste, promotedAt: "2026-11-16T10:00:00.000Z", promotedBy: "user" },
        }),
      ],
      dosAssistentes: ["mac:pasta-ana", "windows:pasta-rui"],
      permanentes: ["mac:ana-chat", "windows:rui-chat"],
      ...extra,
    });

  it("leaves them out by id, and lists a bot that became a chat with the loose ones", () => {
    const items = describeItems(comAssistentes({ openKeys: ["Ana"] }));
    expect(items.slice(0, 5)).toEqual([
      "loose-windows",
      "loose-mac",
      "ana-promovido",
      "orphan",
      "joca-separador-projetos",
    ]);
    expect(items.filter((item) => item.startsWith("[Ana"))).toEqual(["[Ana 1]"]);
    expect(items[items.indexOf("[Ana 1]") + 1]).toBe("codigo-chat");
    expect(items).not.toContain("ana-chat");
    expect(items).not.toContain("rui-chat");
  });

  it("lists any other chat of an assistant's folder with the loose ones, once its permanent one is known", () => {
    const comOutro = {
      threads: [
        thread(mac, "pasta-ana", "ana-chat", "2026-11-10T09:00:00.000Z"),
        thread(mac, "pasta-ana", "ana-outro", "2026-11-09T09:00:00.000Z"),
      ],
      searchQuery: "ana-",
    };
    expect(describeItems(comAssistentes(comOutro))).toEqual(["ana-outro"]);
    expect(
      describeItems(comAssistentes({ ...comOutro, permanentes: [], porSaber: ["mac:pasta-ana"] })),
    ).toEqual([]);
  });

  it("a search does not bring them back", () => {
    expect(describeItems(comAssistentes({ searchQuery: "ana-" }))).toEqual(["ana-promovido"]);
  });
});

describe("folders and rows", () => {
  it("gives each folder its group's projects and whether it is archived", () => {
    const items = build({
      threads: [...threads, thread(mac, "old", "old-running", "2026-11-11T09:00:00.000Z")],
    });
    const pastas = items.flatMap((item) => (item.type === "joca-pasta" ? [item] : []));
    const app = pastas.find((pasta) => pasta.title === "app")!;
    const old = pastas.find((pasta) => pasta.title === "old")!;
    expect(app.projects.map((entry) => entry.id)).toEqual(["app"]);
    expect(app.archived).toBe(false);
    expect(old.archived).toBe(true);
    expect(pastas.some((pasta) => pasta.loose)).toBe(false);
  });

  it("gives a folder every machine's copy of the repository, the one on a machine that is off included", () => {
    // The header archives exactly `item.projects` (JocaPastaCabecalho → arquivarProjeto).
    const repositoryIdentity = {
      canonicalKey: "github.com/example/app",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "git@github.com:example/app.git",
      },
    };
    const items = build({
      projects: [
        project(mac, "app-mac", { title: "app", repositoryIdentity }),
        project(windows, "app-windows", { title: "app", repositoryIdentity }),
      ],
      threads: [thread(mac, "app-mac", "app-chat", "2026-11-12T09:00:00.000Z")],
    });
    const pastas = items.flatMap((item) => (item.type === "joca-pasta" ? [item] : []));
    const app = pastas.find((pasta) => pasta.title === "app")!;
    expect(pastas.filter((pasta) => pasta.title === "app")).toHaveLength(1);
    expect(app.projects.map((entry) => `${entry.environmentId}/${entry.id}`).toSorted()).toEqual([
      "mac/app-mac",
      "windows/app-windows",
    ]);
  });

  it("compares the separator by its key", () => {
    const separador = build({}).find((item) => item.type === "joca-separador-projetos")!;
    const pasta = build({}).find((item) => item.type === "joca-pasta")!;
    expect(
      jocaInicioItemsAreEqual(separador, {
        type: "joca-separador-projetos",
        key: "joca-separador-projetos",
      }),
    ).toBe(true);
    expect(jocaInicioItemsAreEqual(separador, pasta)).toBe(false);
    expect(jocaInicioItemsAreEqual(pasta, separador)).toBe(false);
  });

  it("compares folders by archived and projects too", () => {
    const pasta = build({}).find((item) => item.type === "joca-pasta" && !item.loose)!;
    if (pasta.type !== "joca-pasta") throw new Error("expected a folder");
    expect(jocaInicioItemsAreEqual(pasta, { ...pasta })).toBe(true);
    expect(jocaInicioItemsAreEqual(pasta, { ...pasta, archived: !pasta.archived })).toBe(false);
    expect(jocaInicioItemsAreEqual(pasta, { ...pasta, projects: [] })).toBe(false);
  });
});

// JOCA: BARRA-CHATS
describe("bots, routines and the manual order", () => {
  const comBot = [
    ...threads,
    thread(mac, "app", "app-worker", "2026-11-13T09:00:00.000Z", {
      bot: botDeTeste,
      runtime: {
        status: "running",
        activeRunId: null,
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "Codex",
        lastError: null,
        updatedAt: NOW,
      },
    }),
    thread(mac, "app", "app-delegated", "2026-11-14T09:00:00.000Z", {
      bot: botDeTeste,
      hasPendingApprovals: true,
    }),
    thread(mac, "scratch-mac", "loose-worker", "2026-11-15T09:00:00.000Z", {
      bot: botDeTeste,
    }),
    // The owner wrote in it: it is theirs now.
    thread(mac, "app", "app-taken", "2026-11-16T09:00:00.000Z", {
      bot: { ...botDeTeste, promotedAt: "2026-11-16T10:00:00.000Z", promotedBy: "user" },
    }),
  ];

  it("no bot shows until it becomes a chat, in a folder, loose or in a search", () => {
    expect(describeItems(build({ threads: comBot, openKeys: ["app"] }))).toEqual([
      "loose-windows",
      "loose-mac",
      "orphan",
      "joca-separador-projetos",
      "[app 4 !2]",
      "app-taken",
      "app-new",
      "app-settled (slim)",
      "app-old",
      "[site + 0]",
    ]);
    expect(describeItems(build({ threads: comBot, searchQuery: "worker" }))).toEqual([]);
  });

  it("the routines' chats sit in one group at the end, closed until opened", () => {
    const rotinas = { threads: comBot, rotinas: ["mac:app-worker", "mac:app-delegated"] };
    const fim = (extra: Parameters<typeof build>[0]) =>
      describeItems(build({ ...rotinas, ...extra })).slice(-4);
    expect(fim({})).toEqual([
      "joca-separador-projetos",
      "[app + 4 !2]",
      "[site + 0]",
      "<rotinas + 2 !1>",
    ]);
    expect(fim({ grupoDasRotinas: "open" })).toEqual([
      "[site + 0]",
      "<rotinas 2 !1>",
      "app-delegated",
      "app-worker",
    ]);
    expect(fim({ grupoDasRotinas: "hidden" }).at(-1)).toBe("[site + 0]");
    expect(fim({ grupoDasRotinas: "hidden", searchQuery: "worker" })).toEqual([
      "<rotinas 1>",
      "app-worker",
    ]);
  });

  it("moves up and down only inside the folder, never a bot chat nor while searching", () => {
    const moves = (items: ReadonlyArray<JocaInicioListItem>) =>
      items.flatMap((item) =>
        item.type === "list-thread"
          ? [
              `${item.item.thread.id}:${item.canMoveUp ? "up" : ""}${item.canMoveDown ? "down" : ""}`,
            ]
          : [],
      );
    expect(
      moves(
        build({
          threads: comBot,
          openKeys: ["app"],
          rotinas: ["mac:app-worker", "mac:app-delegated"],
          grupoDasRotinas: "open",
          reordenaveis: [mac, windows],
        }),
      ),
    ).toEqual([
      "loose-windows:down",
      "loose-mac:up",
      "orphan:",
      "app-taken:down",
      "app-new:updown",
      "app-settled:updown",
      "app-old:up",
      "app-delegated:",
      "app-worker:",
    ]);
    // A chat on a machine that cannot take the command does not move (nor do its neighbours over it).
    expect(moves(build({ threads: comBot, openKeys: ["app"], reordenaveis: [windows] }))).toEqual([
      "loose-windows:",
      "loose-mac:",
      "orphan:",
      "app-taken:",
      "app-new:",
      "app-settled:",
      "app-old:",
    ]);
    expect(
      moves(build({ threads: comBot, searchQuery: "app-", reordenaveis: [mac] })).every((move) =>
        move.endsWith(":"),
      ),
    ).toBe(true);
  });

  it("follows the stored keys, with a new chat on top", () => {
    const arrumados = [
      thread(mac, "app", "first", "2026-11-01T09:00:00.000Z", { activeOrderKey: "b" }),
      thread(mac, "app", "second", "2026-11-02T09:00:00.000Z", { activeOrderKey: "a" }),
      thread(mac, "app", "new", "2026-11-20T09:00:00.000Z"),
    ];
    const items = describeItems(build({ threads: arrumados, openKeys: ["app"] }));
    expect(items.slice(items.indexOf("[app 3]") + 1, items.indexOf("[app 3]") + 4)).toEqual([
      "new",
      "second",
      "first",
    ]);
  });

  it("compares the group by its counts and whether it is open", () => {
    const grupo = build({ threads: comBot, rotinas: ["mac:app-worker"] }).at(-1)!;
    if (grupo.type !== "joca-rotinas") throw new Error("expected the routines");
    expect(jocaInicioItemsAreEqual(grupo, { ...grupo })).toBe(true);
    expect(jocaInicioItemsAreEqual(grupo, { ...grupo, expanded: !grupo.expanded })).toBe(false);
    expect(jocaInicioItemsAreEqual(grupo, { ...grupo, waiting: grupo.waiting + 1 })).toBe(false);
  });
});

describe("grupoDasRotinasDosChats", () => {
  it("writes the row times in the app's language", () => {
    const resolutions: unknown[] = [];
    const rows = grupoDasRotinasDosChats({
      rotinas: [thread(mac, "a", "rotina", NOW)],
      grupoDasRotinas: "open",
      environmentId: null,
      projectRefs: null,
      now: NOW,
      resolve: ((message) => {
        resolutions.push(message);
        return mSource(message);
      }) as MessageResolver,
    });
    expect(rows.filter((item) => item.type === "list-thread")).toHaveLength(1);
    expect(resolutions.length).toBeGreaterThan(0);
  });
});
