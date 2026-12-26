import { assert, it as effectIt } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  NodeId,
  type ScheduledTask,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts";
import { pedidoDoAviso } from "@t3tools/shared/jocaAvisos";
import { McpSchema, McpServer } from "effect/ai";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { describe, expect, it } from "vite-plus/test";

import type * as McpToolkitSupport from "../../../testkit/McpToolkitSupport.ts";
import { makeThread, threadCreatedEvent } from "../../../testkit/PersistenceFixtures.ts";

import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import type * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { rotinaDoPedido } from "../assistente/rotinas/dono.ts";
import { ate, bancadaDoGasto, preparar } from "./bancada.testkit.ts";
import * as Motor from "./motor.ts";

const threadId = ThreadId.make("chat");
const task = (id: string, lastRunAt: string) =>
  ({ id: ScheduledTaskId.make(id), threadId, lastRunAt }) as unknown as ScheduledTask;
const tasks = [task("old", "2026-12-22T09:00:00.000Z"), task("new", "2026-12-23T09:00:00.000Z")];

describe("rotinaDoPedido", () => {
  it("charges the routine whose message started the run, not the first one in the chat", () => {
    const from = (scheduledTaskId: string) =>
      rotinaDoPedido(
        { createdBy: "agent", scheduledTaskId: ScheduledTaskId.make(scheduledTaskId) },
        tasks,
        threadId,
      );
    expect(from("new")?.id).toBe("new");
    // An alarm leaves the list when it runs.
    expect(from("gone")).toEqual({ id: "gone", task: undefined });
  });

  it("leaves what the person writes in that chat out of the routine", () => {
    expect(rotinaDoPedido({ createdBy: "user" }, tasks, threadId)).toBeNull();
  });
});

describe("unitsOf", () => {
  it("adds the subagents and compactions to the turn", () => {
    const units = Motor.unitsOf({
      turnTokenUsage: {
        usageScope: "main_agent",
        usageStatus: "partial",
        inputTokens: 100,
        cachedInputTokens: 60,
        outputTokens: 10,
        otherUsage: { inputTokens: 1_000, outputTokens: 50 },
      },
    } as Parameters<typeof Motor.unitsOf>[0]);
    expect(units).toEqual({ inputTokens: 1_100, outputTokens: 60, cachedInputTokens: 60 });
  });
});

type Threads = ThreadManagementService.ThreadManagementService["Service"];

/** A message of the person's, sent while the chat is busy. */
const escrever = (threads: Threads, threadId: ThreadId) =>
  threads.dispatch({
    type: "message.dispatch",
    commandId: CommandId.make("pessoa:fila"),
    threadId,
    messageId: MessageId.make("message:pessoa"),
    text: "E as devoluções?",
    attachments: [],
    dispatchMode: { type: "queue_after_active" },
    createdBy: "user",
    creationSource: "web",
  });

/** The state of each run of a chat, oldest first. */
const estados = (threads: Threads, threadId: ThreadId) =>
  threads
    .getThreadRecords(threadId, ["runs"])
    .pipe(
      Effect.map(({ runs }) =>
        runs.toSorted((a, b) => a.ordinal - b.ordinal).map(({ status }) => status),
      ),
    );

const bot = ThreadId.make("thread:bot");
const botDoBot = ThreadId.make("thread:bot-do-bot");
const ajudante = ThreadId.make("thread:ajudante");

describe("the spend engine on the real server", () => {
  effectIt.effect("charges a routine for its bots, their bots and its helpers, as one run", () =>
    Effect.gen(function* () {
      const { chat, sink, gasto, id, criarRotina, corrida, lancarBot, usou } = yield* preparar();
      const sql = yield* SqlClient.SqlClient;
      const routineId = yield* criarRotina();
      const daRotina = yield* corrida(chat, "run:rotina", routineId);
      yield* lancarBot(bot, chat);
      const doBot = yield* corrida(bot, "run:bot");
      yield* lancarBot(botDoBot, bot);
      const doNeto = yield* corrida(botDoBot, "run:neto");
      const now = yield* DateTime.now;
      yield* sink.write({
        events: [
          threadCreatedEvent(
            id(),
            makeThread(ajudante, now, {
              lineage: {
                rootThreadId: chat,
                parentThreadId: chat,
                relationshipToParent: "subagent",
              },
            }),
          ),
          {
            id: id() as never,
            type: "subagent.updated",
            threadId: chat,
            runId: daRotina,
            occurredAt: now,
            payload: {
              id: NodeId.make("node:ajudante"),
              threadId: chat,
              runId: daRotina,
              parentNodeId: NodeId.make("node:rotina"),
              origin: "app_owned",
              createdBy: "agent",
              driver: "codex" as never,
              providerInstanceId: "codex" as never,
              providerThreadId: null,
              childThreadId: ajudante,
              nativeTaskRef: null,
              prompt: "Conta as encomendas.",
              title: null,
              model: null,
              status: "running",
              result: null,
              startedAt: now,
              completedAt: null,
              updatedAt: now,
            },
          },
        ],
      });
      const doAjudante = yield* corrida(ajudante, "run:ajudante");

      yield* usou(chat, daRotina, { inputTokens: 1_000 });
      yield* usou(bot, doBot, { inputTokens: 2_000 });
      yield* usou(botDoBot, doNeto, { inputTokens: 4_000 });
      yield* usou(ajudante, doAjudante, { inputTokens: 8_000 });
      const total = gasto.summary({ groupBy: "routine" });
      yield* ate(total.pipe(Effect.map(({ plan }) => plan.records === 4)));
      const { buckets } = yield* total;
      assert.deepEqual(
        buckets.map(({ key, plan }) => [key, plan.inputTokens]),
        [[routineId, 15_000]],
      );
      assert.deepEqual(yield* sql`SELECT DISTINCT run_id AS id FROM joca_usage_records`, [
        { id: daRotina },
      ]);
    }).pipe(Effect.provide(bancadaDoGasto())),
  );

  effectIt.effect(
    "stops a routine halfway, with its bot, and only the person's Yes brings it back",
    () => {
      const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
      return Effect.gen(function* () {
        const { chat, tasks, threads, worker, rotinas, abertos, ...resto } = yield* preparar();
        const { criarRotina, corrida, lancarBot, usou, costume, parar, tarefa } = resto;
        const routineId = yield* criarRotina();
        yield* costume(routineId, 10_000);
        yield* tasks.runNow({ id: routineId });
        yield* worker.drain();
        assert.lengthOf(turns, 1);
        const daRotina = (yield* threads.getThreadShell(chat))!.activeRunId!;
        yield* TestClock.adjust("1 minute");
        yield* lancarBot(bot, chat);
        yield* threads.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("lanca:bot"),
          threadId: bot,
          messageId: MessageId.make("message:bot"),
          text: "Conta as encomendas.",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "agent",
          creationSource: "mcp",
        });
        yield* worker.drain();
        assert.lengthOf(turns, 2);
        const doBot = (yield* threads.getThreadShell(bot))!.activeRunId!;

        // Reading the same pages from the cache again is not more work.
        yield* usou(
          chat,
          daRotina,
          { inputTokens: 900_000, cachedInputTokens: 899_000 },
          { status: "running" },
        );
        yield* usou(bot, doBot, { inputTokens: 28_000 }, { status: "running" });
        yield* ate(
          resto.gasto.summary({}).pipe(Effect.map(({ plan }) => plan.inputTokens === 958_000)),
        );
        assert.isTrue((yield* tarefa(routineId)).enabled);

        // The bot goes on and on, without having ended its turn yet.
        yield* usou(bot, doBot, { inputTokens: 60_000 }, { status: "running" });
        yield* ate(abertos.pipe(Effect.map(({ length }) => length === 1)));
        yield* parar();
        assert.isFalse((yield* tarefa(routineId)).enabled);
        for (const [threadId, runId] of [
          [chat, daRotina],
          [bot, doBot],
        ] as const) {
          const { runs } = yield* threads.getThreadRecords(threadId, ["runs"], { runIds: [runId] });
          assert.equal(runs[0]?.status, "interrupted", threadId);
        }
        const [aviso] = yield* abertos;
        assert.match(
          aviso!.body,
          /61[,.\s]000.*(I also stopped the run in progress|Parei também)/u,
        );
        assert.isUndefined(aviso!.expiresAt ?? undefined);

        // Turned on some other way, the same level stops it again.
        yield* tasks.setEnabled({ id: routineId, enabled: true });
        const outra = yield* corrida(chat, "run:outra", routineId, 5);
        yield* usou(chat, outra, { inputTokens: 1 });
        yield* ate(tarefa(routineId).pipe(Effect.map(({ enabled }) => !enabled)));

        const { noticeId } = (yield* rotinas.pedirParaLigar(routineId))!;
        const pergunta = (yield* abertos).find(({ id }) => id === noticeId)!;
        yield* rotinas.decidirAviso({
          id: noticeId,
          seen: pedidoDoAviso(pergunta),
          decision: "approve",
        });
        assert.isTrue((yield* tarefa(routineId)).enabled);
        const depois = yield* corrida(chat, "run:depois", routineId, 6);
        yield* usou(chat, depois, { inputTokens: 1 });
        yield* ate(
          resto.gasto.summary({}).pipe(Effect.map(({ plan }) => plan.inputTokens === 990_002)),
        );
        for (let volta = 0; volta < 50; volta += 1) yield* Effect.yieldNow;
        assert.isTrue((yield* tarefa(routineId)).enabled);
      }).pipe(Effect.provide(bancadaDoGasto({ turns })));
    },
  );

  effectIt.effect("asks about a routine without a schedule past sixty runs in an hour", () =>
    Effect.gen(function* () {
      const { chat, abertos, criarRotina, corrida, usou, tarefa } = yield* preparar();
      const routineId = yield* criarRotina({ type: "webhook" });
      for (let vez = 1; vez <= 60; vez += 1) {
        const run = yield* corrida(chat, `run:${vez}`, routineId, vez);
        yield* usou(chat, run, { inputTokens: 10 });
      }
      for (let volta = 0; volta < 500; volta += 1) yield* Effect.yieldNow;
      assert.isTrue((yield* tarefa(routineId)).enabled);
      const run = yield* corrida(chat, "run:61", routineId, 61);
      yield* usou(chat, run, { inputTokens: 10 });
      yield* ate(tarefa(routineId).pipe(Effect.map(({ enabled }) => !enabled)));
      yield* ate(abertos.pipe(Effect.map(({ length }) => length === 1)));
      assert.include((yield* abertos)[0]!.body, "61");
    }).pipe(Effect.provide(bancadaDoGasto())),
  );

  effectIt.effect.each(["approve", "decline"] as const)(
    "asks after two hours alone whether a routine's run should stop: %s",
    (decision) => {
      const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
      return Effect.gen(function* () {
        const { chat, tasks, threads, worker, rotinas, abertos, criarRotina, parar } =
          yield* preparar();
        const fila = estados(threads, chat);
        const routineId = yield* criarRotina();
        yield* tasks.runNow({ id: routineId });
        yield* worker.drain();
        const estado = Effect.map(threads.getThreadShell(chat), (shell) => shell!.activeRunId);
        assert.isNotNull(yield* estado);
        for (let volta = 0; volta < 500; volta += 1) yield* Effect.yieldNow;
        yield* TestClock.adjust("119 minutes");
        assert.lengthOf(yield* abertos, 0);
        yield* TestClock.adjust("2 minutes");
        yield* ate(abertos.pipe(Effect.map(({ length }) => length === 1)));
        const [aviso] = yield* abertos;
        assert.equal(aviso!.action?.type, "longRun");
        // The hour went by, so the routine's next turn is already in line, and the person writes.
        yield* escrever(threads, chat);
        assert.deepEqual(yield* fila, ["running", "queued", "queued"]);
        yield* rotinas.decidirAviso({ id: aviso!.id, seen: pedidoDoAviso(aviso!), decision });
        yield* parar();
        // Stopped, only the routine's turn leaves the line, and the person's message runs.
        assert.deepEqual(
          yield* fila,
          decision === "approve"
            ? ["interrupted", "cancelled", "running"]
            : ["running", "queued", "queued"],
        );
        assert.isTrue((yield* tasks.find(routineId))!.enabled);
      }).pipe(Effect.provide(bancadaDoGasto({ turns })));
    },
  );

  effectIt.effect("stops the run even when the one in the queue cannot be taken out", () => {
    const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
    return Effect.gen(function* () {
      const { chat, tasks, threads, worker, abertos, ...resto } = yield* preparar();
      const { criarRotina, usou, costume, parar } = resto;
      const routineId = yield* criarRotina();
      yield* costume(routineId, 10_000);
      yield* tasks.runNow({ id: routineId });
      yield* worker.drain();
      const daRotina = (yield* threads.getThreadShell(chat))!.activeRunId!;
      yield* TestClock.adjust("1 minute");
      yield* tasks.runNow({ id: routineId });
      yield* worker.drain();

      yield* usou(chat, daRotina, { inputTokens: 60_000 }, { status: "running" });
      yield* ate(abertos.pipe(Effect.map(({ length }) => length === 1)));
      yield* parar();
      assert.equal((yield* estados(threads, chat))[0], "interrupted");
    }).pipe(Effect.provide(bancadaDoGasto({ turns, recusa: "queued-run.cancel" })));
  });

  effectIt.effect("stops only the routine's work: the person's waiting message runs next", () => {
    const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
    return Effect.gen(function* () {
      const { chat, tasks, threads, worker, abertos, ...resto } = yield* preparar();
      const { criarRotina, usou, costume, parar } = resto;
      const routineId = yield* criarRotina();
      yield* costume(routineId, 10_000);
      yield* tasks.runNow({ id: routineId });
      yield* worker.drain();
      const daRotina = (yield* threads.getThreadShell(chat))!.activeRunId!;
      yield* escrever(threads, chat);
      yield* TestClock.adjust("1 minute");
      yield* tasks.runNow({ id: routineId });
      yield* worker.drain();
      assert.deepEqual(yield* estados(threads, chat), ["running", "queued", "queued"]);

      yield* usou(chat, daRotina, { inputTokens: 60_000 }, { status: "running" });
      yield* ate(abertos.pipe(Effect.map(({ length }) => length === 1)));
      yield* parar();
      assert.deepEqual(yield* estados(threads, chat), ["interrupted", "running", "cancelled"]);
    }).pipe(Effect.provide(bancadaDoGasto({ turns })));
  });

  effectIt.effect("goes on measuring a run made by hand while the routine is off", () => {
    const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
    return Effect.gen(function* () {
      const { chat, tasks, threads, worker, abertos, ...resto } = yield* preparar();
      const { criarRotina, usou, costume, parar, tarefa } = resto;
      const sql = yield* SqlClient.SqlClient;
      const paragens = sql`SELECT 1 FROM joca_routine_suspensions`.pipe(
        Effect.map(({ length }) => length),
      );
      const routineId = yield* criarRotina();
      yield* costume(routineId, 10_000);
      yield* tasks.runNow({ id: routineId });
      yield* worker.drain();
      const primeira = (yield* threads.getThreadShell(chat))!.activeRunId!;
      yield* usou(chat, primeira, { inputTokens: 60_000 }, { status: "running" });
      yield* ate(abertos.pipe(Effect.map(({ length }) => length === 1)));
      yield* parar();
      assert.isFalse((yield* tarefa(routineId)).enabled);

      yield* TestClock.adjust("1 minute");
      yield* tasks.runNow({ id: routineId });
      yield* worker.drain();
      const aMao = (yield* threads.getThreadShell(chat))!.activeRunId!;
      // Under three times what stopped it, as after a Yes.
      yield* usou(chat, aMao, { inputTokens: 1_000 }, { status: "running" });
      for (let volta = 0; volta < 500; volta += 1) yield* Effect.yieldNow;
      assert.equal(yield* paragens, 1);
      yield* usou(chat, aMao, { inputTokens: 200_000 }, { status: "running" });
      yield* ate(paragens.pipe(Effect.map((total) => total === 2)));
      for (let volta = 0; volta < 500; volta += 1) yield* Effect.yieldNow;
      yield* parar();
      assert.deepEqual(yield* estados(threads, chat), ["interrupted", "interrupted"]);
    }).pipe(Effect.provide(bancadaDoGasto({ turns })));
  });

  effectIt.effect("asks the person instead of running by hand a routine the brake stopped", () =>
    Effect.gen(function* () {
      const { abertos, criarRotina, corrida, chat, usou, costume, tarefa } = yield* preparar();
      const routineId = yield* criarRotina();
      yield* costume(routineId, 10_000);
      const run = yield* corrida(chat, "run:rotina", routineId);
      yield* usou(chat, run, { inputTokens: 60_000 });
      yield* ate(abertos.pipe(Effect.map(({ length }) => length === 1)));
      yield* ate(tarefa(routineId).pipe(Effect.map(({ enabled }) => !enabled)));

      const result = yield* (yield* McpServer.McpServer)
        .callTool({ name: "run_scheduled_task_now", arguments: { taskId: routineId } })
        .pipe(
          Effect.provideService(McpInvocationContext.McpInvocationContext, {
            environmentId: EnvironmentId.make("environment"),
            requestNamespace: "client:pessoa",
            thread: undefined,
            client: { sessionId: "pessoa", label: "Claude Code", access: "full-access" },
            issuedAt: 0,
            capabilities: new Set<McpInvocationContext.McpCapability>(["orchestration"]),
          }),
          Effect.provideService(
            McpSchema.McpServerClient,
            McpSchema.McpServerClient.of({
              clientId: 1,
              protocolVersion: "2025-06-18",
              clientCapabilities: {},
              clientInfo: { name: "joca-gasto", version: "1" },
              initializePayload: {
                protocolVersion: "2025-06-18",
                capabilities: {},
                clientInfo: { name: "joca-gasto", version: "1" },
              },
              getClient: Effect.die("unused"),
            }),
          ),
        );
      assert.isTrue(result.isError);
      assert.include(JSON.stringify(result.content), "Nothing was run");
      assert.isNull((yield* tarefa(routineId)).lastRunAt);
    }).pipe(
      Effect.provide(
        McpHttpServer.layerThreadToolkit.pipe(
          Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
          Layer.provideMerge(bancadaDoGasto()),
        ),
      ),
    ),
  );

  effectIt.effect("tells about a stop the app died before telling, once", () =>
    Effect.gen(function* () {
      const { tasks, abertos, criarRotina } = yield* preparar();
      const sql = yield* SqlClient.SqlClient;
      const routineId = yield* criarRotina();
      // Off and recorded, with no notice: what is left when the app dies in between.
      yield* tasks.setEnabled({ id: routineId, enabled: false });
      yield* sql`
        INSERT INTO joca_routine_suspensions (
          routine_id, routine_name, suspended_at, reason, metric, observed_value, baseline_value
        ) VALUES (
          ${routineId}, 'Encomendas', ${DateTime.formatIso(yield* DateTime.now)},
          'usual', 'tokens', 61000, 10000
        )
      `;
      yield* (yield* Motor.make).start();
      yield* ate(abertos.pipe(Effect.map(({ length }) => length === 1)));
      yield* (yield* Motor.make).start();
      for (let volta = 0; volta < 500; volta += 1) yield* Effect.yieldNow;
      assert.lengthOf(yield* abertos, 1);
    }).pipe(Effect.provide(bancadaDoGasto())),
  );

  effectIt.effect.each([{ asks: "person" }, { asks: "routine" }] as const)(
    "charges a bot to the $asks's run that was working, not to the one waiting in line",
    ({ asks }) =>
      Effect.gen(function* () {
        const { chat, gasto, criarRotina, corrida, lancarBot, usou } = yield* preparar();
        const sql = yield* SqlClient.SqlClient;
        const routineId = yield* criarRotina();
        const dePessoa = [undefined, { createdBy: "user" }] as const;
        const deRotina = [routineId, {}] as const;
        const [primeira, fila] = asks === "person" ? [dePessoa, deRotina] : [deRotina, dePessoa];
        yield* corrida(chat, "run:primeira", primeira[0], 1, primeira[1]);
        yield* TestClock.adjust("1 minute");
        yield* corrida(chat, "run:fila", fila[0], 2, { ...fila[1], status: "queued" });
        yield* TestClock.adjust("1 minute");
        yield* lancarBot(bot, chat);
        const doBot = yield* corrida(bot, "run:bot");
        yield* usou(bot, doBot, { inputTokens: 60_000 });
        yield* ate(gasto.summary({}).pipe(Effect.map(({ plan }) => plan.records === 1)));
        assert.deepEqual(yield* sql`SELECT routine_id AS id FROM joca_usage_records`, [
          { id: asks === "person" ? null : routineId },
        ]);
      }).pipe(Effect.provide(bancadaDoGasto())),
  );

  effectIt.effect.each([{ last: "the person" }, { last: "another routine" }] as const)(
    "keeps a routine's own chat its own, when the main chat last worked for $last",
    ({ last }) =>
      Effect.gen(function* () {
        const { chat, gasto, tarefa, criarRotina, corrida, lancarBot, usou } = yield* preparar();
        const sql = yield* SqlClient.SqlClient;
        const outra = yield* criarRotina();
        yield* last === "the person"
          ? corrida(chat, "run:principal", undefined, 1, { createdBy: "user" })
          : corrida(chat, "run:principal", outra);
        yield* TestClock.adjust("1 minute");
        yield* lancarBot(bot, chat);
        const routineId = yield* criarRotina(undefined, { delivery: "bot" });
        // Only a chat it opened itself takes a routine: bound here as its first run leaves it.
        yield* sql`UPDATE scheduled_tasks SET thread_id = ${bot} WHERE task_id = ${routineId}`;
        assert.equal((yield* tarefa(routineId)).threadId, bot);
        const primeira = yield* corrida(bot, "run:rotina", routineId);
        // It goes on by itself, as after a helper ends.
        const depois = yield* corrida(bot, "run:continua", undefined, 2);
        yield* usou(bot, primeira, { inputTokens: 1_000 });
        yield* usou(bot, depois, { inputTokens: 700_000 });
        yield* ate(gasto.summary({}).pipe(Effect.map(({ plan }) => plan.records === 2)));
        assert.deepEqual(yield* sql`SELECT DISTINCT routine_id AS id FROM joca_usage_records`, [
          { id: routineId },
        ]);
      }).pipe(Effect.provide(bancadaDoGasto())),
  );

  effectIt.effect("counts a chat paid by key at list prices, and says so", () =>
    Effect.gen(function* () {
      const { chat, gasto, corrida, usou } = yield* preparar();
      const conhecido = yield* corrida(chat, "run:1");
      yield* usou(
        chat,
        conhecido,
        { inputTokens: 1_000_000, outputTokens: 100_000 },
        { model: "list-model" },
      );
      const novo = yield* corrida(chat, "run:2", undefined, 2);
      yield* usou(chat, novo, { inputTokens: 10 }, { model: "brand-new" });
      yield* ate(gasto.summary({}).pipe(Effect.map(({ paid }) => paid.records === 2)));
      const { paid, budget } = yield* gasto.summary({});
      assert.deepEqual(paid.byCurrency, [{ currency: "USD", minorUnits: 300 }]);
      assert.equal(paid.estimatedCostRecords, 1);
      assert.equal(paid.unknownCostRecords, 1);
      assert.equal(budget.currentMonthSpentMinorUnits, 300);
    }).pipe(
      Effect.provide(
        bancadaDoGasto({
          auth: { status: "authenticated", type: "amazonBedrock" },
          prices: { "list-model": { input: 2, output: 10 } },
        }),
      ),
    ),
  );

  effectIt.effect("never turns an account it cannot tell into money, unless the use tells", () =>
    Effect.gen(function* () {
      const { chat, gasto, corrida, usou } = yield* preparar();
      const contas = [undefined, "plan", "key"] as const;
      for (const [index, account] of contas.entries()) {
        const run = yield* corrida(chat, `run:${index}`, undefined, index + 1);
        yield* usou(chat, run, {
          inputTokens: 10,
          costUsd: 6,
          ...(account === undefined ? {} : { account }),
        });
      }
      yield* ate(
        gasto.summary({}).pipe(Effect.map(({ plan, paid }) => plan.records + paid.records === 3)),
      );
      const { plan, paid } = yield* gasto.summary({});
      assert.equal(plan.unsureRecords, 1);
      assert.deepEqual(paid.byCurrency, [{ currency: "USD", minorUnits: 600 }]);
    }).pipe(
      Effect.provide(bancadaDoGasto({ auth: { status: "authenticated", type: "opencode" } })),
    ),
  );
});
