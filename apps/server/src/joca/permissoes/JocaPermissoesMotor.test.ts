import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  ClaudeSettings,
  CommandId,
  MessageId,
  type OrchestrationV2DomainEvent,
  ProjectId,
  ProviderDriverKind,
  type ProviderReplayTranscript,
  ThreadId,
} from "@t3tools/contracts";
import { ACP_REGISTRY_DEFAULT_INSTANCE_ID as instancia } from "@t3tools/provider-acp-registry/testing";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderContinuationRequests from "@t3tools/provider-core/server/ProviderContinuationRequests";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { HttpClient } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as McpToolkitSupport from "../../../testkit/McpToolkitSupport.ts";
import * as ServerConfig from "../../config.ts";
import { AcpRegistryOrchestratorReplayHarness } from "../../orchestration-v2/Adapters/AcpRegistryAdapter.testkit.ts";
import * as ClaudeAdapter from "../../orchestration-v2/Adapters/ClaudeAdapter.ts";
import {
  ClaudeSdkFrames as F,
  makeFakeClaudeQueryRunner,
} from "../../orchestration-v2/Adapters/ClaudeQueryFake.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderContinuationService from "../../orchestration-v2/ProviderContinuationService.ts";
import { definirRegraDoGithub, type RegraDoGithub } from "../github/regraRegisto.ts";
import * as JocaRegisto from "../assistente/reg/registo/JocaRegisto.ts";
import * as Regras from "../assistente/reg/regras/JocaRegras.ts";
import { definirTravaoDasRegras } from "../assistente/reg/regras/travaoRegisto.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import { comAssistenteDeTeste, comFioDeTeste } from "../assistentes/testkit.ts";
import * as JocaPermissoes from "./JocaPermissoes.ts";
import * as JocaPermissoesMotor from "./JocaPermissoesMotor.ts";
import * as PoliticaLayer from "./politicaLayer.ts";

const fio = ThreadId.make("thread:acp");
const sessao = "sessao-1";

/** What an agent that speaks ACP writes when it asks to use one tool, and nothing after. */
const pedirPorAcp = (toolCall: Record<string, unknown>, resposta: string) =>
  ({
    provider: "acpRegistry",
    protocol: "acp.ndjson-jsonrpc",
    version: "1",
    scenario: "joca-permissoes",
    entries: [
      {
        type: "expect_outbound",
        frame: { kind: "request", method: "initialize", params: "<any>" },
      },
      {
        type: "emit_inbound",
        frame: {
          kind: "response",
          method: "initialize",
          result: {
            protocolVersion: 1,
            agentCapabilities: {},
            authMethods: [{ id: "replay", name: "Replay" }],
            agentInfo: { name: "ensaio", version: "1" },
          },
        },
      },
      {
        type: "expect_outbound",
        frame: { kind: "request", method: "session/new", params: "<any>" },
      },
      {
        type: "emit_inbound",
        frame: { kind: "response", method: "session/new", result: { sessionId: sessao } },
      },
      {
        type: "expect_outbound",
        frame: { kind: "request", method: "session/prompt", params: "<any>" },
      },
      {
        type: "emit_inbound",
        frame: {
          kind: "request",
          method: "session/request_permission",
          params: {
            sessionId: sessao,
            toolCall: { toolCallId: "chamada-1", status: "pending", ...toolCall },
            options: [
              { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
              { optionId: "allow-always", name: "Always", kind: "allow_always" },
              { optionId: "reject-once", name: "Reject", kind: "reject_once" },
            ],
          },
        },
      },
      {
        type: "expect_outbound",
        frame: {
          kind: "response",
          method: "session/request_permission",
          result: { outcome: { outcome: "selected", optionId: resposta } },
        },
      },
      {
        type: "emit_inbound",
        frame: { kind: "response", method: "session/prompt", result: { stopReason: "end_turn" } },
      },
      { type: "runtime_exit", status: "success" },
    ],
  }) as unknown as ProviderReplayTranscript;

const comAcp = (transcricao: ProviderReplayTranscript) =>
  Layer.unwrap(
    Effect.map(AcpRegistryOrchestratorReplayHarness.decodeTranscript(transcricao), (transcript) =>
      AcpRegistryOrchestratorReplayHarness.makeProviderAdapterRegistryLayer(transcript),
    ),
  ).pipe(Layer.provide(McpProviderSessions.layer), Layer.orDie);

/** The adapter, the store and the engine as the server joins them; only the agent is written here. */
const servidor = (adapterRegistry: ReturnType<typeof comAcp>) =>
  PoliticaLayer.layer.pipe(
    Layer.provideMerge(JocaPermissoes.layer),
    Layer.provideMerge(JocaAssistentes.layer),
    Layer.provideMerge(Layer.mergeAll(JocaAvisos.layer, JocaRegisto.layer)),
    Layer.provideMerge(
      McpToolkitSupport.makeMcpTestBaseLayer({
        prefix: "joca-motor-",
        name: "joca-motor",
        sharedFolders: true,
        runEffectWorker: true,
        adapterRegistry,
        settings: {
          // Antigravity speaks ACP too, and it is the one of them an assistant may run on.
          providerInstances: {
            [instancia]: { driver: ProviderDriverKind.make("antigravity"), enabled: true },
          },
        },
      }),
    ),
    Layer.provideMerge(NodeServices.layer),
    // No Firebase account in the empty folder, so no notice is ever pushed.
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make(() => Effect.die("no HTTP here")),
      ),
    ),
  );

const criarChat = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make("cria"),
    threadId: fio,
    projectId: ProjectId.make("project:acp"),
    title: "Chat",
    modelSelection: { instanceId: instancia, model: "default" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
});

/** Asks through the agent in a normal chat, and turns YOLO mode on while the request waits. */
const ligarAMeio = (command: string, passa: boolean) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const permissoes = yield* JocaPermissoes.JocaPermissoes;
    yield* criarChat;
    const motor = yield* JocaPermissoesMotor.make;
    // The request and its step, which come one after the other.
    const vistos = new Set<string>();
    const passo = yield* orchestrator.streamDomainEvents.pipe(
      Stream.takeUntil((evento) => {
        if (
          evento.type === "runtime-request.updated" ||
          (evento.type === "turn-item.updated" && evento.payload.type === "approval_request")
        ) {
          vistos.add(evento.type);
        }
        return vistos.size === 2;
      }),
      Stream.runDrain,
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("escreve"),
      threadId: fio,
      messageId: MessageId.make("escreve"),
      text: "Faz.",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    });
    yield* Fiber.join(passo);
    const pedido = orchestrator
      .getThreadProjection(fio)
      .pipe(Effect.map(({ runtimeRequests }) => runtimeRequests[0]));
    yield* motor.verOsQueEsperam;
    assert.equal((yield* pedido)?.status, "pending", "the person answers it there");
    const respondido = yield* orchestrator.streamDomainEvents.pipe(
      Stream.filter(
        (evento) =>
          evento.type === "runtime-request.updated" && evento.payload.status === "resolved",
      ),
      Stream.runHead,
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* permissoes.definirYolo({ threadId: fio, on: true, by: "owner" });
    yield* motor.verOsQueEsperam;
    if (passa) yield* Fiber.join(respondido);
    return yield* pedido;
  }).pipe(
    Effect.scoped,
    Effect.provide(
      servidor(
        comAcp(
          pedirPorAcp({ title: command, kind: "execute", rawInput: { command } }, "allow-once"),
        ),
      ),
    ),
  );

it.live("YOLO mode answers for the provider in a normal chat, also what already waited", () =>
  Effect.gen(function* () {
    assert.include(yield* ligarAMeio("make build", true), {
      status: "resolved",
      decision: "accept",
    });
  }),
);

it.live("YOLO mode leaves a payment on the provider's own card", () =>
  Effect.gen(function* () {
    const pedido = yield* ligarAMeio("stripe payouts create --amount 1 --live", false);
    assert.equal(pedido?.status, "pending");
  }),
);

/** Asks through the agent in an assistant's chat; says what it was answered and what was kept. */
const perguntar = (toolCall: Record<string, unknown>, resposta: "allow-once" | "reject-once") =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const permissoes = yield* JocaPermissoes.JocaPermissoes;
    const sql = yield* SqlClient.SqlClient;
    yield* criarChat;
    const { assistantId } = yield* comAssistenteDeTeste("a", { name: "Bia" });
    yield* sql`UPDATE assistants SET main_thread_id = ${fio} WHERE assistant_id = ${assistantId}`;
    const motor = yield* JocaPermissoesMotor.make;
    yield* motor.start();
    const respondido = yield* orchestrator.streamDomainEvents.pipe(
      Stream.filter(
        (evento) =>
          evento.type === "runtime-request.updated" && evento.payload.status === "resolved",
      ),
      Stream.runHead,
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("escreve"),
      threadId: fio,
      messageId: MessageId.make("escreve"),
      text: "Faz.",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    });
    const evento = Option.getOrThrow(yield* Fiber.join(respondido));
    assert(evento.type === "runtime-request.updated");
    const { turnItems, attempts } = yield* orchestrator.getThreadProjection(fio);
    // What an assistant sends may join this turn: the engine answers for it.
    assert.isTrue(attempts[0]?.startedModes?.engineDecides);
    const { requests } = yield* permissoes.ler(assistantId);
    return {
      decision: evento.payload.decision,
      requests,
      cartoes: turnItems.filter(({ type }) => type === "approval_request"),
    };
  }).pipe(Effect.scoped, Effect.provide(servidor(comAcp(pedirPorAcp(toolCall, resposta)))));

it.live("the engine answers an agent that speaks ACP: work of its own goes ahead", () =>
  Effect.gen(function* () {
    const { decision, requests, cartoes } = yield* perguntar(
      { title: "ls", kind: "execute", rawInput: { command: "ls -la" } },
      "allow-once",
    );
    assert.equal(decision, "accept");
    assert.lengthOf(requests, 0);
    // One step, however many times it is told, and nothing on it lasts longer than this once.
    assert.lengthOf(cartoes, 1);
    assert.include(cartoes[0], { onlyOnce: true });
  }),
);

it.live("the engine answers an agent that speaks ACP: a bare name asks nobody", () =>
  Effect.gen(function* () {
    const { decision, requests } = yield* perguntar(
      { title: "Send Email", kind: "other" },
      "reject-once",
    );
    assert.equal(decision, "decline");
    assert.lengthOf(requests, 0);
  }),
);

it.live("a tool of an agent that speaks ACP is shown with all its arguments", () =>
  Effect.gen(function* () {
    const { decision, requests } = yield* perguntar(
      { title: "Send Email", kind: "other", rawInput: { to: "ana@exemplo.pt", text: "Olá" } },
      "reject-once",
    );
    assert.equal(decision, "decline");
    assert.lengthOf(requests, 1);
    assert.isUndefined(requests[0]!.onlyDecline);
    assert.isFalse(requests[0]!.canAlways);
    assert.include(requests[0]!.description, "ana@exemplo.pt");
  }),
);

const definicoesDoClaude = Schema.decodeSync(ClaudeSettings)({});
const PAROU = new Set(["failed", "interrupted", "cancelled"]);
const escreverLinha = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const lerEmCurso = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Array(Schema.Struct({ chamada: Schema.NullOr(Schema.String) }))),
);

/** They rely on the folder and change nothing, so none waits for another. */
const COMANDO = "sleep 3; cat a.txt";

/**
 * The adapter, the orchestrator, the engine and the permissions as the server joins them; only
 * Claude is written here.
 */
const comClaude = Effect.gen(function* () {
  const recebidos = yield* Queue.unbounded<unknown>();
  const { controller: claude, runner } = yield* makeFakeClaudeQueryRunner({
    manual: true,
    onOffer: (mensagem) => Queue.offer(recebidos, mensagem),
  });
  const acordar =
    yield* Queue.unbounded<ProviderContinuationRequests.TrackedProviderContinuationRequest>();
  const continuationRequests = {
    offer: (request: ProviderContinuationRequests.ProviderContinuationRequest) =>
      Effect.asVoid(Queue.offer(acordar, { request, release: () => undefined })),
    take: Queue.take(acordar),
  };
  const instanceId = ClaudeAdapter.CLAUDE_DEFAULT_INSTANCE_ID;
  const disco = yield* FileSystem.FileSystem;
  const casaDoClaude = yield* disco.makeTempDirectoryScoped({ prefix: "joca-claude-" });
  const transcricoes = `${casaDoClaude}/projects/loja`;
  yield* disco.makeDirectory(transcricoes, { recursive: true });
  const registo = ProviderAdapterRegistry.layerFromAdaptersEffect(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const adapter = yield* ClaudeAdapter.makeClaudeAdapter({
        instanceId,
        settings: definicoesDoClaude,
        environment: { CLAUDE_CONFIG_DIR: casaDoClaude },
        attachmentsDir: yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-anexos-" }),
        fileSystem,
        path: yield* Path.Path,
        random: yield* SecureRandom.SecureRandom,
        idAllocator: yield* IdAllocator.IdAllocatorV2,
        queryRunner: runner,
        resolveSettings: async () => ({ effective: {}, provenance: {}, sources: [] }),
        continuationRequests,
      });
      return [adapter];
    }),
  ).pipe(
    Layer.provide(
      Layer.mergeAll(McpProviderSessions.layer, IdAllocator.layer, NodeServices.layer).pipe(
        Layer.provideMerge(NodeCrypto.layerSecureRandom),
      ),
    ),
    Layer.orDie,
  );
  const contexto = yield* Layer.build(servidor(registo));
  return yield* Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const permissoes = yield* JocaPermissoes.JocaPermissoes;
    const fileSystem = yield* FileSystem.FileSystem;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const sql = yield* SqlClient.SqlClient;
    const pasta = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-loja-" });
    for (const nome of ["a.txt", "c.txt"])
      yield* fileSystem.writeFileString(`${pasta}/${nome}`, "x");
    const projectId = ProjectId.make("project:loja");
    yield* sql`INSERT INTO projection_projects ${sql.insert({
      project_id: projectId,
      title: "Loja",
      workspace_root: pasta,
      scripts_json: "[]",
      created_at: "2026-12-01",
      updated_at: "2026-12-01",
    })}`;
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("cria"),
      threadId: fio,
      projectId,
      title: "Chat",
      modelSelection: { instanceId, model: "claude-sonnet-4-6" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: pasta,
      createdBy: "user",
      creationSource: "web",
    });
    const a = yield* comAssistenteDeTeste("a", { name: "Bia" });
    yield* sql`UPDATE assistants SET main_thread_id = ${fio} WHERE assistant_id = ${a.assistantId}`;
    const b = yield* comAssistenteDeTeste("b", { name: "Curador" });
    const outro = yield* comFioDeTeste({
      threadId: ThreadId.make("thread:outro"),
      projectId,
      bot: {
        launcher: { environmentId: null, threadId: b.mainThreadId },
        assistantId: b.assistantId,
        assistantEnvironmentId: null,
        launchedAt: "2026-12-01T09:00:00.000Z",
        promotedAt: null,
        promotedBy: null,
      },
    });
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- Claude calls its hooks as promises.
    const run = Effect.runPromiseWith(yield* Effect.context());
    const ditos = yield* Queue.unbounded<string>();
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        definirTravaoDasRegras({
          decidir: (pedido) => run(permissoes.avaliar(pedido)) as never,
          observar: () => undefined,
          acabou: (_fio, chamada, continua) => run(permissoes.comandoAcabou(chamada, continua)),
          subagenteParou: (quem) =>
            run(
              permissoes
                .comandoParou(quem)
                .pipe(Effect.andThen(Queue.offer(ditos, quem)), Effect.asVoid),
            ),
          pedirAoDono: () => Promise.resolve({ _tag: "Permitir" }),
        }),
      ),
      () => Effect.sync(() => definirTravaoDasRegras(undefined)),
    );

    // The engine reads each event before the test sees it.
    const motor = yield* JocaPermissoesMotor.make;
    const lidos = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    yield* orchestrator.streamDomainEvents.pipe(
      Stream.runForEach((evento) =>
        motor.aoEvento(evento).pipe(Effect.andThen(Queue.offer(lidos, evento))),
      ),
      Effect.forkScoped({ startImmediately: true }),
    );
    const fechados: Array<string> = [];
    const ate = Effect.fnUntraced(function* (serve: (e: OrchestrationV2DomainEvent) => boolean) {
      for (;;) {
        const evento = yield* Queue.take(lidos);
        if (evento.type === "turn-item.updated" && PAROU.has(evento.payload.status)) {
          fechados.push(evento.payload.nativeItemRef?.nativeId ?? "");
        }
        if (serve(evento)) return evento;
      }
    });
    const volta = (status: string) =>
      ate((e) => e.type === "run.updated" && e.payload.status === status);

    yield* Layer.build(
      Layer.fresh(ProviderContinuationService.layer).pipe(
        Layer.provide(IdAllocator.layer),
        Layer.provide(
          Layer.succeed(
            ProviderContinuationRequests.ProviderContinuationRequests,
            continuationRequests,
          ),
        ),
      ),
    );
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("escreve"),
      threadId: fio,
      messageId: MessageId.make("escreve"),
      text: "Faz.",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    });
    yield* Queue.take(recebidos);
    yield* claude.emit(F.init());
    const passo = (chamada: string) =>
      ate((e) => e.type === "turn-item.updated" && e.payload.nativeItemRef?.nativeId === chamada);
    const corre = Effect.fnUntraced(function* (agente: string) {
      const chamada = `bash-${agente}`;
      const ganchos = claude.latestOptions()?.hooks?.PreToolUse ?? [];
      for (const gancho of ganchos.filter(({ matcher }) => !matcher || /Bash/u.test(matcher)))
        for (const chama of gancho.hooks)
          yield* Effect.promise((signal) =>
            chama(
              {
                hook_event_name: "PreToolUse",
                tool_name: "Bash",
                tool_input: { command: COMANDO },
                tool_use_id: chamada,
                agent_id: agente,
                session_id: claude.sessionId,
                transcript_path: "",
                cwd: pasta,
              },
              chamada,
              { signal },
            ),
          );
    });
    const nasce = Effect.fnUntraced(function* (taskId: string, parentTaskId?: string) {
      const toolUseId = `toolu-${taskId}`;
      yield* claude.emit(
        F.taskStarted({
          taskId,
          toolUseId,
          description: taskId,
          isBackgrounded: true,
          taskType: "local_agent",
          subagentType: "general-purpose",
          prompt: "Trabalha.",
          ...(parentTaskId === undefined ? {} : { parentTaskId }),
        }),
      );
      const chamada = `bash-${taskId}`;
      yield* claude.emit(
        F.assistantToolUse(
          { id: chamada, name: "Bash", input: { command: COMANDO } },
          { parentToolUseId: toolUseId },
        ),
      );
      yield* passo(chamada);
      yield* corre(taskId);
    });
    const membros = (...agentes: ReadonlyArray<Record<string, unknown>>) =>
      claude.emit(
        F.taskProgress({
          taskId: "wf",
          toolUseId: "toolu-wf",
          description: "Alfa",
          workflowProgress: agentes.map((agente, index) => ({
            type: "workflow_agent",
            index,
            label: `alfa ${index}`,
            state: "start",
            startedAt: 1,
            ...agente,
          })),
        }),
      );
    /** A workflow shows the commands of its members only in what it writes on the disk. */
    const workflow = Effect.gen(function* () {
      yield* claude.emitAll([
        F.assistantToolUse({ id: "toolu-wf", name: "Workflow", input: { script: "alfa.js" } }),
        F.taskStarted({
          taskId: "wf",
          toolUseId: "toolu-wf",
          description: "Alfa",
          taskType: "local_workflow",
          workflowName: "alfa",
        }),
        F.toolResult(
          { toolUseId: "toolu-wf", content: "Launched." },
          {
            toolUseResult: {
              taskType: "local_workflow",
              runId: "wf_1",
              transcriptDir: transcricoes,
            },
          },
        ),
      ]);
      for (const agente of ["um", "dois"]) {
        const linha = F.assistantToolUse({
          id: `bash-${agente}`,
          name: "Bash",
          input: { command: COMANDO },
        });
        yield* fileSystem.writeFileString(
          `${transcricoes}/agent-${agente}.jsonl`,
          `${yield* escreverLinha({ ...linha, isSidechain: true, agentId: agente })}\n`,
        );
        yield* corre(agente);
      }
      yield* membros({ agentId: "um" }, { agentId: "dois" });
      yield* passo("bash-dois");
    });

    return {
      claude,
      ditos,
      fechados,
      nasce,
      membros,
      workflow,
      passo,
      volta,
      parar: Effect.gen(function* () {
        const { runs } = yield* orchestrator.getThreadProjection(fio);
        yield* orchestrator.dispatch({
          type: "run.interrupt",
          commandId: CommandId.make("para"),
          threadId: fio,
          runId: runs[0]!.id,
        });
      }),
      acaba: (taskId: string, status: "completed" | "stopped" = "completed") =>
        claude.emit(
          F.taskNotification({
            taskId,
            toolUseId: `toolu-${taskId}`,
            summary: "ok",
            status,
          }),
        ),
      /** The commands of the subagents that still count. */
      emCurso: Effect.gen(function* () {
        const todos = yield* lerEmCurso(
          yield* fileSystem.readFileString(`${stateDir}/joca-reg/comandos-em-curso.json`),
        );
        return todos.flatMap(({ chamada }) => (chamada?.startsWith("bash-") ? [chamada] : []));
      }),
      /** What a bot of someone else is told when it wants to change the same folder. */
      outroBot: Effect.gen(function* () {
        const resposta = yield* permissoes.avaliar({
          threadId: outro,
          superficie: "claude",
          ferramenta: "Bash",
          argumentos: { command: "cp c.txt d.txt" },
          pasta,
          chamada: "outra",
        });
        yield* permissoes.comandoAcabou("outra", false);
        return resposta._tag;
      }),
    };
  }).pipe(Effect.provideContext(contexto));
});

/** Two subagents and a child of the first each run a command. */
const comSubagentes = Effect.tap(comClaude, ({ nasce }) =>
  Effect.andThen(Effect.andThen(nasce("um"), nasce("dois")), nasce("neto", "um")),
);
const comWorkflow = Effect.tap(comClaude, ({ workflow }) => workflow);

const NODE = Layer.merge(NodeServices.layer, NodeCrypto.layerSecureRandom);
const FALHOU = F.result({
  subtype: "error_during_execution",
  isError: true,
  errors: ["API Error: 500"],
});
const TODOS = ["bash-um", "bash-dois", "bash-neto"];

it.live("a failed turn keeps the commands of its subagents until Claude is gone", () =>
  Effect.gen(function* () {
    const t = yield* comSubagentes;
    assert.sameMembers(yield* t.emCurso, TODOS);
    yield* t.claude.emit(FALHOU);
    yield* t.volta("failed");
    // Both notices of the failure were read: the one of each command, and the one of each subagent.
    assert.includeMembers(t.fechados, [...TODOS, "um", "dois", "neto"]);
    assert.sameMembers(yield* t.emCurso, TODOS);
    assert.equal(yield* t.outroBot, "Pedir");

    yield* t.claude.endStream;
    yield* Queue.takeN(t.ditos, 3);
    assert.deepEqual(yield* t.emCurso, []);
  }).pipe(Effect.scoped, Effect.provide(NODE)),
);

it.live("subagents that end after the failed turn let go of their own commands", () =>
  Effect.gen(function* () {
    const t = yield* comSubagentes;
    yield* t.claude.emit(FALHOU);
    yield* t.volta("failed");
    yield* t.acaba("neto");
    yield* t.acaba("um");
    assert.sameMembers(yield* Queue.takeN(t.ditos, 2), ["bash-neto", "bash-um"]);
    assert.deepEqual(yield* t.emCurso, ["bash-dois"]);
  }).pipe(Effect.scoped, Effect.provide(NODE)),
);

it.live("a stopped turn lets go of the commands of its subagents", () =>
  Effect.gen(function* () {
    const t = yield* comSubagentes;
    yield* t.parar;
    yield* t.volta("interrupted");
    yield* Queue.takeN(t.ditos, 3);
    assert.deepEqual(yield* t.emCurso, []);
    assert.equal(yield* t.outroBot, "Permitir");
  }).pipe(Effect.scoped, Effect.provide(NODE)),
);

const DOIS = ["bash-um", "bash-dois"];

it.live("a failed turn keeps the commands of a workflow until Claude says it stopped", () =>
  Effect.gen(function* () {
    const t = yield* comWorkflow;
    assert.sameMembers(yield* t.emCurso, DOIS);
    yield* t.claude.emit(FALHOU);
    yield* t.volta("failed");
    // Asked to stop, which it has not said it did; the steps were closed all the same.
    assert.deepEqual(t.claude.stoppedTaskIds(), ["wf"]);
    assert.includeMembers(t.fechados, DOIS);
    assert.sameMembers(yield* t.emCurso, DOIS);
    assert.equal(yield* t.outroBot, "Pedir");

    yield* t.acaba("wf", "stopped");
    yield* Queue.takeN(t.ditos, 2);
    assert.deepEqual(yield* t.emCurso, []);
  }).pipe(Effect.scoped, Effect.provide(NODE)),
);

it.live("a workflow that repeats a member keeps what the first attempt runs until it ends", () =>
  Effect.gen(function* () {
    const t = yield* comWorkflow;
    yield* t.membros({ agentId: "um-outra-vez", attempt: 2 }, { agentId: "dois", state: "done" });
    assert.equal(yield* Queue.take(t.ditos), "bash-dois");
    while (!t.fechados.includes("bash-um")) yield* t.passo("bash-um");
    assert.deepEqual(yield* t.emCurso, ["bash-um"]);

    yield* t.acaba("wf");
    assert.equal(yield* Queue.take(t.ditos), "bash-um");
    assert.deepEqual(yield* t.emCurso, []);
  }).pipe(Effect.scoped, Effect.provide(NODE)),
);

it.live("a stopped turn lets go of the commands of a workflow", () =>
  Effect.gen(function* () {
    const t = yield* comWorkflow;
    yield* t.parar;
    yield* t.volta("interrupted");
    yield* Queue.takeN(t.ditos, 2);
    assert.deepEqual(yield* t.emCurso, []);
  }).pipe(Effect.scoped, Effect.provide(NODE)),
);

it.live("the commands of a workflow end with Claude", () =>
  Effect.gen(function* () {
    const t = yield* comWorkflow;
    yield* t.claude.endStream;
    yield* t.volta("failed");
    yield* Queue.takeN(t.ditos, 2);
    assert.deepEqual(yield* t.emCurso, []);
  }).pipe(Effect.scoped, Effect.provide(NODE)),
);

it.live("a call of a subagent that was let through and did not run is over", () =>
  Effect.gen(function* () {
    const t = yield* comSubagentes;
    yield* t.claude.emit(
      F.toolResult(
        { toolUseId: "bash-um", content: "Denied.", isError: true },
        { parentToolUseId: "toolu-um" },
      ),
    );
    assert.equal(yield* Queue.take(t.ditos), "bash-um");
    assert.sameMembers(yield* t.emCurso, ["bash-dois", "bash-neto"]);
  }).pipe(Effect.scoped, Effect.provide(NODE)),
);

it.live("a failed command of another agent is over, even in a subagent", () =>
  Effect.gen(function* () {
    const motor = yield* JocaPermissoesMotor.make;
    const acabados: Array<string | undefined> = [];
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        definirRegraDoGithub({
          comandoAcabou: (_fio, chamada) => Effect.sync(() => void acabados.push(chamada)),
        } as Partial<RegraDoGithub> as RegraDoGithub),
      ),
      () => Effect.sync(() => definirRegraDoGithub(undefined)),
    );
    for (const driver of ["codex", "claudeAgent"])
      yield* motor.aoEvento({
        type: "turn-item.updated",
        threadId: fio,
        payload: {
          type: "command_execution",
          status: "failed",
          runId: null,
          nativeItemRef: { driver, nativeId: `de-${driver}`, strength: "strong" },
        },
      } as unknown as OrchestrationV2DomainEvent);
    assert.deepEqual(acabados, ["de-codex"]);
  }).pipe(Effect.scoped, Effect.provide(servidor(comAcp(pedirPorAcp({}, "allow-once"))))),
);

it.live("YOLO mode asks whose order it is before it answers for the provider", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const permissoes = yield* JocaPermissoes.JocaPermissoes;
    const avisos = yield* JocaAvisos.JocaAvisos;
    yield* criarChat;
    // They show the card of an order.
    yield* Layer.build(Regras.layer);
    yield* permissoes.definirYolo({ threadId: fio, on: true, by: "owner" });
    const motor = yield* JocaPermissoesMotor.make;
    yield* motor.start();
    const respondido = yield* orchestrator.streamDomainEvents.pipe(
      Stream.filter(
        (evento) =>
          evento.type === "runtime-request.updated" && evento.payload.status === "resolved",
      ),
      Stream.runHead,
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("escreve"),
      threadId: fio,
      messageId: MessageId.make("escreve"),
      text: "Faz.",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "agent",
      creationSource: "mcp",
      senderThreadId: ThreadId.make("thread:outro"),
    });
    const evento = Option.getOrThrow(yield* Fiber.join(respondido));
    assert(evento.type === "runtime-request.updated");
    assert.equal(evento.payload.decision, "decline");
    const [cartao, ...mais] = yield* avisos.todos;
    assert.lengthOf(mais, 0);
    assert.include(cartao?.action, { type: "rule", threadId: fio, order: true });
  }).pipe(
    Effect.scoped,
    Effect.provide(
      servidor(
        comAcp(
          pedirPorAcp(
            { title: "make build", kind: "execute", rawInput: { command: "make build" } },
            "reject-once",
          ),
        ),
      ),
    ),
  ),
);
