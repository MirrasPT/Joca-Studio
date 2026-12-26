/** A chat of the person's, after an assistant wrote in it, whenever the app goes on by itself. */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  EventId,
  jocaAudioMessageId,
  MessageId,
  PlanId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  ThreadId,
} from "@t3tools/contracts";
import * as ProviderContinuationRequests from "@t3tools/provider-core/server/ProviderContinuationRequests";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProviderReplayHarness from "../../../testkit/ProviderReplayHarness.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { CodexProviderCapabilities } from "../../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import { aoRetomar, definirGuarda } from "../copias/espera.ts";
import { pararTudoDeTeste } from "../copias/parar.testkit.ts";
import { definirParadoPara } from "../permissoes/politica.ts";
import * as JocaAssistentes from "./JocaAssistentes.ts";
import { comAssistenteDeTeste } from "./testkit.ts";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.4" };
const projectId = ProjectId.make("project:loja");
const pessoa = ThreadId.make("thread:da-pessoa");
const doAssistente = ThreadId.make("thread:do-assistente");

const CONVIDADO = JSON.stringify({
  version: 1,
  records: [],
  guest: { guestMessageId: "guest-message:1", name: "Ana", text: "Publica.", shareId: "share:1" },
});

const servidor = (
  name: string,
  baseDeDados: typeof Sqlite.layerMemory,
  options: ProviderReplayHarness.ProviderReplayLayerOptions = { runEffectWorker: false },
) => {
  const databaseLayer = baseDeDados.pipe(Layer.provide(NodeServices.layer));
  return ProviderReplayHarness.layerWithRegistry(
    { name },
    ProviderAdapterRegistry.layerSingle({
      instanceId,
      driver,
      getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
      planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
      openSession: () => Effect.die("no provider here"),
    }),
    { databaseLayer, ...options },
  ).pipe(Layer.provideMerge(databaseLayer));
};

const quem = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const assistentes = yield* JocaAssistentes.make.pipe(
      Effect.provideService(ServerEnvironment.ServerEnvironmentIdentity, {
        getEnvironmentId: Effect.succeed(EnvironmentId.make("env-dev")),
      }),
    );
    const autoridade = yield* assistentes.autoridadeDoFio(threadId);
    return autoridade.tipo === "nenhuma" ? null : autoridade.assistantId;
  });

const escrever = (
  id: string,
  extra:
    | {
        readonly createdBy: "user";
        readonly creationSource: "web" | "server";
        readonly sourcePlanRef?: { readonly threadId: ThreadId; readonly planId: PlanId };
      }
    | {
        readonly createdBy: "agent";
        readonly creationSource: "mcp";
        readonly senderThreadId: ThreadId;
      },
  messageId = MessageId.make(`message:${id}`),
) =>
  Orchestrator.OrchestratorV2.use((orchestrator) =>
    orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`command:${id}`),
      threadId: pessoa,
      messageId,
      text: "Corre os testes; quando acabarem, publica.",
      attachments: [],
      modelSelection,
      dispatchMode: { type: "start_immediately" },
      ...extra,
    }),
  );

const ultimaCorrida = Orchestrator.OrchestratorV2.use((orchestrator) =>
  Effect.map(orchestrator.getThreadProjection(pessoa), ({ runs }) => runs.at(-1)!),
);

const acabar = Effect.gen(function* () {
  const run = yield* ultimaCorrida;
  const now = yield* DateTime.now;
  yield* (yield* EventSink.EventSinkV2).write({
    events: [
      {
        id: EventId.make(`event:end:${run.id}`),
        type: "run.updated",
        threadId: pessoa,
        runId: run.id,
        occurredAt: now,
        payload: { ...run, status: "completed", startedAt: now, completedAt: now },
      },
    ],
  });
});

const corridaNova = Orchestrator.OrchestratorV2.use((orchestrator) =>
  orchestrator.streamDomainEvents.pipe(
    Stream.filter((event) => event.type === "run.created" && event.threadId === pessoa),
    Stream.take(1),
    Stream.runDrain,
    Effect.forkScoped({ startImmediately: true }),
  ),
);

/** The assistant wrote in the person's chat, and its turn started. */
const comMensagemDoAssistente = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const { assistantId, mainThreadId } = yield* comAssistenteDeTeste("a");
  for (const threadId of [pessoa, doAssistente]) {
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`command:create:${threadId}`),
      threadId,
      projectId,
      title: threadId,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
      ...(threadId === pessoa
        ? {}
        : {
            bot: {
              launcher: { environmentId: null, threadId: mainThreadId },
              assistantId,
              assistantEnvironmentId: null,
              launchedAt: "2026-12-01T09:00:00.000Z",
              promotedAt: null,
              promotedBy: null,
            },
          }),
    });
  }
  assert.isNull(yield* quem(pessoa));
  yield* escrever("assistente", {
    createdBy: "agent",
    creationSource: "mcp",
    senderThreadId: doAssistente,
  });
  assert.equal(yield* quem(pessoa), assistantId);
  return assistantId;
});

const continuacoes = {
  "background work that ended": Effect.gen(function* () {
    yield* acabar;
    const nova = yield* corridaNova;
    yield* (yield* ProviderContinuationRequests.ProviderContinuationRequests).offer({
      threadId: pessoa,
      providerThreadId: ProviderThreadId.make("provider-thread:1"),
      driver,
      detail: "Background command completed.",
      notification: {
        source: { kind: "background_task" },
        outcome: "completed",
        summary: "Tests finished",
      },
      delivery: "message_text",
    });
    yield* Fiber.join(nova);
  }),
  "a move to another folder": Effect.gen(function* () {
    yield* acabar;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "thread.metadata.update",
      commandId: CommandId.make("command:move"),
      threadId: pessoa,
      worktreePath: "C:/dev/app-2",
      branch: "outra",
      continuation: { messageId: MessageId.make("message:move"), text: "Continua aqui." },
    });
  }),
  "a message to itself": acabar.pipe(
    Effect.andThen(
      escrever("si-proprio", {
        createdBy: "agent",
        creationSource: "mcp",
        senderThreadId: pessoa,
      }),
    ),
  ),
  "a delegate reporting back": Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const run = yield* ultimaCorrida;
    yield* orchestrator.dispatch({
      type: "delegated_task.request",
      commandId: CommandId.make("command:delegate"),
      parentThreadId: pessoa,
      parentRunId: run.id,
      parentNodeId: run.rootNodeId!,
      task: "Prepara",
      completionWake: "settled_only",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      createdBy: "agent",
      creationSource: "mcp",
    });
    const delegado = (yield* orchestrator.getThreadProjection(pessoa)).subagents[0]!.childThreadId!;
    yield* acabar;
    yield* escrever("delegado", {
      createdBy: "agent",
      creationSource: "mcp",
      senderThreadId: delegado,
    });
    assert.equal(yield* quem(delegado), yield* quem(pessoa));
  }),
};

it.effect.each(Object.entries(continuacoes))(
  "keeps the assistant's limits after %s, until the person writes",
  ([, continua]) =>
    Effect.gen(function* () {
      const assistantId = yield* comMensagemDoAssistente;
      yield* continua;
      assert.equal((yield* ultimaCorrida).ordinal, 2);
      assert.equal(yield* quem(pessoa), assistantId);
      yield* acabar;
      yield* escrever("pessoa", { createdBy: "user", creationSource: "web" });
      assert.isNull(yield* quem(pessoa));
    }).pipe(Effect.provide(servidor("joca-continuacao", Sqlite.layerMemory)), Effect.scoped),
);

it.effect("words the person says count as theirs, and a guest's or the server's do not", () =>
  Effect.gen(function* () {
    const assistantId = yield* comMensagemDoAssistente;
    yield* acabar;
    yield* escrever("servidor", { createdBy: "user", creationSource: "server" });
    assert.equal(yield* quem(pessoa), assistantId);

    yield* acabar;
    yield* escrever("convidado", { createdBy: "user", creationSource: "web" });
    // What a sent guest message carries; a client cannot write it itself.
    yield* (yield* SqlClient.SqlClient)`
      UPDATE orchestration_v2_projection_messages
      SET payload_json = json_set(payload_json, '$.context', json(${CONVIDADO}))
      WHERE message_id = 'message:convidado'
    `;
    assert.equal(yield* quem(pessoa), assistantId);

    yield* acabar;
    yield* escrever(
      "voz",
      { createdBy: "user", creationSource: "server" },
      MessageId.make(jocaAudioMessageId("trabalho-1")),
    );
    assert.isNull(yield* quem(pessoa));
  }).pipe(Effect.provide(servidor("joca-voz", Sqlite.layerMemory)), Effect.scoped),
);

it.effect("a plan the person tells to go ahead is theirs, whoever's turn wrote it", () =>
  Effect.gen(function* () {
    const assistantId = yield* comMensagemDoAssistente;
    const planId = PlanId.make("plan:1");
    const run = yield* ultimaCorrida;
    yield* (yield* EventSink.EventSinkV2).write({
      events: [
        {
          id: EventId.make("event:plan"),
          type: "plan.updated",
          threadId: pessoa,
          runId: run.id,
          occurredAt: yield* DateTime.now,
          payload: {
            id: planId,
            threadId: pessoa,
            runId: run.id,
            nodeId: run.rootNodeId!,
            status: "active",
            kind: "proposed_plan",
            markdown: "# Publicar",
          },
        },
      ],
    });
    yield* acabar;
    assert.equal(yield* quem(pessoa), assistantId);
    yield* escrever("plano", {
      createdBy: "user",
      creationSource: "web",
      sourcePlanRef: { threadId: pessoa, planId },
    });
    assert.deepEqual((yield* ultimaCorrida).sourcePlanRef, { threadId: pessoa, planId });
    assert.isNull(yield* quem(pessoa));
  }).pipe(Effect.provide(servidor("joca-plano", Sqlite.layerMemory)), Effect.scoped),
);

it.live.each<readonly [string, ReadonlyArray<ThreadId> | null]>([
  ["", null],
  [", at once in a chat of nobody's with the assistants stopped", []],
  [", only on resume in an assistant's chat", [pessoa]],
])("keeps the assistant's limits when a restart resumes the turn%s", ([, parados]) =>
  Effect.gen(function* () {
    const pasta = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({
      prefix: "joca-reinicio-",
    });
    const baseDeDados = Sqlite.layerFromPath(`${pasta}/state.sqlite`).pipe(
      Layer.provide(NodeServices.layer),
      Layer.orDie,
    );
    const antes = Effect.gen(function* () {
      const assistantId = yield* comMensagemDoAssistente;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { runs, attempts, nodes } = yield* orchestrator.getThreadProjection(pessoa);
      const run = runs[0]!;
      const now = yield* DateTime.now;
      const providerSessionId = ProviderSessionId.make("session:1");
      const providerThreadId = ProviderThreadId.make("provider-thread:1");
      const evento = { threadId: pessoa, occurredAt: now, driver, providerInstanceId: instanceId };
      yield* (yield* EventSink.EventSinkV2).write({
        events: [
          {
            ...evento,
            id: EventId.make("event:session"),
            type: "provider-session.attached",
            payload: {
              id: providerSessionId,
              driver,
              providerInstanceId: instanceId,
              status: "ready",
              cwd: pasta,
              model: modelSelection.model,
              capabilities: CodexProviderCapabilities,
              createdAt: now,
              updatedAt: now,
              lastError: null,
            },
          },
          {
            ...evento,
            id: EventId.make("event:provider-thread"),
            type: "provider-thread.updated",
            payload: {
              id: providerThreadId,
              appThreadId: pessoa,
              ownerNodeId: null,
              driver,
              providerInstanceId: instanceId,
              providerSessionId,
              nativeThreadRef: { driver, nativeId: "native:1", strength: "strong" },
              nativeConversationHeadRef: null,
              status: "active",
              firstRunOrdinal: 1,
              lastRunOrdinal: 1,
              handoffIds: [],
              forkedFrom: null,
              createdAt: now,
              updatedAt: now,
              pendingBackgroundTasks: [],
            },
          },
          {
            ...evento,
            id: EventId.make("event:run"),
            type: "run.updated",
            runId: run.id,
            payload: { ...run, status: "running", startedAt: now, providerThreadId },
          },
          {
            ...evento,
            id: EventId.make("event:attempt"),
            type: "run-attempt.updated",
            runId: run.id,
            nodeId: run.rootNodeId!,
            payload: {
              ...attempts.find(({ id }) => id === run.activeAttemptId)!,
              status: "running",
              startedAt: now,
              providerThreadId,
            },
          },
          {
            ...evento,
            id: EventId.make("event:node"),
            type: "node.updated",
            runId: run.id,
            nodeId: run.rootNodeId!,
            payload: {
              ...nodes.find(({ id }) => id === run.rootNodeId)!,
              status: "running",
              startedAt: now,
            },
          },
          {
            ...evento,
            id: EventId.make("event:turn"),
            type: "provider-turn.updated",
            runId: run.id,
            payload: {
              id: ProviderTurnId.make("provider-turn:1"),
              providerThreadId,
              nodeId: run.rootNodeId!,
              runAttemptId: run.activeAttemptId,
              nativeTurnRef: { driver, nativeId: "native-turn:1", strength: "strong" },
              ordinal: 1,
              status: "running",
              startedAt: now,
              completedAt: null,
            },
          },
        ],
      });
      if (parados !== null) yield* pararTudoDeTeste("owner", parados);
      return assistantId;
    }).pipe(Effect.provide(servidor("joca-antes", baseDeDados)), Effect.scoped);
    const assistantId = yield* antes;
    // What the server keeps for the resume, or nothing when the turn goes on by itself.
    const guardado = Deferred.makeUnsafe<void>();
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        if (parados !== null) definirParadoPara((id) => Effect.succeed(parados.includes(id)));
        definirGuarda(() => Deferred.succeed(guardado, undefined).pipe(Effect.as(false)));
      }),
      () =>
        Effect.sync(() => {
          definirParadoPara(undefined);
          definirGuarda(undefined);
        }),
    );

    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const jaRetomou = Effect.map(
        orchestrator.getThreadProjection(pessoa),
        ({ runs }) => runs.length > 1,
      );
      const nova = yield* corridaNova;
      if (parados?.length === 1) {
        yield* Deferred.await(guardado);
        assert.isFalse(yield* jaRetomou);
        yield* (yield* SqlClient.SqlClient)`UPDATE assistants_control SET suspended_at = NULL`;
        yield* Effect.yieldNow;
        yield* Effect.forEach([...aoRetomar], (efeito) => efeito, { discard: true });
      }
      if (!(yield* jaRetomou)) yield* Fiber.join(nova);
      const { runs } = yield* orchestrator.getThreadProjection(pessoa);
      assert.equal(runs[1]?.restartContinuationOfRunId, runs[0]!.id);
      assert.equal(yield* quem(pessoa), assistantId);
    }).pipe(
      Effect.provide(
        servidor("joca-depois", baseDeDados, {
          recoverOnStartup: true,
          continueThreadsAfterServerUpdate: true,
        }),
      ),
      Effect.scoped,
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
