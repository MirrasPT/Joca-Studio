// JOCA: BARRA-CHATS
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  EnvironmentId,
  MessageId,
  type OrchestratorMcpThreadReadResult,
  type OrchestratorMcpThreadWaitResult,
  type OrchestrationV2Run,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  OrchestratorMcpFailure,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { McpSchema, McpServer } from "effect/ai";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import { idleThreadProjection, liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as OrchestratorMcpService from "../../mcp/OrchestratorMcpService.ts";
import * as ThreadMetadataMcpService from "../../mcp/ThreadMetadataMcpService.ts";
import * as OrchestratorHandlers from "../../mcp/toolkits/orchestrator/handlers.ts";
import { OrchestratorToolkit } from "../../mcp/toolkits/orchestrator/tools.ts";
import type { ActiveShellIndexEntry } from "../../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadLaunchService from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as PeerForwarding from "../../peer/PeerForwarding.ts";
import * as PeerLinkRequests from "../../peer/PeerLinkRequests.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import * as ThreadHandoff from "../../peer/handoff/ThreadHandoff.ts";
import * as RemoteDelegation from "../../peer/RemoteDelegation.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import * as SecretRequests from "../../secrets/SecretRequests.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import * as JocaArquivoDoBot from "./JocaArquivoDoBot.ts";
import { JOCA_BARRA_ARQUIVO, JOCA_BARRA_DIR } from "./tipos.ts";

const AGORA = Date.parse("2026-12-01T10:00:00Z");
const MIN = 60_000;
const loja = ProjectId.make("project:loja");
const trabalhador = ThreadId.make("thread:trabalhador");
const doDono = ThreadId.make("thread:do-dono");
const aCorrer = ThreadId.make("thread:a-correr");
const arquivadoAMao = ThreadId.make("thread:arquivado-a-mao");
const pai = ThreadId.make("thread:pai");

const doBot = (id: ThreadId, run = "run-1"): OrchestrationV2ThreadShell => ({
  ...liveThreadShell(id, { activeRunId: null }),
  projectId: loja,
  createdBy: "agent",
  creationSource: "mcp",
  bot: {
    launcher: { environmentId: null, threadId: pai },
    assistantId: null,
    assistantEnvironmentId: null,
    launchedAt: "2026-12-01T09:00:00.000Z",
    promotedAt: null,
    promotedBy: null,
  },
  status: "completed",
  latestRunId: RunId.make(run),
  latestRunCompletedAt: DateTime.makeUnsafe(AGORA - 25 * 60 * MIN),
});

type Threads = ThreadManagementService.ThreadManagementService["Service"];

const montar = (
  extra: (shells: Map<ThreadId, OrchestrationV2ThreadShell>) => Partial<Threads> = () => ({}),
) => {
  const shells = new Map<ThreadId, OrchestrationV2ThreadShell>([
    [trabalhador, doBot(trabalhador)],
    [doDono, { ...doBot(doDono), bot: undefined }],
    [aCorrer, { ...doBot(aCorrer), status: "running", activeRunId: RunId.make("run-2") }],
    [arquivadoAMao, { ...doBot(arquivadoAMao), archivedAt: DateTime.makeUnsafe(AGORA - 60 * MIN) }],
    [pai, liveThreadShell(pai)],
  ]);
  const despachos: Array<OrchestrationV2ServerCommand> = [];
  const leituras: Array<ThreadId> = [];
  let relogio = AGORA;
  const threads = Layer.mock(ThreadManagementService.ThreadManagementService)({
    listActiveShellIndex: () =>
      Effect.succeed(
        [...shells.values()]
          .filter((shell) => shell.archivedAt === null && shell.deletedAt === null)
          .map(
            (shell) =>
              ({
                id: shell.id,
                projectId: shell.projectId,
                lineage: shell.lineage,
                pinnedAt: shell.pinnedAt ?? null,
                mayBeLive: shell.activeRunId !== null,
              }) as ActiveShellIndexEntry,
          ),
      ),
    getThreadShell: (id) =>
      Effect.sync(() => {
        leituras.push(id);
        return shells.get(id) ?? null;
      }),
    dispatch: (command) =>
      Effect.sync(() => {
        despachos.push(command);
        const shell = "threadId" in command ? shells.get(command.threadId) : undefined;
        if (shell !== undefined && command.type === "thread.archive") {
          relogio += 1_000;
          shells.set(shell.id, { ...shell, archivedAt: DateTime.makeUnsafe(relogio) });
        }
        if (shell !== undefined && command.type === "thread.unarchive") {
          shells.set(shell.id, { ...shell, archivedAt: null });
        }
        return {} as never;
      }),
    ...extra(shells),
  });
  const servicos = (baseDir: string) =>
    Layer.mergeAll(
      ServerConfig.layerTest(baseDir, baseDir),
      threads,
      Layer.mock(ProjectService.ProjectService)({
        getByWorkspaceRoot: () => Effect.succeedNone,
      }),
    );
  return { shells, despachos, leituras, servicos };
};

type Montagem = ReturnType<typeof montar>;

const comServico = <A, E>(
  montagem: Montagem,
  body: (
    servico: JocaArquivoDoBot.JocaArquivoDoBot["Service"],
    pasta: string,
  ) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-barra-arquivo-" });
    yield* TestClock.setTime(AGORA);
    const config = yield* ServerConfig.ServerConfig.pipe(
      Effect.provide(montagem.servicos(baseDir)),
    );
    const pasta = (yield* Path.Path).join(config.stateDir, JOCA_BARRA_DIR);
    return yield* JocaArquivoDoBot.make.pipe(
      Effect.flatMap((servico) => body(servico, pasta)),
      Effect.provide(montagem.servicos(baseDir)),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.effect("archives only the bot chat that finished well, once, and records it", () => {
  const montagem = montar();
  const arquivos = () => montagem.despachos.filter((command) => command.type === "thread.archive");
  return comServico(montagem, (servico, pasta) =>
    Effect.gen(function* () {
      yield* servico.varrer;
      assert.deepStrictEqual(
        arquivos().map((command): Array<string | false> => [
          command.commandId,
          "threadId" in command && command.threadId,
        ]),
        [[`joca-barra:arquivo:${trabalhador}:run-1`, trabalhador]],
      );
      const texto = yield* (yield* FileSystem.FileSystem).readFileString(
        (yield* Path.Path).join(pasta, JOCA_BARRA_ARQUIVO),
      );
      const ficheiro = JSON.parse(texto);
      assert.strictEqual(ficheiro.versao, 1);
      assert.deepStrictEqual(
        ficheiro.arquivados.map((e: { threadId: string; runId: string }) => [e.threadId, e.runId]),
        [[trabalhador, "run-1"]],
      );
      assert.strictEqual(
        ficheiro.arquivados[0].archivedAt,
        DateTime.formatIso(montagem.shells.get(trabalhador)!.archivedAt!),
      );

      // The owner's chat is read once, then known not to be a bot chat.
      montagem.leituras.length = 0;
      yield* servico.varrer;
      assert.strictEqual(arquivos().length, 1);
      assert.notInclude(montagem.leituras, doDono);

      // The owner unarchives it: it stays until a new run finishes well.
      montagem.shells.set(trabalhador, { ...montagem.shells.get(trabalhador)!, archivedAt: null });
      yield* servico.varrer;
      assert.strictEqual(arquivos().length, 1);
      montagem.shells.set(trabalhador, doBot(trabalhador, "run-2"));
      yield* servico.varrer;
      assert.strictEqual(arquivos().length, 2);
    }),
  );
});

it.effect("unarchives before a send only what it archived itself", () => {
  const montagem = montar();
  const desarquivos = () =>
    montagem.despachos.filter((command) => command.type === "thread.unarchive");
  return comServico(montagem, (servico) =>
    Effect.gen(function* () {
      yield* servico.varrer;
      assert.isFalse(yield* servico.desarquivarSeFoiSozinho(arquivadoAMao));
      assert.isFalse(yield* servico.desarquivarSeFoiSozinho(doDono));

      // Unarchived and archived again by the owner: another archivedAt, not ours any more.
      const nosso = montagem.shells.get(trabalhador)!;
      montagem.shells.set(trabalhador, {
        ...nosso,
        archivedAt: DateTime.makeUnsafe(AGORA + 3_600_000),
      });
      assert.isFalse(yield* servico.desarquivarSeFoiSozinho(trabalhador));
      assert.strictEqual(desarquivos().length, 0);

      montagem.shells.set(trabalhador, nosso);
      assert.isTrue(yield* servico.desarquivarSeFoiSozinho(trabalhador));
      assert.isNull(montagem.shells.get(trabalhador)!.archivedAt);
      assert.deepStrictEqual(
        desarquivos().map((command) => command.commandId),
        [`joca-barra:desarquivar:${trabalhador}:${DateTime.formatIso(nosso.archivedAt!)}`],
      );
    }),
  );
});

const scope: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("joca-barra-environment"),
  requestNamespace: "joca-barra-session",
  thread: {
    threadId: pai,
    providerSessionId: "joca-barra-session",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
};
const client = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "joca-barra", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "joca-barra", version: "1" },
  },
  getClient: Effect.die("unused"),
});

/** One MCP tool call through the real orchestrator toolkit handlers, as an agent in `pai`. */
const chamar = <E, R>(
  camadas: {
    readonly servicos: ReturnType<Montagem["servicos"]>;
    readonly arquivo: JocaArquivoDoBot.JocaArquivoDoBot["Service"];
    readonly orquestrador: Layer.Layer<OrchestratorMcpService.OrchestratorMcpService, E, R>;
  },
  name: string,
  args: Record<string, unknown>,
) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    return yield* server
      .callTool({ name, arguments: args })
      .pipe(
        Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
        Effect.provideService(McpSchema.McpServerClient, client),
      );
  }).pipe(
    Effect.provide(
      McpHttpServer.toolkitRegistration(OrchestratorToolkit, OrchestratorHandlers.layer).pipe(
        Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
        Layer.provide(Layer.succeed(JocaArquivoDoBot.JocaArquivoDoBot, camadas.arquivo)),
        Layer.provide(camadas.orquestrador),
        Layer.provide(Layer.mock(ThreadMetadataMcpService.ThreadMetadataMcpService)({})),
        Layer.provide(Layer.mock(RemoteDelegation.RemoteDelegation)({})),
        Layer.provide(Layer.mock(PeerForwarding.PeerForwarding)({})),
        Layer.provide(Layer.mock(PeerLinkRequests.PeerLinkRequests)({})),
        Layer.provide(Layer.mock(PeerLinks.PeerLinks)({})),
        Layer.provide(Layer.mock(ThreadHandoff.ThreadHandoff)({})),
        Layer.provide(camadas.servicos),
        Layer.provide(NodeCrypto.layer),
      ),
    ),
  );

it.effect(
  "t3_thread_send reaches a bot chat archived on its own, never one archived by hand",
  () => {
    const montagem = montar();
    const entregues: Array<ThreadId> = [];
    const orquestrador = Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({
      sendToThread: (_scope, input) =>
        montagem.shells.get(input.threadId)?.archivedAt != null
          ? Effect.fail(
              new OrchestratorMcpFailure({
                code: "thread_not_sendable",
                message: `Thread ${input.threadId} is archived and cannot receive messages.`,
              }),
            )
          : Effect.sync(() => {
              entregues.push(input.threadId);
              return {
                threadId: input.threadId,
                messageId: MessageId.make("mensagem"),
                runId: RunId.make("run-3"),
                status: "running",
                delivery: "started",
              } as const;
            }),
    });
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-barra-mcp-" });
      yield* TestClock.setTime(AGORA);
      const servicos = montagem.servicos(baseDir);
      const arquivo = yield* JocaArquivoDoBot.make.pipe(Effect.provide(servicos));
      yield* arquivo.varrer;
      assert.isNotNull(montagem.shells.get(trabalhador)!.archivedAt);

      const enviar = (threadId: ThreadId) =>
        chamar({ servicos, arquivo, orquestrador }, "t3_thread_send", {
          threadId,
          message: "Continua.",
        });

      const doBotEnviado = yield* enviar(trabalhador);
      assert.isFalse(doBotEnviado.isError === true);
      assert.deepStrictEqual(entregues, [trabalhador]);
      assert.isNull(montagem.shells.get(trabalhador)!.archivedAt);

      const aMao = yield* enviar(arquivadoAMao);
      assert.isTrue(aMao.isError === true);
      const texto = aMao.content[0];
      assert.include(texto?.type === "text" ? texto.text : "", "thread_not_sendable");
      assert.deepStrictEqual(entregues, [trabalhador]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
  },
);

// The real OrchestratorMcpService reads the same shells the sweep archived: `archived` comes from
// its thread detail, the reply from its timeline. The store is a mock because a finished run with
// a reply needs a provider replay; the real store's read and wait never check `archivedAt`.
const RESPOSTA = "Feito: os testes passam.";
const respostaId = MessageId.make("mensagem:resposta");

const projecaoDe = (shell: OrchestrationV2ThreadShell): OrchestrationV2ThreadProjection => {
  const base = idleThreadProjection(shell);
  if (shell.latestRunId === null) return base;
  const em = shell.latestRunCompletedAt ?? DateTime.makeUnsafe(AGORA);
  return {
    ...base,
    runs: [
      {
        id: shell.latestRunId,
        ordinal: 1,
        status: "completed",
        modelSelection: shell.modelSelection,
        providerInstanceId: shell.providerInstanceId,
        activeAttemptId: null,
        requestedAt: em,
        startedAt: em,
        completedAt: em,
      } as unknown as OrchestrationV2Run,
    ],
    messages: [
      {
        id: respostaId,
        runId: shell.latestRunId,
        role: "assistant",
        text: RESPOSTA,
        createdBy: "agent",
        creationSource: "mcp",
        createdAt: em,
        updatedAt: em,
      } as unknown as OrchestrationV2ThreadProjection["messages"][number],
    ],
  };
};

const lerDoMapa = (shells: Map<ThreadId, OrchestrationV2ThreadShell>): Partial<Threads> => {
  const projecao = (threadId: ThreadId) => projecaoDe(shells.get(threadId)!);
  return {
    getThreadRecords: (threadId) => Effect.succeed(projecao(threadId)),
    getProjectThreadRecords: (input) => Effect.succeed(projecao(input.threadId)),
    getRunCount: (threadId) => Effect.succeed(projecao(threadId).runs.length),
    getTimelinePage: (threadId) => {
      const run = projecao(threadId).runs[0];
      const items =
        run === undefined
          ? []
          : [
              {
                position: 0,
                visibility: "local",
                sourceThreadId: threadId,
                sourceItemId: TurnItemId.make("item:resposta"),
                item: {
                  type: "assistant_message",
                  messageId: respostaId,
                  runId: run.id,
                  status: "completed",
                  title: null,
                  text: RESPOSTA,
                  updatedAt: run.completedAt,
                },
              },
            ];
      return Effect.succeed({
        items: items as unknown as OrchestrationV2ThreadProjection["visibleTurnItems"],
        totalItems: items.length,
        hasMore: false,
        hasEarlier: false,
      });
    },
    // As the real wait does for a finished run: it answers at once.
    waitForThread: (input) =>
      Effect.succeed({
        threadId: input.threadId,
        run: projecao(input.threadId).runs.at(-1) ?? null,
        timedOut: false,
      }),
  };
};

it.effect(
  "t3_thread_read and t3_thread_wait still answer for a bot chat archived on its own",
  () => {
    const montagem = montar(lerDoMapa);
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-barra-ler-" });
      yield* TestClock.setTime(AGORA);
      const servicos = montagem.servicos(baseDir);
      const arquivo = yield* JocaArquivoDoBot.make.pipe(Effect.provide(servicos));
      yield* arquivo.varrer;
      assert.isNotNull(montagem.shells.get(trabalhador)!.archivedAt);

      const orquestrador = OrchestratorMcpService.layer.pipe(
        Layer.provide(Layer.mock(ThreadLaunchService.ThreadLaunchService)({})),
        Layer.provide(Layer.mock(GitVcsDriver.GitVcsDriver)({})),
        Layer.provide(
          Layer.mergeAll(
            servicos,
            ServerSettings.layerTest(),
            Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
            Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
              list: () => Effect.succeed([]),
            }),
            Layer.mock(SecretRequests.SecretRequests)({}),
            Layer.mock(RemoteDelegation.RemoteDelegation)({}),
            Layer.mock(ScheduledTaskService.ScheduledTaskService)({
              list: () => Effect.succeed({ tasks: [] }),
            }),
            NodeCrypto.layer,
          ),
        ),
      );
      const camadas = { servicos, arquivo, orquestrador };

      const lido = yield* chamar(camadas, "t3_thread_read", {
        threadId: trabalhador,
        limit: 1,
        runLimit: 1,
      });
      assert.isFalse(lido.isError === true);
      const leitura = lido.structuredContent as OrchestratorMcpThreadReadResult;
      assert.isTrue(leitura.thread.archived);
      assert.strictEqual(leitura.thread.status, "completed");
      assert.strictEqual(leitura.items.at(-1)?.text, RESPOSTA);

      const esperado = yield* chamar(camadas, "t3_thread_wait", { threadId: trabalhador });
      assert.isFalse(esperado.isError === true);
      const espera = esperado.structuredContent as OrchestratorMcpThreadWaitResult;
      assert.strictEqual(espera.status, "completed");
      assert.isFalse(espera.timedOut);
      assert.strictEqual(espera.runId, RunId.make("run-1"));

      // Reading never unarchives: only a send does.
      assert.isNotNull(montagem.shells.get(trabalhador)!.archivedAt);
      assert.isFalse(montagem.despachos.some((command) => command.type === "thread.unarchive"));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
  },
);
