import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

// JOCA: ordenacao-sidebar
import { jocaFolders } from "@t3tools/client-runtime/state/joca-pastas";
import {
  buildHomeProjectScopes,
  HOME_PROJECT_SORT_ORDER,
  // JOCA: ordenacao-sidebar
  homeThreadAttention,
  homeThreadSort,
  sortHomeProjectScopes,
  type HomeThreadSortOrder,
} from "./homeThreadList";
import { botDeTeste } from "../../joca/inicio/botDeTeste";
import { makeThreadShellFixture } from "../../test-fixtures";
import { buildThreadListItems } from "@t3tools/client-runtime/state/thread-list";

function makeProject(
  input: Partial<EnvironmentProject> & Pick<EnvironmentProject, "environmentId" | "id" | "title">,
): EnvironmentProject {
  return {
    workspaceRoot: `/workspaces/${input.id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...input,
  };
}

function makeThread(
  input: Partial<EnvironmentThreadShell> &
    Pick<EnvironmentThreadShell, "environmentId" | "id" | "projectId" | "title">,
): EnvironmentThreadShell {
  return makeThreadShellFixture({
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    archivedAt: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    ...input,
  });
}

describe("home project scopes", () => {
  it("filters threads across both scratch hosts while retaining the selected environment boundary", () => {
    const localEnvironmentId = EnvironmentId.make("local");
    const remoteEnvironmentId = EnvironmentId.make("remote");
    const projects = [
      makeProject({
        environmentId: localEnvironmentId,
        id: ProjectId.make("scratch-local"),
        title: "No project",
        workspaceRoot: "/local/scratch",
        isScratch: true,
      }),
      makeProject({
        environmentId: remoteEnvironmentId,
        id: ProjectId.make("scratch-remote"),
        title: "No project",
        workspaceRoot: "/remote/scratch",
        isScratch: true,
      }),
      makeProject({
        environmentId: remoteEnvironmentId,
        id: ProjectId.make("ordinary"),
        title: "No project",
      }),
    ];
    const threads = projects.map((project) =>
      makeThread({
        environmentId: project.environmentId,
        projectId: project.id,
        id: ThreadId.make(`thread-${project.id}`),
        title: project.id,
      }),
    );
    const scopes = buildHomeProjectScopes({
      projects,
      environmentId: null,
      projectGroupingMode: "separate",
    });
    expect(scopes).toHaveLength(2);
    const scratchScope = scopes.find((scope) => scope.representative.isScratch)!;
    const filtered = buildThreadListItems({
      threads,
      environmentId: null,
      projectRefs: scratchScope.projectRefs,
      searchQuery: "",
      now: "2026-06-01T00:00:00.000Z",
    });
    expect(filtered.items.map((item) => item.thread.id).sort()).toEqual(
      threads
        .slice(0, 2)
        .map((thread) => thread.id)
        .sort(),
    );
    const remoteScopes = buildHomeProjectScopes({
      projects,
      environmentId: remoteEnvironmentId,
      projectGroupingMode: "separate",
    });
    const remoteScratch = remoteScopes.find((scope) => scope.representative.isScratch)!;
    expect(remoteScratch.key).toBe(scratchScope.key);
    expect(remoteScratch.projectRefs).toEqual([
      { environmentId: remoteEnvironmentId, projectId: projects[1]!.id },
    ]);
    expect(
      buildThreadListItems({
        threads,
        environmentId: remoteEnvironmentId,
        projectRefs: remoteScratch.projectRefs,
        searchQuery: "",
        now: "2026-06-01T00:00:00.000Z",
      }).items.map((item) => item.thread.id),
    ).toEqual([threads[1]!.id]);
  });

  it("does not merge unrelated repositories that share a title", () => {
    const environmentId = EnvironmentId.make("environment-1");
    const projects = ["one", "two"].map((name) =>
      makeProject({
        environmentId,
        id: ProjectId.make(`project-${name}`),
        title: "app",
        repositoryIdentity: {
          canonicalKey: `github.com/example/${name}`,
          locator: {
            source: "git-remote" as const,
            remoteName: "origin",
            remoteUrl: `git@github.com:example/${name}.git`,
          },
        },
      }),
    );

    expect(
      buildHomeProjectScopes({
        projects,
        environmentId: null,
        projectGroupingMode: "repository",
      }),
    ).toHaveLength(2);
  });
});

// JOCA: ordenacao-sidebar — the desktop's orders and its bot group, on the phone's Home.
describe("home orders (ordenacao-sidebar, BARRA-CHATS)", () => {
  const environmentId = EnvironmentId.make("mac");
  const appId = ProjectId.make("app");
  const siteId = ProjectId.make("site");
  const thread = (id: string, title: string, createdAt: string, extra = {}) =>
    makeThread({
      environmentId,
      projectId: appId,
      id: ThreadId.make(id),
      title,
      createdAt,
      updatedAt: createdAt,
      ...extra,
    });
  const oldest = thread("oldest", "Beta", "2026-11-01T09:00:00.000Z", { activeOrderKey: "a1" });
  const waiting = thread("waiting", "Alpha", "2026-11-02T09:00:00.000Z", {
    hasPendingApprovals: true,
    activeOrderKey: "a3",
  });
  const newest = thread("newest", "Gamma", "2026-11-03T09:00:00.000Z", { activeOrderKey: "a2" });
  const delegated = thread("delegated", "Aardvark", "2026-11-04T09:00:00.000Z", {
    bot: botDeTeste,
  });
  const folder = (order: HomeThreadSortOrder) => {
    const [only] = jocaFolders(
      [{ memberProjectRefs: [{ environmentId, projectId: appId }] }],
      [oldest, waiting, newest, delegated],
      {
        keepEmpty: () => true,
        attention: homeThreadAttention,
        sort: homeThreadSort(order, (shell: EnvironmentThreadShell) => shell),
      },
    );
    return {
      threads: only!.threads.map((shell) => shell.id),
      botThreads: only!.botThreads.map((shell) => shell.id),
    };
  };

  it("puts a chat another chat opened in the group at the end, whatever the order", () => {
    for (const order of [
      "alphabetical",
      "updated_at",
      "working",
      "manual",
      "created_at",
    ] as const) {
      expect(folder(order).botThreads).toEqual(["delegated"]);
      expect(folder(order).threads).not.toContain("delegated");
    }
  });

  it("sorts a folder's chats like the desktop", () => {
    expect(folder("alphabetical").threads).toEqual(["waiting", "oldest", "newest"]);
    expect(folder("updated_at").threads).toEqual(["newest", "waiting", "oldest"]);
    expect(folder("working").threads).toEqual(["waiting", "newest", "oldest"]);
    expect(folder("created_at").threads).toEqual(["oldest", "waiting", "newest"]);
    // Manual: no sort of its own, the stored keys (the same on every device).
    expect(homeThreadSort("manual", (shell: EnvironmentThreadShell) => shell)).toBeUndefined();
    expect(folder("manual").threads).toEqual(["oldest", "newest", "waiting"]);
  });

  it("sorts projects alphabetically, working first, or keeps their order for manual", () => {
    const scopes = buildHomeProjectScopes({
      projects: [
        makeProject({ environmentId, id: siteId, title: "Site" }),
        makeProject({ environmentId, id: appId, title: "App" }),
      ],
      environmentId: null,
      projectGroupingMode: "separate",
    });
    const siteThread = makeThread({
      environmentId,
      projectId: siteId,
      id: ThreadId.make("site-thread"),
      title: "Site thread",
      createdAt: "2026-11-05T09:00:00.000Z",
      updatedAt: "2026-11-05T09:00:00.000Z",
    });
    const titles = (projectSortOrder: "alphabetical" | "working" | "manual" | "updated_at") =>
      sortHomeProjectScopes({
        scopes,
        threads: [oldest, waiting, siteThread],
        pendingTasks: [],
        projectSortOrder,
      }).map((scope) => scope.title);
    expect(titles("updated_at")).toEqual(["Site", "App"]);
    expect(titles("alphabetical")).toEqual(["App", "Site"]);
    expect(titles("working")).toEqual(["App", "Site"]);
    expect(titles("manual")).toEqual(scopes.map((scope) => scope.title));
    // Home opens with the newest first, however the projects arrive.
    expect(
      sortHomeProjectScopes({
        scopes: scopes.toReversed(),
        threads: [oldest, waiting, siteThread],
        pendingTasks: [],
        projectSortOrder: HOME_PROJECT_SORT_ORDER,
      }).map((scope) => scope.title),
    ).toEqual(["Site", "App"]);
  });
});
