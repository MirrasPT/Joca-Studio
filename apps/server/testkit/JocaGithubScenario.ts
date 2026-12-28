import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  EnvironmentId,
  EventId,
  type JocaGithubSyncInput,
  type JocaMainBranches,
  jocaMainBranchesKey,
  type JocaNotice,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";

import { makeMcpTestBaseLayer } from "./McpToolkitSupport.ts";
import * as ServerEnvironment from "../src/environment/ServerEnvironment.ts";
import * as Orchestrator from "../src/orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../src/orchestration-v2/ProjectStore.ts";
import * as PeerLinks from "../src/peer/PeerLinks.ts";
import * as PeerMcpClient from "../src/peer/PeerMcpClient.ts";
import * as ServerConfig from "../src/config.ts";
import * as ServerSettings from "../src/serverSettings.ts";
import * as SourceControlDiscovery from "../src/sourceControl/SourceControlDiscovery.ts";
import * as GitVcsDriver from "../src/vcs/GitVcsDriver.ts";
import * as JocaRegisto from "../src/joca/assistente/reg/registo/JocaRegisto.ts";
import * as JocaAvisos from "../src/joca/assistente/rotinas/avisos/JocaAvisos.ts";
import { changePersonSettings } from "../src/joca/definicoes/preferencias.ts";
import { GithubCredentialStore, layerSettingsStore } from "../src/joca/github/conta.ts";
import * as JocaGithub from "../src/joca/github/JocaGithub.ts";
import type { PeerAnswer, PeerRequest } from "../src/joca/github/pares.ts";

export const projectId = ProjectId.make("project:app");
export const threadId = ThreadId.make("thread:chat");
export const REMOTE = "https://github.com/dev/app.git";

/**
 * Without the push check of the app these tests may be run from (1.1.3 has one): it would ask the
 * person about each push to the folder that stands in for GitHub. Git here may only reach folders.
 */
const withoutRealPushCheck = (inherited: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
  const kept: Array<readonly [key: string, value: string]> = [];
  const rest = Object.fromEntries(
    Object.entries(inherited).filter(([name]) => !/^(?:GIT_CONFIG_|JOCA_GIT_ENVIO$)/u.test(name)),
  );
  for (let index = 0; index < Number(inherited.GIT_CONFIG_COUNT ?? 0); index += 1) {
    const key = inherited[`GIT_CONFIG_KEY_${index}`];
    const value = inherited[`GIT_CONFIG_VALUE_${index}`];
    if (key !== undefined && value !== undefined && !key.startsWith("hook.joca-envio.")) {
      kept.push([key, value]);
    }
  }
  return {
    ...rest,
    GIT_CONFIG_COUNT: String(kept.length),
    ...Object.fromEntries(
      kept.flatMap(([key, value], index) => [
        [`GIT_CONFIG_KEY_${index}`, key],
        [`GIT_CONFIG_VALUE_${index}`, value],
      ]),
    ),
  };
};

/**
 * A repository on `main` with a `work` branch, sent to a bare folder that stands in for GitHub,
 * and everything between the agent's call and that folder for real: Git, the rules, the settings.
 * Only commands that go to the network are led to the folder, so every address reads as GitHub's.
 */
export const scenario = <A, E>(
  body: (world: {
    readonly base: string;
    readonly folder: string;
    readonly git: (...args: ReadonlyArray<string>) => Effect.Effect<string>;
    readonly gitIn: (folder: string, ...args: ReadonlyArray<string>) => Effect.Effect<string>;
    /** What a branch or tag is on the stand-in for GitHub; "" when it is not there. */
    readonly onGithub: (ref: string, repository?: string) => Effect.Effect<string>;
    /** Another repository on the stand-in for GitHub. */
    readonly another: (repository: string) => Effect.Effect<string>;
    readonly write: (path: string, text: string) => Effect.Effect<void>;
    readonly read: (path: string) => Effect.Effect<string>;
    readonly commit: (text: string) => Effect.Effect<string>;
    readonly sync: (
      operation: JocaGithubSyncInput["operation"],
      ref: string,
      options?: Pick<JocaGithubSyncInput, "sourceRef" | "machine"> & {
        readonly requestId?: string;
        readonly joca?: JocaGithub.JocaGithub["Service"];
      },
    ) => Effect.Effect<string>;
    readonly joca: JocaGithub.JocaGithub["Service"];
    /** The service as the next start of the server builds it. */
    readonly restarted: Effect.Effect<JocaGithub.JocaGithub["Service"], never, Scope.Scope>;
    readonly account: GithubCredentialStore["Service"];
    /** What the person chose for this repository, from any machine. */
    readonly choose: (value: JocaMainBranches) => Effect.Effect<unknown>;
    readonly notices: Effect.Effect<ReadonlyArray<JocaNotice>>;
    readonly driver: GitVcsDriver.GitVcsDriver["Service"];
    /** Puts the project's own check before a push in place; Git skips one it may not run. */
    readonly hook: (body: string) => Effect.Effect<void>;
    /** Where this server keeps its own files. */
    readonly stateDir: string;
  }) => Effect.Effect<A, E, Scope.Scope>,
  options: {
    readonly main?: string;
    /** The linked machines' names; one Mac without this. */
    readonly machines?: ReadonlyArray<string>;
    readonly machine?: (request: PeerRequest) => Effect.Effect<PeerAnswer>;
  } = {},
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const base = (yield* fileSystem.makeTempDirectoryScoped({
      prefix: "joca-github-test-",
    })).replaceAll("\\", "/");
    const folder = `${base}/app`;
    const github = `${base}/github`;
    const main = options.main ?? "main";
    yield* fileSystem.makeDirectory(folder);
    yield* fileSystem.makeDirectory(`${github}/dev`, { recursive: true });
    // The settings, accounts and `gh` of whoever runs the tests stay out of them.
    const noSettings = `${base}/gitconfig`;
    yield* fileSystem.writeFileString(noSettings, "");
    // For every Git the driver starts, also from inside it, past the addresses led to the folder below.
    const environment: NodeJS.ProcessEnv = {
      ...withoutRealPushCheck(yield* HostProcess.Environment),
      GIT_ALLOW_PROTOCOL: "file",
      GIT_CONFIG_GLOBAL: noSettings,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
    };
    const layerGit = Layer.effect(
      GitVcsDriver.GitVcsDriver,
      Effect.map(GitVcsDriver.GitVcsDriver, (real) => ({
        ...real,
        execute: (input: GitVcsDriver.ExecuteGitInput) => {
          return real.execute(
            input.args.some((arg) => ["push", "fetch", "ls-remote"].includes(arg))
              ? {
                  ...input,
                  args: [
                    "-c",
                    `url.${github}/.insteadOf=https://github.com/`,
                    "-c",
                    `url.${github}/.insteadOf=git@github.com:`,
                    ...input.args,
                  ],
                }
              : input,
          );
        },
      })),
    );
    const { machine } = options;
    const layerMachines =
      machine === undefined
        ? Layer.empty
        : Layer.mergeAll(
            // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- a real link needs a second running server to sign in to; only its name is read here
            Layer.mock(PeerLinks.PeerLinks)({
              names: Effect.succeed(
                (options.machines ?? ["Mac"]).map((label, index) => ({
                  environmentId: EnvironmentId.make(`machine-${index}`),
                  label,
                })),
              ),
            }),
            Layer.succeed(PeerMcpClient.PeerMcpClient, {
              call: (input: { readonly arguments: Record<string, unknown> }) =>
                machine(input.arguments as PeerRequest),
            } as never),
          );
    const layer = JocaGithub.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          JocaAvisos.layer,
          JocaRegisto.layer,
          Layer.succeed(SourceControlDiscovery.SourceControlDiscovery, {
            discover: Effect.succeed({ versionControlSystems: [], sourceControlProviders: [] }),
          }),
          layerSettingsStore,
          layerMachines,
        ),
      ),
      Layer.provideMerge(layerGit),
      Layer.provideMerge(
        makeMcpTestBaseLayer({ name: "joca-github", prefix: "joca-github-config-", baseDir: base }),
      ),
      Layer.provideMerge(
        Layer.mergeAll(
          NodeCrypto.layer,
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make(() => Effect.die("no HTTP here")),
          ),
          Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
            getEnvironmentId: Effect.succeed(EnvironmentId.make("env-dev")),
          }),
        ),
      ),
    );
    return yield* Effect.gen(function* () {
      const driver = yield* GitVcsDriver.GitVcsDriver;
      const joca = yield* JocaGithub.JocaGithub;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const account = yield* GithubCredentialStore;
      const settings = yield* ServerSettings.ServerSettingsService;
      const avisos = yield* JocaAvisos.JocaAvisos;
      const projectStore = yield* ProjectStore.ProjectStoreV2;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const createdAt = "2026-01-01T00:00:00.000Z";
      yield* projectStore.apply({
        sequence: 1,
        eventId: EventId.make("seed:project"),
        aggregateKind: "project",
        aggregateId: projectId,
        occurredAt: createdAt,
        commandId: null,
        causationEventId: null,
        correlationId: null,
        metadata: {},
        type: "project.created",
        payload: {
          projectId,
          title: "App",
          workspaceRoot: folder,
          defaultModelSelection: null,
          scripts: [],
          createdAt,
          updatedAt: createdAt,
        },
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("seed:thread"),
        threadId,
        projectId,
        title: "Chat",
        modelSelection: {
          instanceId: ProviderInstanceId.make("claudeAgent"),
          model: "claude-test",
        },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      const run = (cwd: string, args: ReadonlyArray<string>) =>
        driver.execute({ operation: "test", cwd, args }).pipe(
          Effect.map(({ stdout }) => stdout.trim()),
          Effect.orDie,
        );
      const git = (...args: ReadonlyArray<string>) => run(folder, args);
      const commit = (text: string) =>
        git("commit", "--allow-empty", "-q", "-m", text).pipe(
          Effect.andThen(git("rev-parse", "HEAD")),
        );
      yield* run(base, ["init", "-q", "--bare", "-b", main, `${github}/dev/app.git`]);
      yield* git("init", "-q", "-b", main);
      yield* git("config", "user.name", "Dev");
      yield* git("config", "user.email", "dev@exemplo.pt");
      yield* git("config", "core.autocrlf", "false");
      yield* git("remote", "add", "origin", REMOTE);
      yield* commit("first");
      yield* git("push", "-q", "-u", "origin", main);
      yield* git("checkout", "-q", "-b", "work");
      const context = yield* Effect.context<
        Layer.Services<typeof JocaGithub.layer> | FileSystem.FileSystem
      >();
      let request = 0;
      return yield* body({
        base,
        folder,
        git,
        gitIn: (cwd, ...args) => run(cwd, args),
        commit,
        joca,
        account,
        driver,
        stateDir,
        hook: (body) =>
          Effect.gen(function* () {
            const path = `${folder}/.git/hooks/pre-push`;
            yield* fileSystem.writeFileString(path, `#!/bin/sh\n${body}\n`);
            yield* fileSystem.chmod(path, 0o755);
          }).pipe(Effect.orDie),
        restarted: Layer.build(Layer.fresh(JocaGithub.layer)).pipe(
          Effect.map((built) => Context.get(built, JocaGithub.JocaGithub)),
          Effect.provide(context),
          Effect.orDie,
        ),
        notices: avisos.todos,
        write: (path, text) =>
          fileSystem
            .makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true })
            .pipe(Effect.andThen(fileSystem.writeFileString(path, text)), Effect.orDie),
        read: (path) => fileSystem.readFileString(path).pipe(Effect.orDie),
        another: (repository) =>
          run(base, ["init", "-q", "--bare", "-b", main, `${github}/${repository}`]).pipe(
            Effect.as(`https://github.com/${repository}`),
          ),
        onGithub: (ref, repository = "dev/app.git") =>
          run(base, ["ls-remote", `https://github.com/${repository}`, ref]).pipe(
            Effect.map((line) => line.split("\t")[0]!),
          ),
        sync: (operation, ref, extra = {}) => {
          const { joca: service = joca, requestId = `request-${(request += 1)}`, ...more } = extra;
          return service
            .sync(
              { projectId, operation, ref, ...more, requestId },
              { threadId, folder: null, runtimeMode: "full-access" },
            )
            .pipe(
              Effect.map(({ state }) => state as string),
              Effect.catch((error) => Effect.succeed(error.detail)),
            );
        },
        choose: (value) =>
          changePersonSettings(new Map([[jocaMainBranchesKey("github.com/dev/app"), value]])).pipe(
            Effect.provideService(ServerSettings.ServerSettingsService, settings),
            Effect.orDie,
          ),
      });
    }).pipe(Effect.provide(layer), Effect.provideService(HostProcess.Environment, environment));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

export type World = Parameters<Parameters<typeof scenario>[0]>[0];
