// oxlint-disable effecttsgo/node-builtin-import -- the separator of this machine's path.
import * as NodePath from "node:path";

import { assert } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  EnvironmentId,
  EventId,
  type JocaGithubOverview,
  type JocaGithubSyncInput,
  type JocaMainBranches,
  jocaMainBranchesKey,
  type JocaNotice,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import type * as SourceControlProvider from "@t3tools/source-control-core/server/SourceControlProvider";
import * as SourceControlRateLimit from "@t3tools/source-control-core/server/SourceControlRateLimit";
import { driver as githubDriver } from "@t3tools/source-control-github/server/driver";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type * as Scope from "effect/Scope";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpRouter from "effect/http/HttpRouter";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { makeMcpTestBaseLayer } from "./McpToolkitSupport.ts";
import * as ServerEnvironment from "../src/environment/ServerEnvironment.ts";
import * as Orchestrator from "../src/orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../src/orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "../src/orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../src/peer/PeerLinks.ts";
import * as PeerMcpClient from "../src/peer/PeerMcpClient.ts";
import * as ServerConfig from "../src/config.ts";
import type { abrirInteiros } from "../src/joca/avisos/inteiros.ts";
import * as ServerSettings from "../src/serverSettings.ts";
import * as SourceControlDiscovery from "../src/sourceControl/SourceControlDiscovery.ts";
import * as SourceControlProviderRegistry from "../src/sourceControl/SourceControlProviderRegistry.ts";
import * as GitVcsDriver from "../src/vcs/GitVcsDriver.ts";
import * as JocaRegisto from "../src/joca/assistente/reg/registo/JocaRegisto.ts";
import * as JocaRegras from "../src/joca/assistente/reg/regras/JocaRegras.ts";
import { layerTravao } from "../src/joca/assistente/reg/regras/travaoRegisto.ts";
import * as Reg from "../src/joca/assistente/reg/tipos.ts";
import * as JocaAvisos from "../src/joca/assistente/rotinas/avisos/JocaAvisos.ts";
import * as JocaAssistentes from "../src/joca/assistentes/JocaAssistentes.ts";
import { comAssistenteDeTeste } from "../src/joca/assistentes/testkit.ts";
import { changePersonSettings } from "../src/joca/definicoes/preferencias.ts";
import * as BarreiraDoGit from "../src/joca/github/barreira.ts";
import { barreiraDoGit } from "../src/joca/github/barreiraRegisto.ts";
import { guardarChamadaPorMcp } from "../src/joca/github/chamadasMcp.ts";
import { GithubCredentialStore, layerSettingsStore } from "../src/joca/github/conta.ts";
import * as JocaGithub from "../src/joca/github/JocaGithub.ts";
import type { PeerAnswer, PeerRequest } from "../src/joca/github/pares.ts";
import { RespostasDoGithub } from "../src/joca/github/publico.ts";
import * as JocaPermissoes from "../src/joca/permissoes/JocaPermissoes.ts";
import * as JocaPermissoesMotor from "../src/joca/permissoes/JocaPermissoesMotor.ts";

export const projectId = ProjectId.make("project:app");
export const threadId = ThreadId.make("thread:chat");
export const REMOTE = "https://github.com/dev/app.git";

type Pulls = ReadonlyArray<object> | "no answer";

/**
 * Without the push check of the app these tests may be run from: it would ask the person about
 * each push to the folder that stands in for GitHub. Git here may only reach folders.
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
    /** `call`: the id Claude gives it, to say later that it ended. */
    readonly terminal: (command: string, call?: string) => Effect.Effect<string>;
    /** Git run by the chat's agent, whatever the text of its command was: what it says on failing. */
    readonly agentGit: (
      args: ReadonlyArray<string>,
      environment?: Record<string, string>,
    ) => Effect.Effect<string | null>;
    /**
     * The same question from Codex, which asks instead of being stopped: what it is answered.
     * `call`: the id the request names, as `ended` is told later; `driver`: who else asks so.
     */
    readonly codex: (command: string, call?: string, driver?: string) => Effect.Effect<string>;
    /** That provider saying the command of `call` is over. */
    readonly ended: (call: string, status?: string, driver?: string) => Effect.Effect<void>;
    /** A tool of another server, asked by Claude's brake. */
    readonly tool: (name: string, args: Record<string, unknown>) => Effect.Effect<string>;
    /** The same call as Codex and Gemini ask about it. */
    readonly otherAgent: (
      name: string,
      args: Record<string, unknown>,
      fullAccess?: boolean,
    ) => Effect.Effect<string>;
    /** An older Git, without the hook, enters or leaves the path the app reads while it runs. */
    readonly oldGit: (there: boolean) => Effect.Effect<void>;
    readonly overview: Effect.Effect<JocaGithubOverview>;
    readonly permissions: JocaPermissoes.JocaPermissoes["Service"];
    readonly rules: Reg.JocaRegras["Service"];
    readonly sql: SqlClient.SqlClient;
    readonly decide: (decision: "approve" | "decline") => Effect.Effect<void>;
    /** What the person chose for this repository, from any machine. */
    readonly choose: (value: JocaMainBranches) => Effect.Effect<unknown>;
    readonly notices: Effect.Effect<ReadonlyArray<JocaNotice>>;
    readonly driver: GitVcsDriver.GitVcsDriver["Service"];
    /** Puts the project's own check before a push in place; Git skips one it may not run. */
    readonly hook: (body: string) => Effect.Effect<void>;
    /** Where this server keeps its own files. */
    readonly stateDir: string;
    /** The GitHub provider that opens pull requests, over the stand-in for GitHub's API. */
    readonly provider: SourceControlProvider.SourceControlProvider["Service"];
    /** Every pull request opened, as the path it was sent to. */
    readonly opened: ReadonlyArray<string>;
  }) => Effect.Effect<A, E, Scope.Scope | Effect.Services<typeof abrirInteiros>>,
  options: {
    readonly main?: string;
    /** The chat is an assistant's permanent one. */
    readonly assistant?: boolean;
    readonly visibility?: "public" | "private" | "unknown";
    /** When the chat began, on the server's clock. */
    readonly now?: string;
    /** What GitHub lists for a head branch, by repository: its open pull requests. */
    readonly pulls?: Pulls | ((repository: string) => Pulls);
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
    if (options.now !== undefined) yield* TestClock.setTime(Date.parse(options.now));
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
    const pathName =
      Object.keys(environment).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
    const path = environment[pathName] ?? "";
    const old = `${base}/old`;
    yield* fileSystem.makeDirectory(old);
    yield* fileSystem.writeFileString(`${old}/git`, "#!/bin/sh\necho git version 2.53.0\n", {
      mode: 0o755,
    });
    yield* fileSystem.writeFileString(`${old}/git.cmd`, "@echo git version 2.53.0\r\n");
    const layerGit = Layer.effect(
      GitVcsDriver.GitVcsDriver,
      Effect.map(GitVcsDriver.GitVcsDriver, (real) => ({
        ...real,
        execute: (input: GitVcsDriver.ExecuteGitInput) => {
          return real.execute(
            input.args.some((arg) => ["push", "fetch", "ls-remote"].includes(arg)) ||
              // The terminal's rule asks where a push really arrives, to know it again in Git's hook.
              (input.args.includes("get-url") && !input.args.includes("--"))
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
    const opened: Array<string> = [];
    const answer = (request: HttpClientRequest.HttpClientRequest) => {
      const path = new URL(request.url).pathname;
      if (path.endsWith("/pulls")) {
        if (request.method === "POST") {
          opened.push(path);
          return Response.json({ number: 1 }, { status: 201 });
        }
        const { pulls = [] } = options;
        const listed =
          typeof pulls === "function" ? pulls(path.split("/").slice(2, 4).join("/")) : pulls;
        return listed === "no answer" ? new Response(null, { status: 500 }) : Response.json(listed);
      }
      return options.visibility === "public"
        ? Response.json({ private: false })
        : new Response(null, { status: options.visibility === "unknown" ? 500 : 404 });
    };
    const layerHttp = Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.succeed(HttpClientResponse.fromWeb(request, answer(request))),
      ),
    );
    // The real provider, with this Git and an invented account: no `gh` of whoever runs the tests.
    const layerProvider = Layer.effect(
      SourceControlProviderRegistry.SourceControlProviderRegistry,
      Effect.gen(function* () {
        const registry = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
        const git = yield* GitVcsDriver.GitVcsDriver;
        const output = (stdout: string) => TestSourceControlHost.processOutput(stdout);
        const { sourceControl } = yield* githubDriver.make.pipe(
          Effect.provide(
            Layer.mergeAll(
              TestSourceControlHost.layer({
                process: {
                  run: ({ args, command, cwd, operation }) =>
                    command === "git"
                      ? git.execute({ args, cwd, operation, allowNonZeroExit: true }).pipe(
                          Effect.map((done) => ({
                            ...output(done.stdout),
                            exitCode: done.exitCode,
                          })),
                          Effect.orDie,
                        )
                      : Effect.succeed(output(args[0] === "auth" ? "invented-token" : "")),
                },
              }),
              SourceControlRateLimit.layer,
              layerHttp,
              NodeCrypto.layer,
            ),
          ),
        );
        return { ...registry, resolve: () => Effect.succeed(sourceControl) };
      }),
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
    const layer = Layer.mergeAll(
      JocaGithub.layer,
      layerTravao,
      HttpRouter.serve(BarreiraDoGit.layer, { disableListenLog: true, disableLogger: true }).pipe(
        Layer.provide(NodeHttpServer.layerTest),
      ),
    ).pipe(
      Layer.provideMerge(JocaRegras.layer),
      Layer.provideMerge(JocaPermissoes.layer),
      Layer.provideMerge(JocaAssistentes.layer),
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
      Layer.provideMerge(layerProvider),
      Layer.provideMerge(layerGit),
      Layer.provideMerge(
        makeMcpTestBaseLayer({ name: "joca-github", prefix: "joca-github-config-", baseDir: base }),
      ),
      Layer.provideMerge(
        Layer.mergeAll(
          layerHttp,
          NodeCrypto.layer,
          Layer.succeed(RespostasDoGithub, {
            publico: () =>
              Effect.succeed(
                options.visibility === "unknown" ? null : options.visibility === "public",
              ),
            escreve: (repository) => Effect.succeed(repository === "dev/app"),
          }),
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
      const registry = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
      const provider = yield* registry.resolve({ cwd: folder }).pipe(Effect.orDie);
      const account = yield* GithubCredentialStore;
      const rules = yield* Reg.JocaRegras;
      const settings = yield* ServerSettings.ServerSettingsService;
      // The cards are read here in English, whatever language this computer is in.
      yield* settings.updatePersonEntries((dela) => ({
        ...dela,
        language: { value: '"en"', revision: 1, updatedAt: "2026-01-01T00:00:00.000Z" },
      }));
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
      const sql = yield* SqlClient.SqlClient;
      if (options.assistant === true) {
        const { assistantId } = yield* comAssistenteDeTeste("bia", { name: "Bia" });
        yield* sql`
          UPDATE assistants SET main_thread_id = ${threadId} WHERE assistant_id = ${assistantId}
        `;
      }
      const threads = yield* ThreadManagementService.ThreadManagementService;
      let question = "";
      let asked: { readonly driver: string; readonly nativeId: string } | null = null;
      const answers: Array<string> = [];
      const motor = yield* JocaPermissoesMotor.make.pipe(
        Effect.provideService(ThreadManagementService.ThreadManagementService, {
          ...threads,
          getThreadRecords: () =>
            Effect.succeed({
              turnItems: [
                {
                  type: "approval_request",
                  requestKind: "command",
                  prompt: question,
                  callArguments: JSON.stringify({
                    command: question.replace(/\ncwd [^\n]+$/u, ""),
                    cwd: folder,
                  }),
                  nativeItemRef: asked === null ? null : { ...asked, strength: "strong" },
                },
              ],
            } as never),
          dispatch: (command) =>
            Effect.sync(() => {
              if (command.type === "runtime-request.respond" && "decision" in command) {
                answers.push(String(command.decision));
              }
              return {} as never;
            }),
        }),
      );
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
        provider,
        opened,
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
        terminal: (command, call) =>
          rules
            .decidir({
              threadId,
              superficie: "claude",
              ferramenta: "Bash",
              argumentos: { command },
              pasta: folder,
              ...(call === undefined ? {} : { chamada: call }),
            })
            .pipe(Effect.map(({ _tag }) => _tag)),
        tool: (name, args) =>
          rules
            .decidir({ threadId, superficie: "claude", ferramenta: name, argumentos: args })
            .pipe(Effect.map(({ _tag }) => _tag)),
        otherAgent: (name, args, fullAccess = false) =>
          Effect.gen(function* () {
            question = "Allow this tool?";
            asked = null;
            answers.length = 0;
            const id = `request-mcp-${(request += 1)}`;
            guardarChamadaPorMcp(id, {
              ferramenta: name,
              argumentos: args,
              soPelaRegra: fullAccess,
            });
            yield* motor.tratarPedidoDoFornecedor(threadId, {
              id,
              kind: "mcp-elicitation",
              status: "pending",
              responseCapability: { type: "live", supportsFeedback: false },
            } as never);
            return answers.join() || "left to the person";
          }),
        codex: (command, call, driver = "codex") =>
          Effect.gen(function* () {
            question = `${command}\ncwd ${folder}`;
            asked = call === undefined ? null : { driver, nativeId: call };
            answers.length = 0;
            yield* motor.tratarPedidoDoFornecedor(threadId, {
              id: "request-1",
              kind: "command",
              status: "pending",
              responseCapability: { type: "live", supportsFeedback: true },
            } as never);
            return answers.join() || "left to the person";
          }),
        ended: (call, status = "completed", driver = "codex") =>
          motor.aoEvento({
            type: "turn-item.updated",
            threadId,
            payload: {
              type: "command_execution",
              status,
              nativeItemRef: { driver, nativeId: call, strength: "strong" },
            },
          } as never),
        agentGit: (args, environment = {}) => {
          const given = Object.entries(barreiraDoGit()?.ambiente(threadId) ?? {});
          return driver
            .execute({
              operation: "test",
              cwd: folder,
              args,
              allowNonZeroExit: true,
              env: {
                ...Object.fromEntries(given.map(([name, value]) => [name, Redacted.value(value)])),
                ...environment,
              },
            })
            .pipe(
              Effect.map(({ exitCode, stderr }) => (Number(exitCode) === 0 ? null : stderr)),
              Effect.orDie,
            );
        },
        permissions: yield* JocaPermissoes.JocaPermissoes,
        rules,
        sql,
        overview: joca.overview.pipe(Effect.orDie),
        oldGit: (there) =>
          Effect.sync(() => {
            environment[pathName] = there ? `${path}${NodePath.delimiter}${old}` : path;
          }),
        decide: (decision) =>
          Effect.gen(function* () {
            const waiting = (yield* avisos.todos).find(
              ({ status, action }) => status === "open" && action?.type === "rule",
            )?.action;
            assert(waiting?.type === "rule");
            yield* rules.decidirPedido({ requestId: waiting.requestId, decision });
          }).pipe(Effect.orDie),
        choose: (value) =>
          changePersonSettings(new Map([[jocaMainBranchesKey("github.com/dev/app"), value]])).pipe(
            Effect.provideService(ServerSettings.ServerSettingsService, settings),
            Effect.orDie,
          ),
      });
    }).pipe(Effect.provide(layer), Effect.provideService(HostProcess.Environment, environment));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

export type World = Parameters<Parameters<typeof scenario>[0]>[0];
