/** The projects on GitHub: where each stands, and what an agent sends, brings, joins and publishes. */
import {
  type EnvironmentId,
  JocaGithubError,
  type JocaGithubMachine,
  type JocaGithubOverview,
  type JocaGithubProjectStatus,
  type JocaGithubSyncInput,
  type JocaGithubSyncResult,
  type OrchestrationProjectShell,
  type ProjectId,
  type RuntimeMode,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";

import * as PeerLinks from "../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../peer/PeerMcpClient.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as SourceControlDiscovery from "../../sourceControl/SourceControlDiscovery.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import { makeEnvio } from "./envio.ts";
import { definirAnotarEnvio } from "./enviosRegisto.ts";
import { JOCA_GITHUB_PEER_TOOL, PeerAnswer, type PeerRequest } from "./pares.ts";
import { makePedidos } from "./pedidos.ts";
import { makeRamos } from "./ramos.ts";
import {
  bringBranch,
  changedHere,
  type Destination,
  prepareSync,
  readGit,
  readRemote,
  readsFrom,
  unsentBranches,
} from "./repositorio.ts";

const MACHINE_ANSWERS_WITHIN = "10 seconds";
const MACHINE_SENDS_WITHIN = "10 minutes";

/** The agent that asks: its chat, and that chat's own copy of the project (null: the project's folder). */
export interface SyncCaller {
  readonly threadId: ThreadId;
  readonly folder: string | null;
  readonly runtimeMode: RuntimeMode;
}

export class JocaGithub extends Context.Service<
  JocaGithub,
  {
    /** As far as this machine knows, without asking GitHub. */
    readonly overview: Effect.Effect<JocaGithubOverview, JocaGithubError>;
    /** Asks GitHub and the linked machines now. */
    readonly status: (
      projectId: ProjectId,
      folder?: string,
    ) => Effect.Effect<JocaGithubProjectStatus, JocaGithubError>;
    readonly sync: (
      input: JocaGithubSyncInput,
      caller: SyncCaller,
    ) => Effect.Effect<JocaGithubSyncResult, JocaGithubError>;
    /** Answers another of the person's machines. */
    readonly answerPeer: (request: PeerRequest) => Effect.Effect<PeerAnswer, JocaGithubError>;
  }
>()("t3/joca/github/JocaGithub") {}

const refuse = (detail: string) => new JocaGithubError({ detail });

/** What GitHub last said about one branch, from one folder. */
interface Seen {
  readonly at: string;
  readonly version: string | null;
}

const nothingKnown = (project: OrchestrationProjectShell): JocaGithubProjectStatus => ({
  projectId: project.id,
  title: project.title,
  repository: null,
  repositoryKey: null,
  addresses: [],
  branch: null,
  changedFiles: 0,
  sent: "unknown",
  ahead: null,
  behind: null,
  confirmed: false,
  checkedAt: null,
  problem: null,
  protectedBranches: [],
  releasedBranches: [],
  mainKnown: true,
  machines: [],
  state: "unreadable",
});

const make = Effect.gen(function* () {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const fileSystem = yield* FileSystem.FileSystem;
  const projects = yield* ProjectService.ProjectService;
  const discovery = yield* SourceControlDiscovery.SourceControlDiscovery;
  const links = yield* Effect.serviceOption(PeerLinks.PeerLinks);
  const peer = yield* Effect.serviceOption(PeerMcpClient.PeerMcpClient);
  const ramos = yield* makeRamos;
  const pedidos = yield* makePedidos;
  const envio = yield* makeEnvio(ramos, pedidos);
  yield* Effect.acquireRelease(
    Effect.sync(() => definirAnotarEnvio(envio.anotarEnvio)),
    () => Effect.sync(() => definirAnotarEnvio(undefined)),
  );
  const lock = yield* Semaphore.make(1);
  const seen = new Map<string, Seen>();

  const projectOf = Effect.fnUntraced(function* (projectId: ProjectId) {
    const shell = yield* projects
      .getShell(projectId)
      .pipe(Effect.mapError(() => refuse("The project could not be read.")));
    return Option.isSome(shell) ? shell.value : yield* refuse("This project does not exist here.");
  });

  const askMachine = Effect.fn("JocaGithub.askMachine")(function* (
    environmentId: EnvironmentId,
    request: PeerRequest,
    runtimeMode: RuntimeMode,
  ) {
    if (Option.isNone(peer)) return yield* refuse("This machine has no linked machines.");
    return yield* peer.value
      .call({
        environmentId,
        tool: JOCA_GITHUB_PEER_TOOL,
        arguments: { ...request },
        limits: { runtimeMode, interactionMode: "default" },
        success: PeerAnswer,
      })
      .pipe(
        Effect.timeout(request.send === undefined ? MACHINE_ANSWERS_WITHIN : MACHINE_SENDS_WITHIN),
        Effect.mapError((error) => refuse(error.message)),
      );
  });

  /** The linked machines, each by a name no other has. */
  const linkedMachines = Effect.gen(function* () {
    if (Option.isNone(links)) return [];
    const all = yield* links.value.names;
    return all.map(({ environmentId, label }) => ({
      environmentId,
      label,
      name: all.some((other) => other.label === label && other.environmentId !== environmentId)
        ? `${label} (${environmentId})`
        : label,
    }));
  }).pipe(Effect.mapError(() => refuse("The linked machines could not be read.")));

  /** Asks each linked machine about a repository; one that does not answer is named as such. */
  const machinesWith = Effect.fn("JocaGithub.machinesWith")(function* (
    repository: string,
    mine: ReadonlyArray<string>,
  ) {
    if (Option.isNone(peer)) return [];
    const names = yield* linkedMachines.pipe(Effect.orElseSucceed(() => []));
    const here = new Set(mine);
    return yield* Effect.forEach(
      names,
      ({ environmentId, name }) =>
        askMachine(environmentId, { repository }, "approval-required").pipe(
          Effect.map((answer): JocaGithubMachine => ({
            name,
            reached: true,
            unsent: answer.unsent,
            changedFiles: answer.changedFiles,
            sameFiles: answer.files.filter((file) => here.has(file)),
          })),
          Effect.orElseSucceed((): JocaGithubMachine => ({
            name,
            reached: false,
            unsent: [],
            changedFiles: 0,
            sameFiles: [],
          })),
        ),
      { concurrency: 4 },
    );
  });
  const statusOf = Effect.fn("JocaGithub.statusOf")(
    function* (project: OrchestrationProjectShell, folder: string, fresh: boolean) {
      const changes = yield* readGit(git, folder, ["status", "--porcelain"]);
      const empty = nothingKnown(project);
      if (changes === null) {
        // A folder Git does not know keeps no versions; one it cannot read is another matter.
        const isFolder = yield* fileSystem.exists(folder).pipe(Effect.orElseSucceed(() => false));
        const hasGit = yield* fileSystem
          .exists(`${folder}/.git`)
          .pipe(Effect.orElseSucceed(() => true));
        return isFolder && !hasGit ? { ...empty, state: "no-repository" as const } : empty;
      }
      const { branches, released } = yield* ramos.protectedBranches(project.id, folder, !fresh);
      const branch = yield* git.readCurrentBranch(folder);
      const destination = yield* readRemote(git, folder);
      const base = {
        ...empty,
        protectedBranches: branches,
        releasedBranches: released,
        branch,
        changedFiles: changes === "" ? 0 : changes.split("\n").length,
      };
      if (destination === null) return { ...base, state: "elsewhere" as const };
      const checked = yield* compare(folder, destination, branch, fresh);
      const mine = fresh ? yield* changedHere(git, folder, destination.name) : null;
      return {
        ...base,
        ...checked,
        repository: destination.repository,
        repositoryKey: destination.key,
        addresses: destination.addresses,
        machines:
          mine === null
            ? []
            : yield* machinesWith(destination.key, [...mine.unsaved, ...mine.unsent]),
        state: destination.repository === null ? ("elsewhere" as const) : ("github" as const),
      };
    },
    (effect, project) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("A project's GitHub state could not be read", {
            projectId: project.id,
            cause,
          }).pipe(Effect.as(nothingKnown(project))),
        ),
      ),
  );

  /** How the branch here compares with what GitHub says now, or said when last asked. */
  const compare = Effect.fnUntraced(function* (
    folder: string,
    destination: Destination,
    branch: string | null,
    fresh: boolean,
  ) {
    const unknown = {
      sent: "unknown" as const,
      ahead: null,
      behind: null,
      confirmed: false,
      checkedAt: null,
      problem: null,
    };
    // Several addresses have no one answer.
    if (branch === null || destination.push.length !== 1) return unknown;
    const key = [folder, branch, ...destination.push].join("\n");
    const signIn = yield* ramos.signInTo(destination);
    const asked = fresh
      ? yield* bringBranch(git, folder, signIn, readsFrom(destination), branch).pipe(Effect.result)
      : null;
    if (asked?._tag === "Success") {
      seen.set(key, { at: DateTime.formatIso(yield* DateTime.now), version: asked.success });
      if (seen.size > 1000) seen.delete(seen.keys().next().value!);
    }
    const last = seen.get(key);
    const how = {
      confirmed: asked?._tag === "Success",
      checkedAt: last?.at ?? null,
      problem: asked?._tag === "Failure" ? asked.failure.detail : null,
    };
    if (last === undefined) return { ...unknown, ...how };
    if (last.version === null) return { ...unknown, ...how, sent: "never" as const };
    const counts = yield* readGit(git, folder, [
      "rev-list",
      "--left-right",
      "--count",
      `HEAD...${last.version}`,
    ]);
    const [ahead, behind] = counts?.split(/\s+/u).map(Number) ?? [];
    return { ...how, sent: "yes" as const, ahead: ahead ?? null, behind: behind ?? null };
  });

  /** Has a linked machine send the branch it still has, so it can be brought here. */
  const sendFromMachine = Effect.fnUntraced(function* (
    name: string,
    destination: Destination,
    branch: string,
    runtimeMode: RuntimeMode,
  ) {
    const machines = yield* linkedMachines;
    const exact = machines.filter((machine) => machine.name === name);
    const [machine, other] =
      exact.length > 0 ? exact : machines.filter(({ label }) => label === name);
    if (machine === undefined) return yield* refuse(`No linked machine is called ${name}.`);
    if (other !== undefined) {
      const choices = machines.filter(({ label }) => label === machine.label);
      return yield* refuse(
        `More than one linked machine is called ${machine.label}. Ask the person which one, and use its full name: ${choices.map((choice) => choice.name).join(", ")}.`,
      );
    }
    yield* envio.canSend(destination);
    const { refused } = yield* askMachine(
      machine.environmentId,
      { repository: destination.key, send: branch },
      runtimeMode,
    );
    if (refused !== undefined) return yield* refuse(`${name} did not send it: ${refused}`);
  });

  const sendForPeer = Effect.fnUntraced(function* (
    shell: OrchestrationProjectShell,
    destination: Destination,
    branch: string,
  ) {
    yield* envio.canSend(destination);
    const folder = shell.workspaceRoot;
    yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const { versions, run } = yield* prepareSync(
          git,
          fileSystem,
          { operation: "push", ref: branch },
          { cwd: folder, destination, signIn: yield* ramos.signInTo(destination) },
        );
        yield* run.pipe(
          Effect.provideService(GitVcsDriver.PinnedPush, {
            commit: versions[0]!,
            ref: `refs/heads/${branch}`,
            urls: destination.push,
          }),
        );
        yield* pedidos.keepSent(destination.key, branch, versions[0]!);
      }),
    );
  });

  return JocaGithub.of({
    overview: Effect.gen(function* () {
      const shells = yield* projects
        .listShells()
        .pipe(Effect.mapError(() => refuse("The projects could not be read.")));
      const { account, statuses } = yield* Effect.all(
        {
          account: discovery.discover.pipe(
            Effect.map(({ sourceControlProviders }) => {
              const auth = sourceControlProviders.find(({ kind }) => kind === "github")?.auth;
              return auth?.status === "authenticated"
                ? Option.getOrElse(auth.account, () => "GitHub")
                : null;
            }),
          ),
          statuses: Effect.forEach(shells, (shell) => statusOf(shell, shell.workspaceRoot, false), {
            concurrency: 4,
          }),
        },
        { concurrency: 2 },
      );
      return { account, projects: statuses };
    }).pipe(Effect.withSpan("JocaGithub.overview")),

    status: Effect.fn("JocaGithub.status")(function* (projectId, folder) {
      const project = yield* projectOf(projectId);
      return yield* statusOf(project, folder ?? project.workspaceRoot, true);
    }),

    sync: Effect.fn("JocaGithub.sync")(function* (input, caller) {
      const project = yield* projectOf(input.projectId);
      const folder = caller.folder ?? project.workspaceRoot;
      return yield* lock.withPermits(1)(
        Effect.gen(function* () {
          const destination = yield* readRemote(git, folder);
          if (destination === null || destination.repository === null) {
            return yield* refuse("This project is not on GitHub yet.");
          }
          const { repository } = destination;
          const { operation } = input;
          if (operation === "push" || operation === "publish" || operation === "delete") {
            yield* envio.canSend(destination);
          }
          // The same id in another folder, or to another place, is another request.
          const request = pedidos.request([
            caller.threadId,
            input.requestId,
            input.projectId,
            folder,
            destination.name,
            ...destination.push,
            operation,
            input.ref,
            input.sourceRef ?? "",
            input.machine ?? "",
          ]);
          const before = yield* request.find;
          /** What to add when the branch or tag went on after the version a request was about. */
          const newerWork = Effect.fnUntraced(function* (sent: string | undefined) {
            if (operation !== "push" && operation !== "publish") return "";
            const now = yield* readGit(git, folder, [
              "rev-parse",
              "--verify",
              "--quiet",
              `refs/${operation === "publish" ? "tags" : "heads"}/${input.ref}`,
            ]);
            return now === null || now === sent
              ? ""
              : ` ${input.ref} has newer versions here, still to send: call again with a new requestId.`;
          });
          if (before !== null && before.detail !== null) {
            return {
              state: "done" as const,
              detail: `${before.detail}: this request was already done before, and nothing was done now.${yield* newerWork(before.versions[0])}`,
            };
          }
          if (operation === "pull" && input.machine !== undefined) {
            yield* sendFromMachine(input.machine, destination, input.ref, caller.runtimeMode);
          }
          const prepared = yield* prepareSync(
            git,
            fileSystem,
            { ...input, operation },
            {
              cwd: folder,
              destination,
              signIn: yield* ramos.signInTo(destination),
              ...(before === null || before.versions.length === 0
                ? {}
                : { earlier: before.versions }),
            },
          );
          const { versions } = prepared;
          const detail = `${operation} ${input.ref} (${repository})`;
          if (!prepared.done) {
            yield* request.keep(versions, null);
            yield* prepared.run.pipe(
              // The driver compares the addresses once more as the push leaves.
              Effect.provideService(GitVcsDriver.PinnedPush, {
                commit: operation === "delete" ? "" : (versions[0] ?? ""),
                ref: `refs/${operation === "publish" ? "tags" : "heads"}/${input.ref}`,
                urls: destination.push,
              }),
            );
            if (operation === "push") {
              yield* pedidos.keepSent(destination.key, input.ref, versions[0]!);
            }
          }
          // It happened. Without this record, the same request looks at GitHub again and finds it done.
          yield* request
            .keep(versions, detail)
            .pipe(Effect.catch((error) => Effect.logWarning(error.detail)));
          return {
            state: "done" as const,
            detail: `${detail}${before === null ? "" : yield* newerWork(versions[0])}`,
          };
        }),
      );
    }),

    answerPeer: Effect.fn("JocaGithub.answerPeer")(function* (request) {
      const shells = yield* projects
        .listShells()
        .pipe(Effect.mapError(() => refuse("The projects could not be read.")));
      const unsent = new Map<string, number>();
      const files = new Set<string>();
      let changedFiles = 0;
      let refused = request.send === undefined ? undefined : `it has no ${request.send} to send.`;
      const visited = new Set<string>();
      for (const shell of shells) {
        const destination = yield* readRemote(git, shell.workspaceRoot);
        if (destination === null || destination.key !== request.repository) continue;
        const folders = [
          ...(
            (yield* readGit(git, shell.workspaceRoot, ["worktree", "list", "--porcelain"])) ?? ""
          ).matchAll(/^worktree (.+)$/gmu),
        ].map((match) => match[1]!);
        if (folders[0] === undefined || visited.has(folders[0])) continue;
        visited.add(folders[0]);
        if (request.send !== undefined && refused !== undefined) {
          refused = yield* sendForPeer(shell, destination, request.send).pipe(
            Effect.as(undefined),
            Effect.catch((error) => Effect.succeed(error.detail)),
          );
        }
        for (const { branch, versions } of yield* unsentBranches(
          git,
          shell.workspaceRoot,
          destination.name,
          Effect.fnUntraced(function* (remote, branch) {
            const to =
              remote === destination.name
                ? destination
                : yield* readRemote(git, shell.workspaceRoot, remote);
            if (to === null) return null;
            return (yield* pedidos.lastSent(to.key, branch))?.version ?? null;
          }),
        )) {
          unsent.set(branch, Math.max(versions, unsent.get(branch) ?? 0));
        }
        for (const folder of folders.slice(0, 10)) {
          const mine = yield* changedHere(git, folder, destination.name);
          changedFiles += mine.unsaved.length;
          for (const file of [...mine.unsaved, ...mine.unsent]) files.add(file);
        }
      }
      return {
        unsent: [...unsent].map(([branch, versions]) => ({ branch, versions })),
        changedFiles,
        files: [...files].slice(0, 500),
        ...(refused === undefined ? {} : { refused }),
      };
    }),
  });
});

export const layer = Layer.effect(JocaGithub, make);
