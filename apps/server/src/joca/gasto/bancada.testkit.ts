import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  AssistantId,
  EventId,
  MessageId,
  NodeId,
  type OrchestrationV2BotOrigin,
  type OrchestrationV2ProviderTurn,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  type ScheduledTaskId,
  type ScheduledTaskUpsertInput,
  type ServerProvider,
  type ThreadId,
  type TurnTokenUsage,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { FetchHttpClient } from "effect/http";
import * as TestClock from "effect/testing/TestClock";

import { layerPrices } from "../../../testkit/JocaGastoLedger.ts";
import type * as McpToolkitSupport from "../../../testkit/McpToolkitSupport.ts";
import {
  makeMessage,
  makeRun,
  makeThread,
  messageUpdatedEvent,
  runEvent,
  TEST_PROVIDER_DRIVER,
  threadCreatedEvent,
} from "../../../testkit/PersistenceFixtures.ts";
import * as EffectWorker from "../../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadViewers from "../../orchestration-v2/ThreadViewers.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import * as JocaMemoria from "../assistente/memoria/JocaMemoria.ts";
import * as JocaRegMotor from "../assistente/reg/JocaRegMotor.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import * as JocaRotinas from "../assistente/rotinas/JocaRotinas.ts";
import { bancada } from "../assistentes/bancada.testkit.ts";
import * as Gestao from "../assistentes/gestao.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import * as JocaGasto from "./JocaGasto.ts";
import * as Motor from "./motor.ts";

const AGORA = Date.parse("2026-12-23T12:00:00.000Z");
const CODEX = ProviderInstanceId.make("codex");

/** The server's own services, from the scheduler to the brake; only the agents and prices are made up. */
export const bancadaDoGasto = (
  options: {
    readonly turns?: Array<McpToolkitSupport.ScriptedStartedTurn>;
    /** How the account of the agent signs in. */
    readonly auth?: ServerProvider["auth"];
    readonly prices?: Parameters<typeof layerPrices>[0];
    /** A dispatch the server refuses. */
    readonly recusa?: string;
  } = {},
) => {
  const fios = Layer.effect(
    ThreadManagementService.ThreadManagementService,
    Effect.map(ThreadManagementService.ThreadManagementService, (threads) => ({
      ...threads,
      dispatch: (command: Parameters<typeof threads.dispatch>[0]) =>
        command.type === options.recusa
          ? Effect.die(`refused: ${command.type}`)
          : threads.dispatch(command),
    })),
  );
  const providers = Layer.effect(
    ProviderRegistry.ProviderRegistry,
    Effect.map(ProviderRegistry.ProviderRegistry, (empty) => ({
      ...empty,
      getProviders: Effect.succeed([
        {
          instanceId: CODEX,
          auth: options.auth ?? { status: "authenticated", type: "chatgpt" },
        } as ServerProvider,
      ]),
    })),
  ).pipe(Layer.provide(ProviderRegistry.layerEmpty));
  const servidor = Layer.mergeAll(JocaRotinas.layer, Gestao.layer).pipe(
    Layer.provideMerge(JocaRegMotor.layerServicos),
    Layer.provideMerge(Layer.merge(JocaMemoria.layer, JocaAssistentes.layer)),
    Layer.provideMerge(JocaGasto.layer.pipe(Layer.provide(layerPrices(options.prices)))),
    Layer.provideMerge(Layer.mergeAll(JocaAvisos.layer, ThreadViewers.layer, providers)),
    Layer.provideMerge(fios),
    Layer.provideMerge(bancada({ turns: options.turns ?? [] })),
    Layer.provide(FetchHttpClient.layer),
    Layer.provideMerge(NodeCrypto.layer),
  );
  // Set before anything starts: a clock that jumps decades runs every timer of the server on the way.
  return Layer.unwrap(Effect.as(TestClock.setTime(AGORA), servidor));
};

/** The engine running, an assistant to work for, and the ways work reaches the ledger. */
export const preparar = Effect.fn("test.preparar")(function* () {
  const motor = yield* Motor.make;
  yield* motor.start();
  const sink = yield* EventSink.EventSinkV2;
  const tasks = yield* ScheduledTaskService.ScheduledTaskService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
  const gasto = yield* JocaGasto.JocaGasto;
  const rotinas = yield* JocaRotinas.JocaRotinas;
  const avisos = yield* JocaAvisos.JocaAvisos;
  const ana = yield* (yield* Gestao.JocaAssistentesGestao).criar({
    requestId: AssistantId.make("0d9c1a52-8f0e-4b6e-9d53-5b1f6f0a7c11"),
    name: "Ana",
    instructions: "Trata da loja.",
    modelSelection: { instanceId: CODEX, model: "test" },
  });
  const projectId = ana.projectId!;
  let eventos = 0;
  const id = () => `test:${(eventos += 1)}`;

  const criarRotina = Effect.fn("test.criarRotina")(function* (
    schedule: ScheduledTaskUpsertInput["schedule"] = { type: "interval", everyMs: 3_600_000 },
    extra: Partial<ScheduledTaskUpsertInput> = {},
  ) {
    const { task } = yield* tasks.upsert({
      title: "Encomendas",
      prompt: "Vê as encomendas.",
      enabled: true,
      schedule,
      assistantId: ana.id,
      delivery: "message",
      projectId,
      threadId: ana.mainThreadId!,
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: CODEX, model: "test" },
      runtimeMode: "full-access",
      interactionMode: "default",
      createdBy: "user",
      creationSource: "web",
      ...extra,
    });
    return task.id;
  });

  /** A run started by a message, as the server leaves it. */
  const corrida = Effect.fn("test.corrida")(function* (
    threadId: ThreadId,
    nome: string,
    routineId?: ScheduledTaskId,
    ordinal = 1,
    message: { readonly createdBy?: "user"; readonly status?: "queued" } = {},
  ) {
    const now = yield* DateTime.now;
    const run = makeRun(threadId, RunId.make(nome), now, {
      ordinal,
      status: message.status ?? "running",
      userMessageId: MessageId.make(`message:${nome}`),
      providerInstanceId: CODEX,
    });
    yield* sink.write({
      events: [
        messageUpdatedEvent(
          id(),
          makeMessage(threadId, run.userMessageId, now, {
            role: "user",
            createdBy: message.createdBy ?? "agent",
            runId: run.id,
            ...(routineId === undefined ? {} : { scheduledTaskId: routineId }),
          }),
        ),
        runEvent(id(), "run.created", run),
      ],
    });
    return run.id;
  });

  const lancarBot = Effect.fn("test.lancarBot")(function* (threadId: ThreadId, launcher: ThreadId) {
    const now = yield* DateTime.now;
    const bot: OrchestrationV2BotOrigin = {
      launcher: { environmentId: null, threadId: launcher },
      assistantId: null,
      assistantEnvironmentId: null,
      launchedAt: DateTime.formatIso(now),
      promotedAt: null,
      promotedBy: null,
    };
    yield* sink.write({
      events: [
        threadCreatedEvent(
          id(),
          makeThread(threadId, now, {
            projectId,
            bot,
            providerInstanceId: CODEX,
            modelSelection: { instanceId: CODEX, model: "test" },
          }),
        ),
      ],
    });
  });

  /** What the agent reports of a turn, in the middle of it or at its end. */
  const usou = Effect.fn("test.usou")(function* (
    threadId: ThreadId,
    runId: RunId,
    uso: { readonly inputTokens: number; readonly outputTokens?: number } & Partial<TurnTokenUsage>,
    turno: Partial<OrchestrationV2ProviderTurn> = {},
  ) {
    const now = yield* DateTime.now;
    const status = turno.status ?? "completed";
    yield* sink.write({
      events: [
        {
          id: EventId.make(id()),
          type: "provider-turn.updated",
          threadId,
          runId,
          driver: TEST_PROVIDER_DRIVER,
          providerInstanceId: CODEX,
          occurredAt: now,
          payload: {
            id: ProviderTurnId.make(`turn:${runId}`),
            providerThreadId: ProviderThreadId.make(`provider:${runId}`),
            nodeId: NodeId.make(`node:${runId}`),
            runAttemptId: `attempt:${runId}` as never,
            nativeTurnRef: null,
            ordinal: 1,
            startedAt: now,
            completedAt: status === "running" ? null : now,
            turnTokenUsage: {
              usageScope: "main_agent",
              hasSubagents: false,
              usageStatus: "complete",
              outputTokens: 0,
              ...uso,
            } as TurnTokenUsage,
            ...turno,
            status,
          },
        },
      ],
    });
  });

  /** Three ordinary days, so there is a usual to compare with. */
  const costume = Effect.fn("test.costume")(function* (
    routineId: ScheduledTaskId,
    inputTokens: number,
  ) {
    for (const dia of ["20", "21", "22"]) {
      yield* gasto.recordUsage({
        usageId: `costume:${dia}`,
        feature: "routine",
        billing: "plan",
        provider: CODEX,
        model: "test",
        routineId,
        occurredAt: `2026-12-${dia}T09:00:00.000Z`,
        units: { inputTokens },
      });
    }
  });

  /** Stops what was asked to stop: the server gives a silent agent some seconds to confirm it. */
  const parar = Effect.fn("test.parar")(function* () {
    const fiber = yield* Effect.forkChild(worker.drain());
    for (let segundo = 0; segundo < 60 && fiber.pollUnsafe() === undefined; segundo += 1) {
      yield* TestClock.adjust("1 second");
    }
    yield* Fiber.join(fiber);
  });

  const tarefa = (routineId: ScheduledTaskId) =>
    tasks.find(routineId).pipe(Effect.map((task) => task!));
  const abertos = avisos.todos.pipe(
    Effect.map((todos) => todos.filter(({ status }) => status === "open")),
  );

  return {
    ana,
    chat: ana.mainThreadId!,
    sink,
    tasks,
    threads,
    worker,
    gasto,
    rotinas,
    id,
    criarRotina,
    corrida,
    lancarBot,
    usou,
    costume,
    parar,
    tarefa,
    abertos,
  };
});

/** Gives the engine's own fibres their turn until this holds. */
export const ate = Effect.fn("test.ate")(function* <E, R>(certo: Effect.Effect<boolean, E, R>) {
  for (let tentativa = 0; tentativa < 2_000; tentativa += 1) {
    if (yield* certo) return;
    yield* Effect.yieldNow;
  }
  return yield* Effect.die("The server never got there");
});
