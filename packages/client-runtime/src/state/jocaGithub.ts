/** What the GitHub screens share on web and mobile. Texts resolve on the screen and are translated in `../joca/textos/github.ts`. */
import {
  JOCA_GITHUB_DEVICE_URL,
  type JocaGithubAccountInput,
  type JocaGithubAccountResult,
  type JocaGithubProjectStatus,
  type ProjectId,
  WS_METHODS,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import { type Msg, msg } from "gt-i18n";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

export { JOCA_GITHUB_DEVICE_URL };

/** Above the 25 s the server holds a wait for the code, and enough for it to look at every project. */
export const JOCA_GITHUB_TIMEOUT_MS = 60_000;

export function createJocaGithubCommands<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    overview: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:github-overview",
      tag: WS_METHODS.jocaGithubOverview,
    }),
    status: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:github-status",
      tag: WS_METHODS.jocaGithubStatus,
    }),
    account: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:github-account",
      tag: WS_METHODS.jocaGithubAccount,
    }),
  };
}

export type JocaGithubOutcome<A> =
  | { readonly _tag: "Success"; readonly value: A }
  | { readonly _tag: "Failure"; readonly error: string };

/** Asks for a code, shows it, and waits until GitHub says the person approved it; `null` once nobody waits for it. */
export async function connectGithub(input: {
  readonly change: (
    input: JocaGithubAccountInput,
  ) => Promise<JocaGithubOutcome<JocaGithubAccountResult>>;
  readonly onCode: (code: { readonly userCode: string; readonly attemptId: string }) => void;
  readonly isCurrent: () => boolean;
}): Promise<JocaGithubOutcome<string> | null> {
  let answer = await input.change({ action: "start" });
  let shown = false;
  while (answer._tag === "Success" && answer.value.state === "waiting") {
    const { attemptId, userCode } = answer.value;
    if (!input.isCurrent()) {
      await input.change({ action: "cancel", attemptId });
      return null;
    }
    if (!shown) input.onCode({ userCode, attemptId });
    shown = true;
    answer = await input.change({ action: "wait", attemptId });
  }
  if (!input.isCurrent()) return null;
  if (answer._tag === "Failure") return answer;
  return answer.value.state === "connected"
    ? { _tag: "Success", value: answer.value.account }
    : null;
}

export type GithubSentence = string | Msg;

/** Where a project stands, in plain sentences. `time` writes an hour the way the screen does. */
export function githubProjectSummary(
  project: JocaGithubProjectStatus,
  time: (iso: string) => string,
): ReadonlyArray<GithubSentence> {
  switch (project.state) {
    case "no-repository":
      return [msg("Only on this machine: it keeps no versions yet.")];
    case "unreadable":
      return [msg("The project's folder could not be read.")];
    case "elsewhere":
    case "github":
      return [
        ...(project.state === "elsewhere"
          ? [msg("It keeps versions, but not on GitHub.")]
          : againstGithub(project, time)),
        ...(project.changedFiles > 0 ? [msg("There are changes still to save.")] : []),
        ...otherMachines(project),
      ];
  }
}

function againstGithub(
  {
    addresses,
    ahead,
    behind,
    branch,
    checkedAt,
    confirmed,
    problem,
    sent,
  }: JocaGithubProjectStatus,
  time: (iso: string) => string,
): ReadonlyArray<GithubSentence> {
  if (addresses.length > 0) {
    return [
      msg`It reads from or sends to more than one place: ${{ addresses: addresses.join(", ") }}.`,
    ];
  }
  if (branch === null) return [msg("This folder is not on any branch.")];
  const failed = problem === null ? [] : [msg("GitHub did not answer now.")];
  if (checkedAt === null) return [...failed, msg("Still not known how it is on GitHub.")];
  const seen = confirmed ? [] : [...failed, msg`Seen at ${{ time: time(checkedAt) }}.`];
  if (sent === "never") {
    return [msg("This line of work was never sent to GitHub."), ...seen];
  }
  if (ahead === null || behind === null) {
    return [msg("Still not known how it is on GitHub."), ...seen];
  }
  if (ahead > 0 && behind > 0) {
    return [msg("There is work to send and newer work to bring."), ...seen];
  }
  if (behind > 0) return [msg("GitHub has a newer version."), ...seen];
  if (ahead > 0) return [msg("Saved here, still to send."), ...seen];
  return confirmed ? [msg("Saved and sent.")] : seen;
}

const otherMachines = ({ machines }: JocaGithubProjectStatus) =>
  machines.flatMap((machine): ReadonlyArray<GithubSentence> => {
    const { name } = machine;
    if (!machine.reached) return [msg`${{ name }} is not answering.`];
    return [
      ...(machine.unsent.length > 0
        ? [msg`There is a newer version on ${{ name }}, still to send.`]
        : []),
      ...(machine.changedFiles > 0 ? [msg`There are changes still to save on ${{ name }}.`] : []),
      ...(machine.sameFiles.length > 0
        ? [
            msg`Here and ${{ name }} changed the same files: ${{ files: machine.sameFiles.slice(0, 3).join(", ") }}.`,
          ]
        : []),
    ];
  });

/** Asks GitHub about each project, a few at a time, and gives each answer as it comes. */
export async function checkGithubProjects(input: {
  readonly projects: ReadonlyArray<JocaGithubProjectStatus>;
  readonly read: (projectId: ProjectId) => Promise<JocaGithubOutcome<JocaGithubProjectStatus>>;
  readonly onStatus: (status: JocaGithubProjectStatus) => void;
  /** False once a newer reading began, whose answers are the ones that count. */
  readonly isCurrent: () => boolean;
}): Promise<void> {
  const waiting = input.projects.filter(({ state }) => state === "github");
  const next = async (): Promise<void> => {
    const project = waiting.shift();
    if (project === undefined || !input.isCurrent()) return;
    const answer = await input.read(project.projectId);
    if (!input.isCurrent()) return;
    input.onStatus(
      answer._tag === "Success"
        ? answer.value
        : { ...project, confirmed: false, problem: answer.error },
    );
    return next();
  };
  await Promise.all([next(), next(), next()]);
}

/** The four words the first visit explains. */
export const GITHUB_WORDS: ReadonlyArray<{ readonly word: string; readonly meaning: string }> = [
  {
    word: msg("Repository"),
    meaning: msg("The project's folder kept on GitHub, with every version."),
  },
  {
    word: msg("Send (push)"),
    meaning: msg(
      "Puts the versions saved here on GitHub, so they are safe and on your other machines.",
    ),
  },
  {
    word: msg("Branch"),
    meaning: msg("A separate line of work, to try things without touching the main version."),
  },
  {
    word: msg("Pull request"),
    meaning: msg("A request to join a branch to the main version, with time to look first."),
  },
];
