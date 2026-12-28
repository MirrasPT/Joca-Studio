import {
  type JocaGithubAccountInput,
  type JocaGithubProjectStatus,
  ProjectId,
} from "@t3tools/contracts";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  checkGithubProjects,
  connectGithub,
  githubProjectSummary,
  type JocaGithubOutcome,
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
