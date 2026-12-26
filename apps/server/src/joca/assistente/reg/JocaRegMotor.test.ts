// JOCA: REG
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  type JocaActivitySnapshot,
  type JocaWorker,
  MessageId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
  ProjectId,
  RunId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../../config.ts";
import { liveThreadShell } from "../../../mcp/McpToolAccess.testkit.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ScheduledTaskService from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as JocaAssistentes from "../../assistentes/JocaAssistentes.ts";
import * as JocaPermissoes from "../../permissoes/JocaPermissoes.ts";
import { JocaChefe } from "../chefe/JocaChefe.ts";
import * as JocaRegMotor from "./JocaRegMotor.ts";
import { type EntradaNova, JocaLimites, JocaRegisto, JocaRegras } from "./tipos.ts";

const AGORA = Date.parse("2026-11-30T12:00:00Z");
const idDoJoca = ProjectId.make("project:joca");
const chat = ThreadId.make("thread:chat");
const fioDaRotina = ThreadId.make("thread:rotina");
const deFora = ThreadId.make("thread:fora");
const runId = RunId.make("run-1");
const taskId = ScheduledTaskId.make("task-1");

const shells = new Map<ThreadId, OrchestrationV2ThreadShell>([
  [chat, { ...liveThreadShell(chat), projectId: idDoJoca, title: "JOCA" }],
  [
    fioDaRotina,
    {
      ...liveThreadShell(fioDaRotina),
      projectId: idDoJoca,
      createdBy: "system",
      creationSource: "server",
    },
  ],
  [deFora, { ...liveThreadShell(deFora), projectId: ProjectId.make("outro") }],
]);

const comando = (threadId: ThreadId, status: string, id = "item-1"): OrchestrationV2DomainEvent =>
  ({
    type: "turn-item.updated",
    threadId,
    payload: {
      type: "command_execution",
      id,
      threadId,
      runId,
      status,
      input: "git push origin main",
      exitCode: 0,
      completedAt: DateTime.makeUnsafe(AGORA),
      updatedAt: DateTime.makeUnsafe(AGORA),
    },
  }) as never;

const montar = (trabalhadores?: ReadonlyArray<JocaWorker>) => {
  const registadas: Array<EntradaNova> = [];
  const despachos: Array<Record<string, unknown>> = [];
  const desligadas: Array<string> = [];
  const leituras = { shells: new Map<ThreadId, number>(), mensagens: 0 };
  const vivos = { chat: null as RunId | null };
  const servicos = (baseDir: string) =>
    Layer.mergeAll(
      ServerConfig.layerTest(baseDir, baseDir),
      SecureRandom.layerWebCrypto,
      Layer.mock(Orchestrator.OrchestratorV2)({}),
      Layer.mock(ProjectService.ProjectService)({
        getByWorkspaceRoot: () => Effect.succeedSome({ id: idDoJoca } as never),
      }),
      Layer.mock(ScheduledTaskService.ScheduledTaskService)({
        list: () =>
          Effect.succeed({
            tasks: [
              {
                id: taskId,
                title: "Página",
                enabled: true,
                projectId: idDoJoca,
                threadId: fioDaRotina,
                nextRunAt: "2026-11-30T13:00:00.000Z",
              } as never,
            ],
          }),
        setEnabled: ({ id }) =>
          Effect.sync(() => {
            desligadas.push(id);
            return { task: { id, title: "Página" } } as never;
          }),
      }),
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (id) =>
          Effect.sync(() => {
            leituras.shells.set(id, (leituras.shells.get(id) ?? 0) + 1);
            const shell = shells.get(id) ?? null;
            return shell !== null && id === chat ? { ...shell, activeRunId: vivos.chat } : shell;
          }),
        getShellSnapshot: () =>
          Effect.sync(() => ({
            schemaVersion: 1,
            snapshotSequence: 0,
            threads: [{ ...shells.get(chat)!, activeRunId: vivos.chat }],
            archivedThreads: [],
          })),
        getThreadRecords: () =>
          Effect.sync(() => {
            leituras.mensagens++;
            return {
              messages: [
                {
                  id: MessageId.make("m1"),
                  role: "user",
                  text: "\nPublica o site\ncom cuidado",
                  createdAt: DateTime.makeUnsafe(AGORA),
                },
              ],
            } as never;
          }),
        dispatch: (command) =>
          Effect.sync(() => {
            despachos.push(command as never);
            return { sequence: 1 } as never;
          }),
      }),
      Layer.mock(JocaRegisto)({
        registar: (entrada) => Effect.sync(() => void registadas.push(entrada)),
        recentes: () => Effect.succeed([]),
        mudancas: Stream.never,
      }),
      Layer.mock(JocaRegras)({}),
      Layer.mock(JocaPermissoes.JocaPermissoes)({ tetoDoModo: JocaPermissoes.tetoDoModo }),
      Layer.mock(JocaAssistentes.JocaAssistentes)({
        autoridadeDoFio: () => Effect.succeed({ tipo: "nenhuma" }),
      }),
      Layer.mock(JocaLimites)({}),
      // JOCA: JOCA-CHEFE
      trabalhadores === undefined
        ? Layer.empty
        : Layer.mock(JocaChefe)({ paraAtividade: Effect.succeed(trabalhadores) }),
    );
  const correr = <A, E>(
    body: (motor: Effect.Success<typeof JocaRegMotor.make>) => Effect.Effect<A, E, Scope.Scope>,
  ) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-regmotor-test-" });
      yield* TestClock.setTime(AGORA);
      return yield* Effect.gen(function* () {
        return yield* body(yield* JocaRegMotor.make);
      }).pipe(Effect.provide(servicos(baseDir)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
  return { registadas, despachos, desligadas, leituras, vivos, correr };
};

it.effect("reads nothing for streaming updates and each thread's shell at most once", () => {
  const { registadas, leituras, correr } = montar();
  return correr((motor) =>
    Effect.gen(function* () {
      for (let index = 0; index < 1000; index++) {
        yield* motor.aoEvento(comando(chat, "running", `item-${index}`));
      }
      assert.strictEqual(registadas.length, 0);
      assert.strictEqual(leituras.shells.size, 0);
      for (let index = 0; index < 5; index++) {
        yield* motor.aoEvento(comando(chat, "completed", `feito-${index}`));
        yield* motor.aoEvento(comando(deFora, "completed", `fora-${index}`));
      }
      assert.strictEqual(leituras.shells.get(chat), 1);
      assert.strictEqual(leituras.shells.get(deFora), 1);
      assert.strictEqual(leituras.mensagens, 1);
      assert.strictEqual(registadas.length, 5);
    }),
  );
});

it.effect("logs a finished command with where it came from", () => {
  const { registadas, correr } = montar();
  return correr((motor) =>
    Effect.gen(function* () {
      yield* motor.aoEvento(comando(chat, "completed"));
      yield* motor.aoEvento(comando(chat, "completed"));
      yield* motor.aoEvento(comando(fioDaRotina, "completed", "item-2"));
      yield* motor.aoEvento(comando(deFora, "completed", "item-3"));
      assert.deepStrictEqual(
        registadas.map((entrada) => [entrada.kind, entrada.origin]),
        [
          ["command", { type: "chat", threadId: chat, title: "JOCA", request: "Publica o site" }],
          [
            "command",
            { type: "routine", routineId: taskId, name: "Página", threadId: fioDaRotina },
          ],
        ],
      );
    }),
  );
});

it.effect("stops a JOCA thread holding its queue, and turns a routine off", () => {
  const { registadas, despachos, desligadas, vivos, correr } = montar();
  return correr((motor) =>
    Effect.gen(function* () {
      const nada = yield* motor.parar({ type: "thread", threadId: chat }).pipe(Effect.flip);
      assert.strictEqual(nada.reason, "not-found");
      vivos.chat = runId;
      yield* motor.parar({ type: "thread", threadId: chat });
      assert.deepInclude(despachos[0], {
        type: "run.interrupt",
        threadId: chat,
        runId,
        holdQueue: true,
      });
      const fora = yield* motor.parar({ type: "thread", threadId: deFora }).pipe(Effect.flip);
      assert.strictEqual(fora.reason, "not-found");
      yield* motor.parar({ type: "routine", routineId: taskId });
      assert.deepStrictEqual(desligadas, [taskId]);
      assert.deepStrictEqual(
        registadas.map((entrada) => [entrada.kind, entrada.origin.type]),
        [
          ["stop", "owner"],
          ["stop", "owner"],
        ],
      );
    }),
  );
});

it.effect("sends the panel again only when it changed", () => {
  const { vivos, correr } = montar();
  return correr((motor) =>
    Effect.gen(function* () {
      const recebidos: Array<JocaActivitySnapshot> = [];
      const fibra = yield* motor.atividade().pipe(
        Stream.runForEach((snapshot) => Effect.sync(() => void recebidos.push(snapshot))),
        Effect.forkScoped,
      );
      yield* TestClock.adjust("1 second");
      assert.strictEqual(recebidos.length, 1);
      assert.deepStrictEqual(recebidos[0]?.doing, []);
      assert.deepStrictEqual(
        recebidos[0]?.next.map((item) => item.routineId),
        [taskId],
      );
      yield* TestClock.adjust("15 seconds");
      assert.strictEqual(recebidos.length, 1);
      vivos.chat = runId;
      yield* TestClock.adjust("15 seconds");
      assert.strictEqual(recebidos.length, 2);
      assert.deepStrictEqual(
        recebidos[1]?.doing.map((live) => [live.threadId, live.state]),
        [[chat, "working"]],
      );
      yield* Fiber.interrupt(fibra);
    }),
  );
});

// JOCA: JOCA-CHEFE
it.effect("shows JOCA's workers in the panel, and none without the chief", () => {
  const trabalhador: JocaWorker = {
    environmentId: null,
    machine: null,
    threadId: ThreadId.make("thread:trabalhador"),
    projectId: ProjectId.make("project:loja"),
    title: "Checkout",
    task: "Corrige o botão",
    state: "working",
    launchedAt: "2026-11-30T11:00:00.000Z",
    lastSummaryAt: null,
  };
  const primeiro = (motor: Effect.Success<typeof JocaRegMotor.make>) =>
    motor.atividade().pipe(Stream.take(1), Stream.runCollect);
  return Effect.gen(function* () {
    const com = yield* montar([trabalhador]).correr(primeiro);
    assert.deepStrictEqual(com[0]?.workers, [trabalhador]);
    const sem = yield* montar().correr(primeiro);
    assert.deepStrictEqual(sem[0]?.workers, []);
  });
});
