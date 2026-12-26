import { assert, it } from "@effect/vitest";
import {
  AssistantId,
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ProviderSessionId,
  type RuntimeMode,
  type ScheduledTaskAssistantDelivery,
  type ScheduledTaskError,
  SCHEDULED_TASK_PROJECT_REMOVED,
  ScheduledTaskId,
  type ScheduledTaskSchedule,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { FORNECEDOR_FORA_DOS_ASSISTENTES } from "@t3tools/shared/jocaFornecedores";
import type * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import { ClaudeProviderCapabilities } from "../orchestration-v2/Adapters/ClaudeAdapterSupport.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import {
  makeProviderSession,
  makeThread,
  TEST_PROVIDER_INSTANCE_ID,
} from "../../testkit/PersistenceFixtures.ts";
import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../../testkit/CapturingCodexAdapter.ts";
import {
  makeScheduledTaskServiceLayer,
  makeStubLaunchResult,
} from "../../testkit/ScheduledTaskHarness.ts";
import { definirPortaDasRotinas } from "../joca/assistente/rotinas/portaRegisto.ts";
import { definirInstanciaServe } from "../joca/permissoes/politica.ts";
import * as ScheduledTaskService from "./ScheduledTaskService.ts";

const DAY = 86_400_000;
const START = Date.parse("2026-07-01T09:00:00.000Z");
const DAILY: ScheduledTaskSchedule = { type: "fixed_time", timeOfDay: "10:00" };
const ana = {
  id: AssistantId.make("ana"),
  projectId: ProjectId.make("project:ana"),
  mainThreadId: ThreadId.make("thread:ana"),
};
const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" } as const;

interface Sent {
  readonly to: ThreadId;
  readonly text: string;
}

const seedThread = (
  threadId: ThreadId,
  projectId: ProjectId,
  overrides: Parameters<typeof makeThread>[2] = {},
) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    yield* (yield* EventSink.EventSinkV2).write({
      events: [
        {
          id: EventId.make(`seed:${threadId}`),
          type: "thread.created",
          threadId,
          occurredAt: now,
          payload: makeThread(threadId, now, { projectId, ...overrides }),
        },
      ],
    });
  });

type LaunchChange = (
  launch: ReturnType<ThreadLaunchService.ThreadLaunchService["Service"]["launch"]>,
) => ReturnType<ThreadLaunchService.ThreadLaunchService["Service"]["launch"]>;

/** One assistant, and a server whose clock the test moves by hand. */
const withAssistant = <A, E>(
  test: (tools: {
    readonly service: ScheduledTaskService.ScheduledTaskService["Service"];
    readonly sql: SqlClient.SqlClient;
    /** What the server does each time it looks for work, and the runs it starts. */
    readonly poll: Effect.Effect<void>;
    /** The app closes and opens again on the same data. */
    readonly restart: Effect.Effect<void>;
    /** What turning everything back on calls, on the app that is open now. */
    readonly announce: Effect.Effect<void>;
    readonly sent: Effect.Effect<ReadonlyArray<Sent>>;
    readonly launched: Effect.Effect<ReadonlyArray<ThreadLaunchService.ThreadLaunchInput>>;
    /** What the next launch goes through instead of the real one. */
    readonly nextLaunch: (change: LaunchChange) => Effect.Effect<void>;
    readonly save: (
      id: string,
      schedule: ScheduledTaskSchedule,
      delivery: ScheduledTaskAssistantDelivery,
    ) => Effect.Effect<
      { readonly id: ScheduledTaskId; readonly dueAt: number },
      ScheduledTaskError
    >;
  }) => Effect.Effect<
    A,
    E,
    | EffectWorker.OrchestrationEffectWorkerV2
    | EventSink.EventSinkV2
    | ThreadManagementService.ThreadManagementService
  >,
  realLaunch = false,
  adapters?: NonNullable<Parameters<typeof makeScheduledTaskServiceLayer>[0]>["adapters"],
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(START);
    const sql = yield* SqlClient.SqlClient;
    const work = yield* Ref.make<Effect.Effect<void>>(Effect.void);
    const sent = yield* Ref.make<ReadonlyArray<Sent>>([]);
    const launched = yield* Ref.make<ReadonlyArray<ThreadLaunchService.ThreadLaunchInput>>([]);
    const launchChange = yield* Ref.make<LaunchChange | undefined>(undefined);
    const layer = makeScheduledTaskServiceLayer({
      sql,
      ...(adapters === undefined ? {} : { adapters }),
      scheduler: {
        register: (name, run) =>
          name !== "scheduled-tasks"
            ? Effect.void
            : Effect.context<Effect.Services<typeof run>>().pipe(
                Effect.flatMap((context) =>
                  Ref.set(work, run.pipe(Effect.provideContext(context), Effect.ignore)),
                ),
              ),
      },
      decorateLaunch: (real) => ({
        ...real,
        launch: (input) =>
          Ref.update(launched, (all) => [...all, input]).pipe(
            Effect.andThen(Ref.getAndSet(launchChange, undefined)),
            Effect.flatMap((change) => {
              const launch = realLaunch
                ? real.launch(input)
                : Effect.succeed(makeStubLaunchResult(ThreadId.make("thread:bot"), input));
              return change === undefined ? launch : change(launch);
            }),
          ),
      }),
      decorateThreadManagement: (real) => ({
        ...real,
        sendToThread: (input) =>
          Ref.update(sent, (all) => [...all, { to: input.threadId, text: input.text }]).pipe(
            Effect.andThen(real.sendToThread(input)),
          ),
      }),
    });
    return yield* Effect.gen(function* () {
      yield* seedThread(ana.mainThreadId, ana.projectId);
      yield* sql`INSERT INTO assistants ${sql.insert({
        assistant_id: ana.id,
        name: "Ana",
        state: "ready",
        origin: "created",
        workspace_root: "C:\\Users\\dev\\assistentes\\ana",
        project_id: ana.projectId,
        main_thread_id: ana.mainThreadId,
        created_at: "2026-07-01T09:00:00.000Z",
        updated_at: "2026-07-01T09:00:00.000Z",
      })}`;
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const running = yield* Ref.make(service);
      const scope = yield* Effect.scope;
      return yield* test({
        service,
        sql,
        poll: Effect.flatten(Ref.get(work)).pipe(
          Effect.andThen(Ref.get(running)),
          Effect.flatMap((current) =>
            current.subscribeList().pipe(
              Stream.filter(({ tasks }) => tasks.every((task) => task.lastRunStatus !== "running")),
              Stream.runHead,
              Effect.ignore,
            ),
          ),
        ),
        restart: Layer.build(Layer.fresh(layer)).pipe(
          Effect.flatMap((context) =>
            Ref.set(running, Context.get(context, ScheduledTaskService.ScheduledTaskService)),
          ),
          Scope.provide(scope),
          Effect.orDie,
        ),
        announce: Effect.flatMap(Ref.get(running), (current) => current.announce),
        sent: Ref.get(sent),
        launched: Ref.get(launched),
        nextLaunch: (change) => Ref.set(launchChange, change),
        save: (id, schedule, delivery) =>
          service
            .upsert({
              id: ScheduledTaskId.make(id),
              title: id,
              prompt: `Do ${id}`,
              enabled: true,
              schedule,
              projectId: ana.projectId,
              workspaceStrategy: { type: "root" },
              modelSelection,
              runtimeMode: "full-access",
              interactionMode: "default",
              assistantId: ana.id,
              delivery,
            })
            .pipe(
              Effect.map(({ task }) => ({ id: task.id, dueAt: Date.parse(task.nextRunAt ?? "") })),
            ),
      });
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(SqlitePersistence.layerMemory));

const nextOf = (
  service: ScheduledTaskService.ScheduledTaskService["Service"],
  id: ScheduledTaskId,
) =>
  Effect.map(service.list(), ({ tasks }) => {
    const task = tasks.find((item) => item.id === id);
    return task === undefined
      ? "gone"
      : task.nextRunAt === null
        ? null
        : Date.parse(task.nextRunAt);
  });

it.effect("three days off ask once; yes on two devices runs it once, and no does not run it", () =>
  withAssistant(({ service, poll, sent, save }) =>
    Effect.gen(function* () {
      const yes = yield* save("mail", DAILY, "message");
      const no = yield* save("news", DAILY, "message");
      yield* TestClock.setTime(yes.dueAt + 2 * DAY + 3_600_000);
      yield* poll;
      yield* poll;
      const missed = yield* service.missedRuns();
      assert.deepStrictEqual(
        missed.map((item) => [item.taskId, item.missedCount, Date.parse(item.firstDueAt)]),
        [
          [yes.id, 3, yes.dueAt],
          [no.id, 3, no.dueAt],
        ],
      );
      assert.strictEqual(yield* nextOf(service, yes.id), yes.dueAt + 3 * DAY);

      // The computer sleeps through one more: the same question, one more time missed.
      yield* TestClock.setTime(yes.dueAt + 3 * DAY + 3_600_000);
      yield* poll;
      const later = yield* service.missedRuns();
      assert.deepStrictEqual(
        later.map((item) => [item.missedCount, item.firstDueAt]),
        missed.map((item) => [4, item.firstDueAt]),
      );
      assert.deepStrictEqual(yield* sent, []);

      const answer = (id: ScheduledTaskId, decision: "run" | "dismiss") =>
        service.decideMissedRun({
          taskId: id,
          firstDueAt: missed[0]!.firstDueAt,
          decision,
          by: "user",
        });
      const answers = yield* Effect.all([answer(yes.id, "run"), answer(yes.id, "run")], {
        concurrency: 2,
      });
      assert.deepStrictEqual(answers.map((item) => item.status).toSorted(), [
        "already-decided",
        "started",
      ]);
      assert.deepStrictEqual(yield* answer(no.id, "dismiss"), { status: "dismissed" });
      assert.deepStrictEqual(yield* sent, [{ to: ana.mainThreadId, text: "Do mail" }]);
      assert.deepStrictEqual(yield* service.missedRuns(), []);
      for (const id of [yes.id, no.id]) {
        assert.strictEqual(yield* nextOf(service, id), yes.dueAt + 4 * DAY);
      }

      // Answered and missed again is a new question.
      yield* TestClock.setTime(yes.dueAt + 4 * DAY + 3_600_000);
      yield* poll;
      assert.deepStrictEqual(
        (yield* service.missedRuns()).map((item) => [
          item.missedCount,
          Date.parse(item.firstDueAt),
        ]),
        [
          [1, yes.dueAt + 4 * DAY],
          [1, yes.dueAt + 4 * DAY],
        ],
      );
    }),
  ),
);

it.effect("a missed alarm asks before it rings, and a no takes it off the list", () =>
  withAssistant(({ service, sql, poll, sent, save }) =>
    Effect.gen(function* () {
      const at = START + 3_600_000;
      // Set on a phone in another time zone: the same instant, written another way.
      const once = {
        type: "once",
        runAt: DateTime.formatIsoOffset(DateTime.makeZonedUnsafe(at, { timeZone: "Asia/Tokyo" })),
      } as const;
      const late = yield* save("almost on time", once, "message");
      yield* TestClock.setTime(at + 5 * 60_000);
      yield* poll;
      assert.deepStrictEqual(yield* sent, [{ to: ana.mainThreadId, text: "Do almost on time" }]);

      const runAt = at + 3_600_000;
      const later = {
        type: "once",
        runAt: DateTime.formatIso(DateTime.makeUnsafe(runAt)),
      } as const;
      const yes = yield* save("dentist", later, "message");
      const no = yield* save("gym", later, "message");
      yield* TestClock.setTime(runAt + DAY);
      yield* poll;
      yield* poll;
      const missed = yield* service.missedRuns();
      assert.deepStrictEqual(
        missed.map((item) => [item.taskId, item.missedCount]),
        [
          [yes.id, 1],
          [no.id, 1],
        ],
      );
      assert.strictEqual((yield* sent).length, 1);
      assert.strictEqual(yield* nextOf(service, yes.id), null);
      const firstDueAt = missed[0]!.firstDueAt;
      yield* service.decideMissedRun({
        taskId: no.id,
        firstDueAt,
        decision: "dismiss",
        by: "user",
      });
      assert.strictEqual(yield* nextOf(service, no.id), "gone");
      yield* service.decideMissedRun({ taskId: yes.id, firstDueAt, decision: "run", by: "user" });
      assert.deepStrictEqual((yield* sent).at(-1), { to: ana.mainThreadId, text: "Do dentist" });
      assert.notStrictEqual(late.id, yes.id);
      // An answered question leaves nothing behind.
      assert.deepStrictEqual(yield* sql`SELECT task_id FROM scheduled_task_missed_runs`, []);
    }),
  ),
);

it.effect("a short interval catches up on its own, without a question", () =>
  withAssistant(({ service, poll, sent, save }) =>
    Effect.gen(function* () {
      const { dueAt } = yield* save("watch", { type: "interval", everyMs: 600_000 }, "message");
      yield* TestClock.setTime(dueAt + 3 * 3_600_000);
      yield* poll;
      assert.deepStrictEqual(yield* service.missedRuns(), []);
      assert.strictEqual((yield* sent).length, 1);
    }),
  ),
);

it.effect("a routine runs once at its hour, whatever the clock does next", () =>
  withAssistant(({ service, poll, sent, save }) =>
    Effect.gen(function* () {
      const { id, dueAt } = yield* save("mail", DAILY, "message");
      yield* poll;
      assert.strictEqual((yield* sent).length, 0);
      yield* TestClock.setTime(dueAt);
      yield* Effect.all([poll, poll], { concurrency: 2 });
      // The clock goes back an hour and passes ten o'clock again.
      yield* TestClock.setTime(dueAt - 3_600_000);
      yield* poll;
      yield* TestClock.setTime(dueAt + 1000);
      yield* poll;
      assert.strictEqual((yield* sent).length, 1);
      assert.strictEqual(yield* nextOf(service, id), dueAt + DAY);
      assert.deepStrictEqual(yield* service.missedRuns(), []);
    }),
  ),
);

it.effect("starting again at the exact hour does not run it twice", () =>
  withAssistant(({ service, poll, restart, sent, save }) =>
    Effect.gen(function* () {
      const { id, dueAt } = yield* save("mail", DAILY, "message");
      yield* TestClock.setTime(dueAt);
      yield* poll;
      yield* restart;
      yield* poll;
      assert.strictEqual((yield* sent).length, 1);
      assert.strictEqual(yield* nextOf(service, id), dueAt + DAY);
    }),
  ),
);

it.effect("a bot works apart, marked as the assistant's, and only it asks for a chat", () =>
  withAssistant(({ service, sql, sent, launched, save }) =>
    Effect.gen(function* () {
      const { id } = yield* save("prices", DAILY, "bot");
      yield* service.runNow({ id });
      assert.deepStrictEqual(yield* sent, []);
      const [launch] = yield* launched;
      assert.deepInclude(launch, {
        projectId: ana.projectId,
        runtimeMode: "approval-required",
      });
      assert.deepInclude(launch?.bot, {
        assistantId: ana.id,
        launcher: { environmentId: null, threadId: ana.mainThreadId },
        promotedAt: null,
      });
      // With no permanent chat to answer to, it would open with nobody's limits.
      yield* sql`UPDATE assistants SET state = 'creating', main_thread_id = NULL`;
      yield* Effect.flip(service.runNow({ id }));
      assert.lengthOf(yield* launched, 1);
    }),
  ),
);

it.effect("a routine on a provider assistants cannot use stays off until it gets another", () =>
  withAssistant(({ service, sql, save }) =>
    Effect.gen(function* () {
      const { id } = yield* save("prices", DAILY, "bot");
      const [task] = (yield* service.list()).tasks;
      yield* Effect.acquireRelease(
        Effect.sync(() => definirInstanciaServe(() => Effect.succeed(false))),
        () => Effect.sync(() => definirInstanciaServe(undefined)),
      );
      const saveAgain = (enabled: boolean) =>
        service.upsert({
          id,
          title: "prices",
          prompt: "Do prices",
          enabled,
          schedule: DAILY,
          projectId: ana.projectId,
          workspaceStrategy: { type: "root" },
          modelSelection: task!.modelSelection,
          runtimeMode: "approval-required",
          interactionMode: "default",
        });
      assert.equal((yield* Effect.flip(saveAgain(true))).message, FORNECEDOR_FORA_DOS_ASSISTENTES);
      assert.isFalse((yield* saveAgain(false)).task.enabled);
      assert.equal(
        (yield* Effect.flip(service.setEnabled({ id, enabled: true }))).message,
        FORNECEDOR_FORA_DOS_ASSISTENTES,
      );
      // One that goes on in a chat runs on that chat's model, whatever it was saved with.
      yield* sql`UPDATE scheduled_tasks SET thread_id = ${ana.mainThreadId} WHERE task_id = ${id}`;
      assert.isTrue((yield* service.setEnabled({ id, enabled: true })).task.enabled);
    }).pipe(Effect.scoped),
  ),
);

it.effect("a message follows the permanent chat when it is replaced", () =>
  withAssistant(({ service, sql, sent, save }) =>
    Effect.gen(function* () {
      const { id } = yield* save("mail", DAILY, "message");
      const next = ThreadId.make("thread:ana-2");
      yield* seedThread(next, ana.projectId);
      yield* sql`UPDATE assistants SET main_thread_id = ${next}`;
      yield* service.runNow({ id });
      assert.deepStrictEqual(yield* sent, [{ to: next, text: "Do mail" }]);
    }),
  ),
);

it.effect("a deleted assistant's routines stop by themselves", () =>
  withAssistant(({ service, sql, poll, sent, launched, save }) =>
    Effect.gen(function* () {
      const { id, dueAt } = yield* save("mail", DAILY, "message");
      yield* save("prices", DAILY, "bot");
      yield* sql`UPDATE assistants SET state = 'deleting'`;
      yield* TestClock.setTime(dueAt);
      yield* poll;
      assert.deepStrictEqual([yield* sent, yield* launched], [[], []]);
      assert.deepStrictEqual(
        (yield* service.list()).tasks.map((task) => task.enabled),
        [false, false],
      );
      const refused = yield* Effect.flip(service.setEnabled({ id, enabled: true }));
      assert.include(refused.message, "no longer exists");
    }),
  ),
);

it.effect("what was skipped while everything was stopped is not asked about later", () =>
  withAssistant(({ service, sql, poll, sent, save }) =>
    Effect.gen(function* () {
      const { id, dueAt } = yield* save("mail", DAILY, "message");
      yield* sql`INSERT INTO assistants_control (singleton, suspended_at, updated_at)
        VALUES (1, '2026-07-01T09:00:00.000Z', '2026-07-01T09:00:00.000Z')
        ON CONFLICT (singleton) DO UPDATE SET suspended_at = excluded.suspended_at`;
      yield* TestClock.setTime(dueAt);
      yield* poll;
      yield* TestClock.setTime(dueAt + DAY + 3_600_000);
      yield* poll;
      yield* sql`UPDATE assistants_control SET suspended_at = NULL`;
      yield* poll;
      assert.deepStrictEqual([yield* sent, yield* service.missedRuns()], [[], []]);
      const { tasks } = yield* service.list();
      assert.strictEqual(tasks[0]?.lastRunError, ScheduledTaskService.EVERYTHING_STOPPED);
      yield* TestClock.setTime(dueAt + 2 * DAY);
      yield* poll;
      assert.strictEqual((yield* sent).length, 1);
      assert.strictEqual(yield* nextOf(service, id), dueAt + 3 * DAY);
    }),
  ),
);

it.effect("a new task needs an assistant, and an edit that names none keeps its own", () =>
  withAssistant(({ service, sql, poll, sent, save }) =>
    Effect.gen(function* () {
      const old = ThreadId.make("thread:old");
      const project = ProjectId.make("project:old");
      yield* seedThread(old, project);
      const base = {
        title: "Old",
        prompt: "Do old",
        enabled: true,
        schedule: DAILY,
        projectId: project,
        threadId: old,
        workspaceStrategy: { type: "root" },
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
      } as const;
      const refused = yield* Effect.flip(service.upsert(base));
      assert.include(refused.message, "belong to an assistant");

      const { id } = yield* save("mail", DAILY, "message");
      const edited = yield* service.upsert({
        ...base,
        id,
        projectId: ana.projectId,
        threadId: null,
      });
      assert.deepInclude(edited.task, {
        assistantId: ana.id,
        delivery: "message",
        threadId: ana.mainThreadId,
      });

      // One from before assistants: still edited and still run, and never asked about.
      const oldId = ScheduledTaskId.make("old");
      yield* sql`UPDATE scheduled_tasks SET task_id = ${oldId}, assistant_id = NULL,
        assistant_delivery = NULL, project_id = ${project}, thread_id = ${old}
        WHERE task_id = ${id}`;
      const { task } = yield* service.upsert({ ...base, id: oldId });
      assert.strictEqual(task.assistantId, undefined);
      yield* TestClock.setTime(Date.parse(task.nextRunAt ?? ""));
      yield* poll;
      assert.deepStrictEqual(yield* sent, [{ to: old, text: "Do old" }]);
      yield* TestClock.setTime(Date.parse(task.nextRunAt ?? "") + 3 * DAY);
      yield* poll;
      assert.deepStrictEqual(yield* service.missedRuns(), []);
    }),
  ),
);

const stopEverything = (sql: SqlClient.SqlClient, at: string | null) =>
  sql`INSERT INTO assistants_control (singleton, suspended_at, updated_at)
    VALUES (1, ${at}, '2026-07-01T09:00:00.000Z')
    ON CONFLICT (singleton) DO UPDATE SET suspended_at = excluded.suspended_at`;

const folder = (sql: SqlClient.SqlClient, projectId: ProjectId, root: string) =>
  sql`INSERT INTO projection_projects ${sql.insert({
    project_id: projectId,
    title: "Folder",
    workspace_root: root,
    scripts_json: "[]",
    created_at: "2026-07-01T09:00:00.000Z",
    updated_at: "2026-07-01T09:00:00.000Z",
  })}`;

const saved = (
  service: ScheduledTaskService.ScheduledTaskService["Service"],
  id: ScheduledTaskId,
) => Effect.map(service.list(), ({ tasks }) => tasks.find((task) => task.id === id)!);

it.effect("a routine that becomes a bot goes back to asking, however it was saved", () =>
  withAssistant(({ service, sql, save }) =>
    Effect.gen(function* () {
      const { id } = yield* save("mail", DAILY, "message");
      yield* sql`UPDATE scheduled_tasks SET runtime_mode = 'full-access'`;
      const task = yield* saved(service, id);
      yield* service.upsert({ ...task, requireExisting: true, delivery: "bot" });
      assert.strictEqual((yield* saved(service, id)).runtimeMode, "approval-required");
      const allow = Effect.gen(function* () {
        yield* service.upsert({
          ...(yield* saved(service, id)),
          requireExisting: true,
          runtimeMode: "full-access",
        });
        return (yield* saved(service, id)).runtimeMode;
      });
      // In the assistant's folder it is the assistant's to have; in a project, the person's choice.
      assert.strictEqual(yield* allow, "approval-required");
      yield* sql`UPDATE scheduled_tasks SET project_id = 'project:work'`;
      assert.strictEqual(yield* allow, "full-access");

      yield* sql`UPDATE scheduled_tasks SET assistant_id = NULL, assistant_delivery = NULL`;
      const old = yield* saved(service, id);
      yield* service.upsert({
        ...old,
        requireExisting: true,
        assistantId: ana.id,
        delivery: "bot",
      });
      assert.strictEqual((yield* saved(service, id)).runtimeMode, "approval-required");
    }),
  ),
);

const modeOf = (sql: SqlClient.SqlClient, threadId: ThreadId) =>
  Effect.map(
    sql<{ readonly mode: string }>`SELECT runtime_mode AS mode
      FROM orchestration_v2_projection_threads WHERE thread_id = ${threadId}`,
    (rows) => rows[0]?.mode,
  );

const botChat = ThreadId.make("thread:bot");
const seedBot = (projectId: ProjectId, runtimeMode: RuntimeMode = "full-access") =>
  seedThread(botChat, projectId, {
    runtimeMode,
    bot: {
      launcher: { environmentId: null, threadId: ana.mainThreadId },
      assistantId: ana.id,
      assistantEnvironmentId: null,
      launchedAt: "2026-07-01T09:00:00.000Z",
      promotedAt: null,
      promotedBy: null,
    },
  });

it.effect("a bot's chat takes the mode its routine shows, less or more, before each run", () =>
  withAssistant(({ service, sql, sent, launched, save }) =>
    Effect.gen(function* () {
      const project = ProjectId.make("project:work");
      yield* seedBot(project);
      const { id } = yield* save("mail", DAILY, "bot");
      yield* sql`UPDATE scheduled_tasks SET project_id = ${project}, thread_id = ${botChat}`;
      const choose = (runtimeMode: "approval-required" | "full-access") =>
        Effect.gen(function* () {
          yield* service.upsert({
            ...(yield* saved(service, id)),
            requireExisting: true,
            runtimeMode,
          });
          yield* service.runNow({ id });
          return yield* modeOf(sql, botChat);
        });
      assert.strictEqual(yield* choose("approval-required"), "approval-required");
      assert.strictEqual((yield* sent).at(-1)?.to, botChat);
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed'`;
      assert.strictEqual(yield* choose("full-access"), "full-access");
      assert.deepStrictEqual(yield* launched, []);
    }),
  ),
);

it.effect("a routine stuck behind a chat with more access runs again on its own", () =>
  withAssistant(({ service, sql, sent, save }) =>
    Effect.gen(function* () {
      yield* seedBot(ana.projectId);
      const { id } = yield* save("mail", DAILY, "bot");
      yield* sql`UPDATE scheduled_tasks SET thread_id = ${botChat}, runtime_mode = 'full-access'`;
      definirPortaDasRotinas(() => Effect.succeed({ _tag: "Seguir", soLe: true }));
      yield* service
        .runNow({ id })
        .pipe(Effect.ensuring(Effect.sync(() => definirPortaDasRotinas(undefined))));
      assert.strictEqual((yield* saved(service, id)).runtimeMode, "approval-required");
      assert.strictEqual(yield* modeOf(sql, botChat), "approval-required");
      assert.deepStrictEqual(yield* sent, [{ to: botChat, text: "Do mail" }]);
    }),
  ),
);

it.effect("a routine never changes what the person's own chat may do", () =>
  withAssistant(({ service, sql, sent, launched, save }) =>
    Effect.gen(function* () {
      const chat = ThreadId.make("thread:mine");
      yield* seedThread(chat, ana.projectId, { runtimeMode: "full-access" });
      const { id } = yield* save("mail", DAILY, "bot");
      yield* sql`UPDATE scheduled_tasks SET thread_id = ${chat}`;
      yield* service.runNow({ id });
      assert.strictEqual(yield* modeOf(sql, chat), "full-access");
      assert.deepStrictEqual(yield* sent, []);
      assert.strictEqual((yield* launched)[0]?.runtimeMode, "approval-required");
    }),
  ),
);

it.effect("«Run now» says why nothing ran, and an alarm tried early still rings", () =>
  withAssistant(({ service, save }) =>
    Effect.gen(function* () {
      const runAt = DateTime.formatIso(DateTime.makeUnsafe(START + 3_600_000));
      const { id } = yield* save("dentist", { type: "once", runAt }, "bot");
      definirPortaDasRotinas(() => Effect.succeed({ _tag: "Saltar", motivo: "JOCA ocupado" }));
      const { notRun } = yield* service
        .runNow({ id })
        .pipe(Effect.ensuring(Effect.sync(() => definirPortaDasRotinas(undefined))));
      assert.include(notRun, "busy");
      assert.strictEqual((yield* saved(service, id)).nextRunAt, runAt);
    }),
  ),
);

it.effect("a routine works in its new owner's folder, never in a deleted one's", () =>
  withAssistant(({ service, sql, save }) =>
    Effect.gen(function* () {
      const rui = { id: AssistantId.make("rui"), projectId: ProjectId.make("project:rui") };
      yield* sql`INSERT INTO assistants ${sql.insert({
        assistant_id: rui.id,
        name: "Rui",
        state: "ready",
        origin: "created",
        workspace_root: "C:\\Users\\dev\\assistentes\\rui",
        project_id: rui.projectId,
        main_thread_id: ThreadId.make("thread:rui"),
        created_at: "2026-07-02T09:00:00.000Z",
        updated_at: "2026-07-02T09:00:00.000Z",
      })}`;
      const { id } = yield* save("prices", DAILY, "bot");
      yield* sql`UPDATE scheduled_tasks SET thread_id = 'thread:bot', thread_mode = 'continue'`;
      yield* service.upsert({
        ...(yield* saved(service, id)),
        requireExisting: true,
        assistantId: rui.id,
      });
      assert.deepInclude(yield* saved(service, id), {
        projectId: rui.projectId,
        threadId: null,
        threadMode: "fresh_session",
      });

      const gone = ProjectId.make("project:gone");
      yield* folder(sql, gone, "C:\\Users\\dev\\assistentes\\.apagados\\bia");
      yield* sql`UPDATE scheduled_tasks SET project_id = ${gone}, assistant_id = NULL`;
      yield* service.upsert({
        ...(yield* saved(service, id)),
        requireExisting: true,
        assistantId: ana.id,
      });
      assert.strictEqual((yield* saved(service, id)).projectId, ana.projectId);

      // A folder of the person's own is where they want it to work.
      const shop = ProjectId.make("project:shop");
      yield* folder(sql, shop, "C:\\Users\\dev\\loja");
      yield* service.upsert({
        ...(yield* saved(service, id)),
        requireExisting: true,
        projectId: shop,
      });
      assert.strictEqual((yield* saved(service, id)).projectId, shop);
    }),
  ),
);

it.effect("an old task given to an assistant leaves the person's chat", () =>
  withAssistant(({ service, sql, save }) =>
    Effect.gen(function* () {
      const chat = ThreadId.make("thread:work");
      const project = ProjectId.make("project:work");
      yield* seedThread(chat, project);
      const { id } = yield* save("pr", DAILY, "bot");
      yield* sql`UPDATE scheduled_tasks SET assistant_id = NULL, assistant_delivery = NULL,
        thread_id = ${chat}, project_id = ${project}, thread_mode = 'continue'`;
      const old = yield* saved(service, id);
      // The chat list puts away only what a routine opened.
      const firstMessage = (id: string, thread: ThreadId, payload: string) =>
        sql`INSERT INTO orchestration_v2_projection_messages (
          message_id, thread_id, role, streaming, created_at, updated_at, payload_json
        ) VALUES (${id}, ${thread}, 'user', 0, '2026-07-01', '2026-07-01', ${payload})`;
      yield* firstMessage("m-person", chat, "{}");
      assert.strictEqual((yield* saved(service, id)).openedThread, undefined);
      const work = ThreadId.make("thread:opened");
      yield* firstMessage("m-routine", work, '{"scheduledTaskId":"pr"}');
      yield* sql`UPDATE scheduled_tasks SET thread_id = ${work}`;
      assert.strictEqual((yield* saved(service, id)).openedThread, true);
      yield* sql`UPDATE scheduled_tasks SET thread_id = ${chat}`;
      yield* service.upsert({
        ...old,
        requireExisting: true,
        assistantId: ana.id,
        delivery: "bot",
      });
      assert.deepInclude(yield* saved(service, id), { projectId: project, threadId: null });
    }),
  ),
);

it.effect("everything stopped also stops a task of nobody's, and an alarm asks afterwards", () =>
  withAssistant(({ service, sql, poll, sent, launched, save }) =>
    Effect.gen(function* () {
      const at = START + 3_600_000;
      const runAt = DateTime.formatIso(DateTime.makeUnsafe(at));
      const alarm = yield* save("dentist", { type: "once", runAt }, "message");
      const old = yield* save("old", { type: "interval", everyMs: 3_600_000 }, "bot");
      yield* sql`UPDATE scheduled_tasks SET assistant_id = NULL, assistant_delivery = NULL
        WHERE task_id = ${old.id}`;
      yield* stopEverything(sql, "2026-07-01T09:00:00.000Z");
      yield* TestClock.setTime(at + 1000);
      yield* poll;
      assert.deepStrictEqual([yield* sent, yield* launched], [[], []]);
      assert.deepStrictEqual(yield* service.missedRuns(), []);
      yield* stopEverything(sql, null);
      yield* poll;
      const [question] = yield* service.missedRuns();
      assert.strictEqual(
        (yield* saved(service, alarm.id)).lastRunError,
        ScheduledTaskService.EVERYTHING_STOPPED,
      );
      assert.deepInclude(question, { taskId: alarm.id, missedCount: 1 });
      yield* service.decideMissedRun({ ...question!, decision: "run", by: "user" });
      assert.deepStrictEqual(yield* sent, [{ to: ana.mainThreadId, text: "Do dentist" }]);
    }),
  ),
);

it.effect("a yes the app closed on is asked again, and one already obsolete is not", () =>
  withAssistant(({ service, sql, poll, sent, save, restart }) =>
    Effect.gen(function* () {
      const { id, dueAt } = yield* save("mail", DAILY, "message");
      const off = yield* save("off", DAILY, "message");
      const deleted = yield* save("deleted", DAILY, "message");
      yield* TestClock.setTime(dueAt + DAY + 3_600_000);
      yield* poll;
      const asked = Effect.map(service.missedRuns(), (all) => all.map((item) => item.taskId));
      assert.sameMembers([...(yield* asked)], [id, off.id, deleted.id]);
      yield* service.setEnabled({ id: off.id, enabled: false });
      yield* service.delete({ id: deleted.id });
      assert.deepStrictEqual(yield* asked, [id]);

      const now = DateTime.formatIso(yield* DateTime.now);
      yield* sql`UPDATE scheduled_task_missed_runs SET decision = 'run', decided_at = ${now}`;
      yield* restart;
      assert.deepStrictEqual(yield* asked, [id]);
      yield* service.runNow({ id });
      assert.strictEqual((yield* sent).length, 1);
      assert.deepStrictEqual(yield* asked, []);
    }),
  ),
);

it.effect("an alarm whose check failed stays on the list and says so", () =>
  withAssistant(({ service, poll, sent, save }) =>
    Effect.gen(function* () {
      const at = START + 3_600_000;
      const runAt = DateTime.formatIso(DateTime.makeUnsafe(at));
      const { id } = yield* save("page", { type: "once", runAt }, "bot");
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          definirPortaDasRotinas(() =>
            Effect.succeed({ _tag: "Saltar", motivo: "falhou", falhou: "A página não abriu." }),
          ),
        ),
        () => Effect.sync(() => definirPortaDasRotinas(undefined)),
      );
      yield* TestClock.setTime(at);
      yield* poll;
      assert.deepStrictEqual(yield* sent, []);
      assert.include((yield* saved(service, id))?.lastRunError, "A página não abriu.");
    }).pipe(Effect.scoped),
  ),
);

const project = ProjectId.make("project:work");

/** The bot is in the middle of a run, on a provider that cannot change its mode until it ends. */
const busyBot = (
  sql: SqlClient.SqlClient,
  service: ScheduledTaskService.ScheduledTaskService["Service"],
  id: ScheduledTaskId,
  runtimeMode: RuntimeMode = "full-access",
) =>
  Effect.gen(function* () {
    yield* folder(sql, project, "C:\\Users\\dev\\loja");
    yield* seedBot(project, runtimeMode);
    yield* sql`UPDATE scheduled_tasks SET project_id = ${project}, thread_id = ${botChat},
      runtime_mode = ${runtimeMode}`;
    yield* service.runNow({ id });
    const now = yield* DateTime.now;
    yield* (yield* EventSink.EventSinkV2).write({
      events: [
        {
          id: EventId.make("seed:session"),
          type: "provider-session.attached",
          threadId: botChat,
          occurredAt: now,
          payload: makeProviderSession(ProviderSessionId.make("session:bot"), now, {
            providerInstanceId: TEST_PROVIDER_INSTANCE_ID,
            status: "running",
            capabilities: ClaudeProviderCapabilities,
          }),
        },
      ],
    });
  });

const runsOf = (sql: SqlClient.SqlClient, id: ScheduledTaskId) =>
  sql<{ readonly chat: string; readonly mode: string; readonly status: string }>`
    SELECT t.runtime_mode AS mode, r.status, t.thread_id AS chat
    FROM orchestration_v2_projection_messages m
    JOIN orchestration_v2_projection_runs r ON r.run_id = m.run_id
    JOIN orchestration_v2_projection_threads t ON t.thread_id = m.thread_id
    WHERE json_extract(m.payload_json, '$.scheduledTaskId') = ${id}
    ORDER BY t.created_at, r.ordinal`;

const waitingModes = (sql: SqlClient.SqlClient, id: ScheduledTaskId) =>
  Effect.map(runsOf(sql, id), (runs) =>
    runs.filter((run) => run.chat !== botChat && run.status !== "cancelled").map((run) => run.mode),
  );

it.effect("access taken away also reaches the runs still waiting for the bot, once each", () =>
  withAssistant(
    ({ service, sql, launched, save }) =>
      Effect.gen(function* () {
        const { id } = yield* save("mail", DAILY, "bot");
        yield* busyBot(sql, service, id);
        yield* TestClock.adjust("1 minute");
        yield* service.runNow({ id });
        yield* TestClock.adjust("1 minute");
        yield* service.runNow({ id });
        yield* (yield* ThreadManagementService.ThreadManagementService).sendToThread({
          projectId: project,
          commandId: CommandId.make("mine"),
          threadId: botChat,
          messageId: MessageId.make("mine"),
          text: "Mine",
          attachments: [],
          mode: "queue",
          createdBy: "user",
          creationSource: "web",
        });
        const lowered = yield* service.upsert({
          ...(yield* saved(service, id)),
          requireExisting: true,
          runtimeMode: "approval-required",
        });
        assert.deepStrictEqual(yield* waitingModes(sql, id), [
          "approval-required",
          "approval-required",
        ]);
        assert.strictEqual(lowered.runKeepsMode, true);
        assert.strictEqual((yield* launched).length, 1);
        assert.strictEqual(lowered.task.threadId, (yield* saved(service, id)).threadId);
        const inOld = yield* runsOf(sql, id);
        assert.deepStrictEqual(
          inOld.filter((run) => run.chat === botChat).map((run) => run.status),
          ["starting", "cancelled", "cancelled"],
        );
        // What the person wrote there stays where it is.
        const [mine] = yield* sql<{ readonly status: string }>`
          SELECT r.status FROM orchestration_v2_projection_messages m
          JOIN orchestration_v2_projection_runs r ON r.run_id = m.run_id
          WHERE m.message_id = 'mine'`;
        assert.strictEqual(mine?.status, "queued");
      }),
    true,
  ),
);

it.effect("a run the person's Stop holds is not sent off when access goes down", () =>
  withAssistant(
    ({ service, sql, launched, save }) =>
      Effect.gen(function* () {
        const { id } = yield* save("mail", DAILY, "bot");
        yield* busyBot(sql, service, id);
        yield* TestClock.adjust("1 minute");
        yield* service.runNow({ id });
        yield* sql`UPDATE orchestration_v2_projection_runs
          SET payload_json = json_set(payload_json, '$.queueHeld', json('true'))
          WHERE status = 'queued'`;
        yield* service.upsert({
          ...(yield* saved(service, id)),
          requireExisting: true,
          runtimeMode: "approval-required",
        });
        assert.strictEqual((yield* launched).length, 0);
        assert.deepStrictEqual(
          (yield* runsOf(sql, id)).map((run) => run.status),
          ["starting", "queued"],
        );
      }),
    true,
  ),
);

it.effect.each(["before the send", "after the send", "with a send that failed"] as const)(
  "a move the app closed on %s ends with one run",
  (when) =>
    withAssistant(
      ({ service, sql, launched, save, restart, nextLaunch }) =>
        Effect.gen(function* () {
          const { id } = yield* save("mail", DAILY, "bot");
          yield* busyBot(sql, service, id);
          yield* TestClock.adjust("1 minute");
          yield* service.runNow({ id });
          const reached = yield* Deferred.make<void>();
          // The app goes while the launch hangs: nothing after it runs.
          const hang = Deferred.succeed(reached, undefined).pipe(
            Effect.andThen(Effect.interruptible(Effect.never)),
          );
          yield* nextLaunch((launch) =>
            when === "before the send"
              ? hang
              : when === "after the send"
                ? launch.pipe(Effect.andThen(hang))
                : Effect.die("no launch"),
          );
          const change = yield* service
            .upsert({
              ...(yield* saved(service, id)),
              requireExisting: true,
              runtimeMode: "approval-required",
            })
            .pipe(Effect.forkScoped);
          yield* when === "with a send that failed" ? Fiber.await(change) : Deferred.await(reached);
          const before = (yield* launched).length;
          const resent = yield* Deferred.make<void>();
          yield* nextLaunch((launch) =>
            launch.pipe(Effect.ensuring(Deferred.succeed(resent, undefined))),
          );
          yield* restart;
          if (when === "before the send") yield* Deferred.await(resent);
          yield* restart;
          const sentAgain = when === "before the send" ? 1 : 0;
          assert.strictEqual((yield* launched).length, before + sentAgain);
          assert.strictEqual(
            (yield* waitingModes(sql, id)).length,
            when === "with a send that failed" ? 0 : 1,
          );
          if (when === "before the send") {
            assert.strictEqual((yield* saved(service, id)).lastRunError, null);
          }
        }).pipe(Effect.scoped),
      true,
    ),
);

it.effect("a run left to send while everything is stopped goes once, when it is back on", () =>
  withAssistant(
    ({ service, sql, launched, save, restart, nextLaunch, announce }) =>
      Effect.gen(function* () {
        const { id } = yield* save("mail", DAILY, "bot");
        yield* busyBot(sql, service, id);
        yield* TestClock.adjust("1 minute");
        yield* service.runNow({ id });
        const reached = yield* Deferred.make<void>();
        yield* nextLaunch(() =>
          Deferred.succeed(reached, undefined).pipe(
            Effect.andThen(Effect.interruptible(Effect.never)),
          ),
        );
        yield* service
          .upsert({
            ...(yield* saved(service, id)),
            requireExisting: true,
            runtimeMode: "approval-required",
          })
          .pipe(Effect.forkScoped);
        yield* Deferred.await(reached);
        const before = (yield* launched).length;
        yield* stopEverything(sql, "2026-07-01T09:00:00.000Z");
        yield* restart;
        yield* announce;
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* launched).length, before);

        const resent = yield* Deferred.make<void>();
        yield* nextLaunch((launch) =>
          launch.pipe(Effect.ensuring(Deferred.succeed(resent, undefined))),
        );
        yield* stopEverything(sql, null);
        yield* Effect.all([announce, announce], { concurrency: 2 });
        yield* Deferred.await(resent);
        yield* announce;
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* launched).length, before + 1);
        assert.deepStrictEqual(yield* waitingModes(sql, id), ["approval-required"]);
        assert.strictEqual((yield* saved(service, id)).lastRunError, null);
      }).pipe(Effect.scoped),
    true,
  ),
);

it.effect("access the gate takes away reaches the runs still waiting, even when it skips", () =>
  withAssistant(
    ({ service, sql, save }) =>
      Effect.gen(function* () {
        const { id } = yield* save("mail", DAILY, "bot");
        yield* busyBot(sql, service, id);
        yield* TestClock.adjust("1 minute");
        yield* service.runNow({ id });
        definirPortaDasRotinas(() =>
          Effect.succeed({ _tag: "Saltar", motivo: "nada novo", soLe: true }),
        );
        yield* TestClock.adjust("1 minute");
        yield* service.runNow({ id });
        assert.deepStrictEqual(yield* waitingModes(sql, id), ["approval-required"]);

        yield* sql`UPDATE scheduled_tasks SET runtime_mode = 'full-access'`;
        definirPortaDasRotinas(() => Effect.succeed({ _tag: "Seguir", soLe: true }));
        yield* TestClock.adjust("1 minute");
        yield* service.runNow({ id });
        assert.deepStrictEqual(yield* waitingModes(sql, id), [
          "approval-required",
          "approval-required",
        ]);
      }).pipe(Effect.ensuring(Effect.sync(() => definirPortaDasRotinas(undefined)))),
    true,
  ),
);

it.effect("access taken away mid-turn: what waits in the bot's chat runs on the new one", () =>
  Effect.gen(function* () {
    const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const opened = yield* Ref.make<ReadonlyArray<RuntimeMode>>([]);
    const release = yield* Deferred.make<void>();
    const replied = yield* Deferred.make<void>();
    const codex = makeCapturingCodexAdapter(turns, {
      response: "ok",
      modelSelection,
      holdTurn: Deferred.await(release),
    });
    // As Claude: a live session keeps the mode it opened with.
    const capabilities = {
      ...CodexProviderCapabilities,
      sessions: {
        ...CodexProviderCapabilities.sessions,
        supportsMultipleProviderThreadsPerSession: false,
        supportsRuntimeModeSwitchInSession: false,
      },
    };
    const adapter = {
      ...codex,
      getCapabilities: () => Effect.succeed(capabilities),
      openSession: (input: Parameters<typeof codex.openSession>[0]) =>
        Ref.update(opened, (all) => [...all, input.runtimePolicy.runtimeMode]).pipe(
          Effect.andThen(codex.openSession(input)),
          Effect.map((session) => ({
            ...session,
            providerSession: { ...session.providerSession, capabilities },
            startTurn: (turn: Parameters<typeof session.startTurn>[0]) =>
              session
                .startTurn(turn)
                .pipe(
                  Effect.tap(() =>
                    turn.message.text.endsWith("Sub-bot reply")
                      ? Deferred.succeed(replied, undefined)
                      : Effect.void,
                  ),
                ),
          })),
        ),
    };
    yield* withAssistant(
      ({ service, sql, save }) =>
        Effect.gen(function* () {
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          const threads = yield* ThreadManagementService.ThreadManagementService;
          yield* folder(sql, project, "C:\\Users\\dev\\loja");
          yield* seedBot(project);
          const { id } = yield* save("mail", DAILY, "bot");
          yield* sql`UPDATE scheduled_tasks SET project_id = ${project}, thread_id = ${botChat},
            runtime_mode = 'full-access'`;
          yield* service.runNow({ id });
          yield* worker.drain();
          yield* threads
            .streamStoredEventsFrom({
              threadId: botChat,
              afterSequence: 0,
              eventType: "provider-turn.updated",
            })
            .pipe(
              Stream.filter(
                ({ event }) =>
                  event.type === "provider-turn.updated" && event.payload.status === "running",
              ),
              Stream.runHead,
            );
          yield* threads.sendToThread({
            projectId: project,
            commandId: CommandId.make("reply"),
            threadId: botChat,
            messageId: MessageId.make("reply"),
            text: "Sub-bot reply",
            attachments: [],
            mode: "queue",
            createdBy: "agent",
            creationSource: "mcp",
          });

          yield* service.upsert({
            ...(yield* saved(service, id)),
            requireExisting: true,
            runtimeMode: "approval-required",
          });
          assert.strictEqual(yield* modeOf(sql, botChat), "approval-required");
          // The turn under way is not cut, and the next run does not join it.
          const before = yield* threads.getThreadRecords(botChat, ["runs"]);
          assert.deepStrictEqual(
            before.runs.map((run) => run.status),
            ["running", "queued"],
          );
          assert.strictEqual((yield* saved(service, id)).threadId, null);

          yield* Deferred.succeed(release, undefined);
          yield* Effect.raceFirst(Deferred.await(replied), worker.drain().pipe(Effect.forever));
          assert.deepStrictEqual(
            (yield* Ref.get(turns)).map((turn) => turn.text.endsWith("Sub-bot reply")),
            [false, true],
          );
          assert.deepStrictEqual(yield* Ref.get(opened), ["full-access", "approval-required"]);
        }),
      true,
      [adapter],
    );
  }),
);

it.effect("a bot chat left at run time takes the lower access too", () =>
  withAssistant(
    ({ service, sql, launched, save }) =>
      Effect.gen(function* () {
        const { id } = yield* save("mail", DAILY, "bot");
        yield* busyBot(sql, service, id);
        yield* sql`UPDATE scheduled_tasks SET runtime_mode = 'approval-required'`;
        yield* TestClock.adjust("1 minute");
        yield* service.runNow({ id });
        assert.strictEqual(yield* modeOf(sql, botChat), "approval-required");
        assert.strictEqual((yield* launched)[0]?.runtimeMode, "approval-required");
      }),
    true,
  ),
);

it.effect("more access given mid-turn leaves what is waiting where it is", () =>
  withAssistant(
    ({ service, sql, launched, save }) =>
      Effect.gen(function* () {
        const { id } = yield* save("mail", DAILY, "bot");
        yield* busyBot(sql, service, id, "approval-required");
        yield* TestClock.adjust("1 minute");
        yield* service.runNow({ id });
        const waiting = Effect.map(runsOf(sql, id), (runs) =>
          runs.filter((run) => run.chat === botChat).map((run) => run.status),
        );
        yield* service.upsert({
          ...(yield* saved(service, id)),
          requireExisting: true,
          runtimeMode: "full-access",
        });
        assert.deepStrictEqual(yield* waiting, ["starting", "queued"]);
        assert.strictEqual((yield* launched).length, 0);
        // The next run leaves for a chat that may do more, and takes nothing with it.
        yield* TestClock.adjust("1 minute");
        yield* service.runNow({ id });
        assert.deepStrictEqual(yield* waiting, ["starting", "queued"]);
        assert.strictEqual((yield* launched).length, 1);
      }),
    true,
  ),
);

/** A gate whose assistant is busy until the test says otherwise. */
const busyGate = Effect.acquireRelease(
  Effect.sync(() => {
    const state = { busy: true, limited: false };
    definirPortaDasRotinas(() =>
      Effect.succeed(
        state.busy
          ? {
              _tag: "Saltar",
              motivo: "JOCA ocupado",
              espera: Effect.sleep("5 seconds").pipe(
                Effect.repeat({ while: () => state.busy }),
                Effect.asVoid,
              ),
            }
          : state.limited
            ? { _tag: "Saltar", motivo: "limite por hora" }
            : { _tag: "Seguir" },
      ),
    );
    return state;
  }),
  () => Effect.sync(() => definirPortaDasRotinas(undefined)),
);

const EVERY_3_DAYS: ScheduledTaskSchedule = { type: "interval", everyMs: 3 * DAY };

it.effect("a yes given to a busy assistant runs when it finishes, or is asked again", () =>
  withAssistant(({ service, poll, restart, sent, save }) =>
    Effect.gen(function* () {
      const { id, dueAt } = yield* save("mail", EVERY_3_DAYS, "message");
      const gate = yield* busyGate;
      yield* TestClock.setTime(dueAt + DAY);
      yield* poll;
      const [question] = yield* service.missedRuns();
      const answer = yield* service.decideMissedRun({ ...question!, decision: "run", by: "user" });
      assert.strictEqual(answer.status, "waiting");
      assert.include(answer.notRun, "busy");
      yield* TestClock.adjust("1 hour");
      assert.deepStrictEqual(yield* sent, []);
      assert.deepStrictEqual(yield* service.missedRuns(), []);
      gate.busy = false;
      yield* TestClock.adjust("5 seconds");
      yield* poll;
      assert.strictEqual((yield* sent).length, 1);
      yield* TestClock.adjust("1 hour");
      assert.strictEqual((yield* sent).length, 1);

      // «Run now» waits the same way, and the app closing on it brings the question.
      gate.busy = true;
      const asked = yield* service.runNow({ id });
      assert.strictEqual(asked.waiting, true);
      yield* restart;
      assert.deepStrictEqual(
        (yield* service.missedRuns()).map((item) => item.taskId),
        [id],
      );
    }).pipe(Effect.scoped),
  ),
);

it.effect("a yes waiting for a busy assistant goes when its project is removed", () =>
  withAssistant(({ service, sql, poll, sent, save }) =>
    Effect.gen(function* () {
      const { id } = yield* save("mail", EVERY_3_DAYS, "message");
      const gate = yield* busyGate;
      assert.strictEqual((yield* service.runNow({ id })).waiting, true);
      const next = ProjectId.make("project:again");
      yield* folder(sql, ana.projectId, "C:\\Users\\dev\\folder");
      yield* sql`UPDATE projection_projects SET deleted_at = '2026-07-02T09:00:00.000Z'`;
      yield* folder(sql, next, "C:\\Users\\dev\\folder");
      yield* service.adoptFolderTasks(next);
      assert.strictEqual((yield* saved(service, id)).waitingForAssistant, undefined);
      gate.busy = false;
      yield* TestClock.adjust("5 seconds");
      yield* poll;
      assert.deepStrictEqual(yield* sent, []);
    }).pipe(Effect.scoped),
  ),
);

it.effect(
  "a removed project's routine only writes in an assistant's chat if it was the JOCA's",
  () =>
    withAssistant(({ service, sql, save }) =>
      Effect.gen(function* () {
        const old = ProjectId.make("project:person");
        const chat = ThreadId.make("thread:person");
        const { id } = yield* save("mail", EVERY_3_DAYS, "message");
        yield* seedThread(chat, old);
        yield* folder(sql, old, "C:\\Users\\dev\\folder");
        yield* sql`UPDATE projection_projects SET deleted_at = '2026-07-02T09:00:00.000Z'`;
        yield* folder(sql, ana.projectId, "C:\\Users\\dev\\folder");
        const unowned = sql`UPDATE scheduled_tasks SET project_id = ${old}, thread_id = ${chat},
        assistant_id = NULL, assistant_delivery = NULL`;
        const delivery = sql`SELECT assistant_delivery AS delivery FROM scheduled_tasks
        WHERE task_id = ${id}`;

        yield* unowned;
        yield* service.adoptFolderTasks(ana.projectId);
        assert.deepStrictEqual(yield* delivery, [{ delivery: null }]);

        // The JOCA from before assistants is copied before it becomes one.
        yield* unowned;
        yield* sql`UPDATE assistants SET project_id = ${old}`;
        yield* service.adoptFolderTasks(ana.projectId);
        assert.deepStrictEqual(yield* delivery, [{ delivery: "message" }]);
      }),
    ),
);

it.effect("a routine the app switched off stops counting as that once the form saves it", () =>
  withAssistant(({ service, sql, save }) =>
    Effect.gen(function* () {
      const { id } = yield* save("mail", EVERY_3_DAYS, "message");
      const next = ProjectId.make("project:again");
      yield* folder(sql, ana.projectId, "C:\\Users\\dev\\folder");
      yield* sql`UPDATE projection_projects SET deleted_at = '2026-07-02T09:00:00.000Z'`;
      yield* folder(sql, next, "C:\\Users\\dev\\folder");
      yield* service.adoptFolderTasks(next);
      const marked = yield* saved(service, id);
      assert.strictEqual(marked.lastRunError, SCHEDULED_TASK_PROJECT_REMOVED);

      const { task } = yield* service.upsert({ ...marked, enabled: true });

      assert.strictEqual(task.lastRunError, null);
    }).pipe(Effect.scoped),
  ),
);

it.effect("a yes over the hourly limit keeps the question open, saying why", () =>
  withAssistant(({ service, poll, sent, save }) =>
    Effect.gen(function* () {
      const { dueAt } = yield* save("mail", EVERY_3_DAYS, "message");
      const gate = yield* busyGate;
      Object.assign(gate, { busy: false, limited: true });
      yield* TestClock.setTime(dueAt + DAY);
      yield* poll;
      const [question] = yield* service.missedRuns();
      const answer = yield* service.decideMissedRun({ ...question!, decision: "run", by: "user" });
      assert.strictEqual(answer.status, "still-open");
      assert.deepStrictEqual(yield* service.missedRuns(), [
        { ...question!, stillOpen: "hourly-limit" },
      ]);
      gate.limited = false;
      yield* service.decideMissedRun({ ...question!, decision: "run", by: "user" });
      assert.strictEqual((yield* sent).length, 1);
      assert.deepStrictEqual(yield* service.missedRuns(), []);
    }).pipe(Effect.scoped),
  ),
);

it.effect("a routine due while its assistant is busy runs once when it finishes", () =>
  withAssistant(({ service, poll, sent, save }) =>
    Effect.gen(function* () {
      const { id, dueAt } = yield* save("mail", EVERY_3_DAYS, "message");
      const gate = yield* busyGate;
      yield* TestClock.setTime(dueAt);
      yield* poll;
      yield* TestClock.adjust("20 minutes");
      yield* poll;
      assert.deepStrictEqual(yield* sent, []);
      // The row says why nothing ran.
      assert.strictEqual((yield* saved(service, id)).waitingForAssistant, true);
      gate.busy = false;
      yield* TestClock.adjust("5 seconds");
      yield* poll;
      yield* TestClock.adjust("1 minute");
      yield* poll;
      assert.strictEqual((yield* sent).length, 1);
      assert.strictEqual((yield* saved(service, id)).waitingForAssistant, undefined);
      assert.isAbove(Number(yield* nextOf(service, id)), dueAt + 2 * DAY);
    }).pipe(Effect.scoped),
  ),
);
