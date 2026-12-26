import {
  EnvironmentId,
  type JocaGithubAccountInput,
  type JocaGithubProjectStatus,
  ProjectId,
} from "@t3tools/contracts";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  branchesWritten,
  checkGithubProjects,
  connectGithub,
  type GithubMachine,
  githubProjectSummary,
  type JocaGithubOutcome,
  machinesWithoutChoice,
  mainBranchesChange,
  mainBranchesEntry,
} from "./jocaGithub.ts";

const waiting = {
  _tag: "Success",
  value: { state: "waiting", attemptId: "a", userCode: "ABCD-1234" },
} as const;

/** Answers one call after another, and keeps what was asked. */
const server = (answers: ReadonlyArray<JocaGithubOutcome<never> | object>) => {
  const asked: Array<JocaGithubAccountInput["action"]> = [];
  return {
    asked,
    change: async ({ action }: JocaGithubAccountInput) => {
      asked.push(action);
      return answers[asked.length - 1] as typeof waiting;
    },
  };
};

describe("connecting GitHub", () => {
  it("shows the code once and keeps waiting past each short answer", async () => {
    const github = server([
      waiting,
      waiting,
      waiting,
      { _tag: "Success", value: { state: "connected", account: "dev" } },
    ]);
    const codes: string[] = [];
    const result = await connectGithub({
      change: github.change,
      onCode: ({ userCode }) => codes.push(userCode),
      isCurrent: () => true,
    });
    expect(result).toEqual({ _tag: "Success", value: "dev" });
    expect(codes).toEqual(["ABCD-1234"]);
  });

  it("gives the code back when the person left before it arrived", async () => {
    const github = server([waiting, { _tag: "Success", value: { state: "disconnected" } }]);
    const result = await connectGithub({
      change: github.change,
      onCode: () => expect.unreachable(),
      isCurrent: () => false,
    });
    expect(result).toBeNull();
    expect(github.asked).toEqual(["start", "cancel"]);
  });
});

describe("a project's main branches", () => {
  it("reads one name per line, commas and all, and refuses what could not be a branch", () => {
    expect(branchesWritten("main\n linha,principal \nmain")).toEqual(["main", "linha,principal"]);
    expect(branchesWritten(" ")).toBeNull();
    expect(branchesWritten("main\n-f")).toBeNull();
  });

  it("names what stops being protected, and protects again what is written back", () => {
    const project = {
      protectedBranches: ["main", "master"],
      releasedBranches: ["old"],
      repositoryKey: "github.com/dev/app",
    };
    expect(mainBranchesChange(project, ["main", "fase-3"], [])).toEqual({
      removed: ["master"],
      value: { protect: ["main", "fase-3"], release: ["old", "master"] },
    });
    expect(mainBranchesChange(project, ["main", "master", "old"], [])).toEqual({
      removed: [],
      value: { protect: ["main", "master", "old"], release: [] },
    });
    // An agent protected one more while the list was open: nobody took that one out.
    const choices = mainBranchesEntry(
      project.repositoryKey,
      { protect: ["production"], release: [] },
      [],
      "2026-01-01T00:00:00.000Z",
    );
    const mac = { environmentId: EnvironmentId.make("mac"), name: "Mac", choices };
    expect(mainBranchesChange(project, ["main"], [mac])).toEqual({
      removed: ["master"],
      value: { protect: ["main", "production"], release: ["old", "master"] },
    });
  });

  it("saves over the newest choice, and names the machines still without it", () => {
    const machine = (name: string, choices: GithubMachine["choices"]) => ({
      environmentId: EnvironmentId.make(name),
      name,
      choices,
    });
    const value = { protect: ["main"], release: [] };
    const older = mainBranchesEntry("github.com/dev/app", value, [], "2026-01-01T00:00:00.000Z");
    const machines = [machine("Mac", older), machine("PC", null)];
    const newer = mainBranchesEntry(
      "github.com/dev/app",
      value,
      machines,
      "2025-01-01T00:00:00.000Z",
    );
    expect(machinesWithoutChoice("github.com/dev/app", machines)).toEqual(["PC"]);
    expect(
      machinesWithoutChoice("github.com/dev/app", [machine("Mac", newer), machine("PC", older)]),
    ).toEqual(["PC"]);
  });
});

describe("where a project stands", () => {
  const project: JocaGithubProjectStatus = {
    projectId: ProjectId.make("project:app"),
    title: "App",
    repository: "dev/app",
    repositoryKey: "github.com/dev/app",
    addresses: [],
    branch: "work",
    changedFiles: 0,
    sent: "yes",
    ahead: 0,
    behind: 0,
    confirmed: true,
    checkedAt: "2026-01-01T10:42:00.000Z",
    problem: null,
    protectedBranches: ["main"],
    releasedBranches: [],
    mainKnown: true,
    machines: [],
    state: "github",
  };
  const said = (change: Partial<JocaGithubProjectStatus>) =>
    githubProjectSummary({ ...project, ...change }, () => "10:42").map((sentence) =>
      mSource(sentence),
    );

  it("says «sent» only when GitHub confirmed it now", () => {
    expect(said({})).toEqual(["Saved and sent."]);
    expect(said({ confirmed: false })).toEqual(["Seen at 10:42."]);
    expect(said({ confirmed: false, problem: "offline" })).toEqual([
      "GitHub did not answer now.",
      "Seen at 10:42.",
    ]);
    expect(said({ confirmed: false, checkedAt: null, sent: "unknown", ahead: null })).toEqual([
      "Still not known how it is on GitHub.",
    ]);
  });

  it("drops the answers of a reading that a newer one replaced", async () => {
    let current = true;
    const shown: string[] = [];
    await checkGithubProjects({
      projects: [project, { ...project, title: "Second" }],
      read: async () => {
        current = false;
        return { _tag: "Success", value: project };
      },
      isCurrent: () => current,
      onStatus: ({ title }) => shown.push(title),
    });
    expect(shown).toEqual([]);
  });
});
