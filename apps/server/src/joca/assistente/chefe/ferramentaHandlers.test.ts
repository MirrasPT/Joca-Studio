// JOCA: JOCA-CHEFE
import { assert, it } from "@effect/vitest";
import {
  EnvironmentId,
  OrchestratorMcpFailure,
  type OrchestratorMcpRequestSecretInput,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientResponse } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { ServerSecretStore } from "../../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../../config.ts";
import * as McpInvocationContext from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../../../mcp/McpToolAccess.testkit.ts";
import * as OrchestratorMcpService from "../../../mcp/OrchestratorMcpService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import { SecretRequests } from "../../../secrets/SecretRequests.ts";
import { JocaOverviewToolkit } from "./ferramenta.ts";
import * as JocaOverviewHandlers from "./ferramentaHandlers.ts";
import { JocaChefe } from "./JocaChefe.ts";
import { ficheiroVazio } from "./tipos.ts";

const threadId = ThreadId.make("thread:joca");
const secondaryId = ThreadId.make("thread:secondary");

// The one connection the secret store holds, made up.
const ligacaoDeTeste = [
  '{"versao":1,"id":"tasks-gestor","nome":"Gestor",',
  '"endereco":"https://tarefas.example.com/api/v1","ficha":"fixture-token"}',
].join("");

const chamar = (scope: {
  readonly joca?: boolean;
  readonly jocaRotina?: boolean;
  readonly subagent?: boolean;
  readonly secondary?: boolean;
  readonly gmail?: "personal" | "trabalho";
  // JOCA: JOCA-V2 — any tool of the toolkit, with its input.
  readonly tool?: { readonly name: string; readonly input: unknown };
  /** TAREFAS: the private cards opened, and what was saved. */
  readonly cartoes?: Array<OrchestratorMcpRequestSecretInput>;
  readonly guardado?: Map<string, string>;
}) =>
  Effect.gen(function* () {
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("environment:joca"),
        requestNamespace: "provider:joca",
        thread: {
          threadId: scope.secondary ? secondaryId : threadId,
          providerSessionId: "provider:joca",
          providerInstanceId: ProviderInstanceId.make("codex"),
          ...(scope.subagent ? { subagent: true } : {}),
        },
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
        ...(scope.joca === undefined ? {} : { joca: scope.joca }),
        ...(scope.jocaRotina === undefined ? {} : { jocaRotina: scope.jocaRotina }),
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
        getShellSnapshot: () =>
          Effect.succeed({
            threads: [liveThreadShell(secondaryId), liveThreadShell(threadId)],
          } as never),
      }),
      Layer.mock(ProjectService.ProjectService)({
        getByWorkspaceRoot: () =>
          Effect.succeedSome({ id: ProjectId.make("project:joca") } as never),
        listPage: () =>
          Effect.succeed({
            projects: [
              { id: ProjectId.make("project:loja"), title: "Loja", archivedAt: null } as never,
            ],
            nextCursor: null,
          }),
      }),
      Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({
        listThreads: () =>
          Effect.succeed({ projectId: null, currentThreadId: null, threads: [] } as never),
        requestSecret: (_scope, input) =>
          Effect.sync(() => {
            scope.cartoes?.push(input);
            return { status: "saved" as const, secretRef: "secret-ref:teste" as never };
          }),
      }),
      Layer.mock(SecretRequests)({ consume: () => Effect.succeed("ficha-nova") }),
      ServerConfig.layerTest("/fixture", "/fixture").pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Path.layer,
            FileSystem.layerNoop({
              exists: () => Effect.succeed(true),
              makeDirectory: () => Effect.void,
              chmod: () => Effect.void,
            }),
          ),
        ),
      ),
      Layer.mock(ChildProcessSpawner.ChildProcessSpawner)({
        spawn: (command) => {
          assert(ChildProcess.isStandardCommand(command));
          assert.deepStrictEqual(command.args.slice(0, 5), [
            "gmail",
            "users",
            "messages",
            "get",
            "--params",
          ]);
          assert.include(String(command.args[5]), '"userId":"me"');
          const suffix = scope.gmail === "trabalho" ? "gws-trabalho" : "gws";
          const configDir = command.options.env?.GOOGLE_WORKSPACE_CLI_CONFIG_DIR;
          assert.strictEqual(
            typeof configDir === "string" && configDir.split(/[\\/]/).at(-1),
            suffix,
          );
          assert.notProperty(command.options.env, "GOOGLE_WORKSPACE_CLI_TOKEN");
          const stdout = Stream.make(
            new TextEncoder().encode(
              '{"id":"fixture","payload":{"mimeType":"multipart/alternative","parts":[{"mimeType":"text/plain","body":{"data":"SG9sYQ"}}]}}',
            ),
          );
          return Effect.succeed(
            ChildProcessSpawner.makeHandle({
              pid: ChildProcessSpawner.ProcessId(1),
              isRunning: Effect.succeed(false),
              kill: () => Effect.void,
              stdin: Sink.drain,
              stdout,
              stderr: Stream.empty,
              all: stdout,
              getInputFd: () => Sink.drain,
              getOutputFd: () => Stream.empty,
              unref: Effect.succeed(Effect.void),
              exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
              exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(0) }),
            }),
          );
        },
      }),
      // JOCA: JOCA-V2
      SecureRandom.layerWebCrypto,
      Layer.mock(JocaChefe)({
        lerFicheiro: Effect.succeed(ficheiroVazio()),
        paraAtividade: Effect.succeed([
          {
            environmentId: null,
            machine: null,
            threadId: ThreadId.make("thread:loja"),
            projectId: ProjectId.make("project:loja"),
            title: "Checkout",
            task: "Corrige o botão",
            state: "waiting",
            launchedAt: "2026-12-01T09:00:00.000Z",
            lastSummaryAt: null,
          },
        ]),
      }),
      Layer.mock(ServerSecretStore)({
        get: () => Effect.succeedSome(new TextEncoder().encode(ligacaoDeTeste)),
        set: (nome, valor) =>
          Effect.sync(() => void scope.guardado?.set(nome, new TextDecoder().decode(valor))),
      }),
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          assert.strictEqual(request.method, "GET");
          assert.strictEqual(request.url, "https://tarefas.example.com/api/v1/me/tasks");
          assert.strictEqual(request.headers.authorization, "Bearer fixture-token");
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json({
                data: {
                  overdue: [],
                  today: [{ id: "01abc", title: "Rever maqueta", privateField: "ignored" }],
                  week: [],
                  later: [],
                },
              }),
            ),
          );
        }),
      ),
    );
    return yield* Effect.gen(function* () {
      const toolkit = yield* JocaOverviewToolkit;
      if (scope.tool !== undefined) {
        return yield* toolkit.handle(scope.tool.name as never, scope.tool.input as never).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
        );
      }
      if (scope.gmail) {
        const action = { action: "gmail_get" as const, account: scope.gmail, id: "fixture" };
        return yield* toolkit.handle("joca_consult", action).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
        );
      }
      return yield* toolkit.handle("joca_overview", {} as never).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((parts) => parts.at(-1)?.result),
      );
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(JocaOverviewHandlers.layer).pipe(
          Layer.provideMerge(dependencies),
        ),
      ),
    );
  });

it.effect("answers in any owner's chat, never in a routine or a subagent", () =>
  Effect.gen(function* () {
    for (const scope of [
      { joca: true, jocaRotina: true },
      { joca: true, subagent: true },
    ]) {
      const resultado = yield* chamar(scope);
      assert.instanceOf(resultado, OrchestratorMcpFailure);
      assert.strictEqual((resultado as OrchestratorMcpFailure).code, "capability_denied");
    }
    const resultado = yield* chamar({});
    assert.notInstanceOf(resultado, OrchestratorMcpFailure);
  }),
);

it.effect("only the oldest owner chat in the JOCA project can read the task service", () =>
  Effect.gen(function* () {
    const tool = { name: "tasks_list", input: {} };
    for (const scope of [{}, { joca: true, jocaRotina: true }, { joca: true, secondary: true }]) {
      const result = yield* chamar({ ...scope, tool });
      assert.instanceOf(result, OrchestratorMcpFailure);
      assert.strictEqual((result as OrchestratorMcpFailure).code, "capability_denied");
    }
    const result = yield* chamar({ joca: true, tool });
    assert.deepStrictEqual(result, {
      text: '{"overdue":{"total":0,"tasks":[]},"today":{"total":1,"tasks":[{"title":"Rever maqueta"}]},"week":{"total":0,"tasks":[]},"later":{"total":0,"tasks":[]}}',
    });
  }),
);

it.effect("uses separate Gmail profiles and reads a multipart message", () =>
  Effect.gen(function* () {
    for (const gmail of ["personal", "trabalho"] as const) {
      const result = yield* chamar({ joca: true, gmail });
      assert.deepStrictEqual(result, {
        text: `{"id":"fixture","account":"${gmail}","body":"Hola"}`,
      });
    }
  }),
);

it.effect("writes this machine's projects and threads", () =>
  Effect.gen(function* () {
    const resultado = yield* chamar({ joca: true });
    assert.deepStrictEqual(resultado, {
      text: [
        "Máquina «esta máquina» (esta)",
        "Projetos (1): Loja [project:loja]",
        "Arquivados (0): nenhum",
        "A trabalhar: nenhum",
        "À espera do dono: nenhum",
        "Parados ou com erro: nenhum",
        "Por projeto:",
        "nenhum",
      ].join("\n"),
    });
  }),
);

// JOCA: JOCA-V2
it.effect("creates projects and manages workers only in JOCA's main chat", () =>
  Effect.gen(function* () {
    for (const tool of [
      { name: "joca_project_create", input: { name: "Hotel do Paço" } },
      { name: "joca_worker_manage", input: { action: "list" } },
    ]) {
      const resultado = yield* chamar({ joca: true, secondary: true, tool });
      assert.instanceOf(resultado, OrchestratorMcpFailure);
      assert.strictEqual((resultado as OrchestratorMcpFailure).code, "capability_denied");
    }
  }),
);

// JOCA: JOCA-V2
it.effect("never creates a project in a system folder", () =>
  Effect.gen(function* () {
    const resultado = yield* chamar({
      joca: true,
      tool: {
        name: "joca_project_create",
        input: { name: "Hotel do Paço", parentDir: "/etc" },
      },
    });
    assert.instanceOf(resultado, OrchestratorMcpFailure);
    assert.strictEqual((resultado as OrchestratorMcpFailure).code, "invalid_request");
    assert.include((resultado as OrchestratorMcpFailure).message, "system");
  }),
);

// JOCA: JOCA-V2
it.effect("lists JOCA's workers and only answers its own", () =>
  Effect.gen(function* () {
    const lista = yield* chamar({
      joca: true,
      tool: { name: "joca_worker_manage", input: { action: "list" } },
    });
    assert.deepStrictEqual(lista, {
      text: "«Checkout» [threadId: thread:loja] à espera do dono. Tarefa: «Corrige o botão»",
    });
    const resposta = yield* chamar({
      joca: true,
      tool: {
        name: "joca_worker_manage",
        input: { action: "answer", threadId: "thread:alheio", message: "Sim, avança." },
      },
    });
    assert.instanceOf(resposta, OrchestratorMcpFailure);
    assert.strictEqual((resposta as OrchestratorMcpFailure).code, "invalid_request");
  }),
);

// JOCA: TAREFAS
it.effect("shows the domain on the token card, and never sends the token anywhere else", () =>
  Effect.gen(function* () {
    const cartoes: Array<OrchestratorMcpRequestSecretInput> = [];
    const guardado = new Map<string, string>();
    const gravar = (input: unknown) =>
      chamar({
        joca: true,
        cartoes,
        guardado,
        tool: { name: "save_tasks_credential", input },
      });
    const recusado = yield* gravar({ address: "https://outro.example.com/api/v1" });
    assert.instanceOf(recusado, OrchestratorMcpFailure);
    assert.include((recusado as OrchestratorMcpFailure).message, "disconnect it first");
    assert.deepStrictEqual([cartoes.length, guardado.size], [0, 0]);

    const aceite = yield* gravar({});
    assert.notInstanceOf(aceite, OrchestratorMcpFailure);
    assert.include(cartoes[0]?.reason, "tarefas.example.com");
    assert.include(guardado.get("joca-tarefas"), '"ficha":"ficha-nova"');
    assert.include(guardado.get("joca-tarefas"), "https://tarefas.example.com/api/v1");
  }),
);
