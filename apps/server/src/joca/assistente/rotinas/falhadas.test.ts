import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AssistantId,
  type JocaRoutineMissed,
  type JocaRoutineMissedDecideResult,
  ProjectId,
  ProviderInstanceId,
  type ScheduledTask,
  ScheduledTaskId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../../config.ts";
import * as ScheduledTaskService from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as JocaAvisos from "./avisos/JocaAvisos.ts";
import * as Falhadas from "./falhadas.ts";

const assistantId = AssistantId.make("ana");
const lisboa = DateTime.zoneMakeNamedUnsafe("Europe/Lisbon");

const tarefa = (extra: Partial<ScheduledTask> = {}): ScheduledTask => ({
  id: ScheduledTaskId.make("email"),
  title: "Ver o email",
  prompt: "Vê o email.",
  enabled: true,
  schedule: { type: "fixed_time", timeOfDay: "10:00" },
  projectId: ProjectId.make("project:ana"),
  threadId: null,
  sendMode: "queue",
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "approval-required",
  interactionMode: "default",
  createdBy: "user",
  creationSource: "web",
  createdAt: "2026-07-01T09:00:00.000Z",
  updatedAt: "2026-07-01T09:00:00.000Z",
  nextRunAt: "2026-07-05T09:00:00.000Z",
  lastRunAt: null,
  lastRunStatus: "never",
  lastRunError: null,
  runCount: 0,
  assistantId,
  delivery: "bot",
  ...extra,
});

const falhada = (missedCount: number, lastDueAt: string): JocaRoutineMissed => ({
  taskId: ScheduledTaskId.make("email"),
  assistantId,
  firstDueAt: "2026-07-02T09:00:00.000Z",
  lastDueAt,
  missedCount,
});

const comAvisos = <A, E>(
  body: (tools: {
    readonly estado: {
      tasks: Array<ScheduledTask>;
      missed: Array<JocaRoutineMissed>;
      resposta: JocaRoutineMissedDecideResult;
    };
    readonly falhadas: Falhadas.JocaRotinasFalhadas["Service"];
    readonly avisos: JocaAvisos.JocaAvisos["Service"];
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-falhadas-test-" });
    const estado = {
      tasks: [] as Array<ScheduledTask>,
      missed: [] as Array<JocaRoutineMissed>,
      resposta: { status: "started" } as JocaRoutineMissedDecideResult,
    };
    const layer = Falhadas.layer.pipe(
      Layer.provideMerge(JocaAvisos.layer),
      Layer.provide(
        Layer.mergeAll(
          ServerConfig.layerTest(baseDir, baseDir),
          SecureRandom.layerWebCrypto,
          ServerSettings.layerTest(),
          Layer.succeed(ServerSecretStore.ServerSecretStore, {
            get: () => Effect.succeedNone,
          } as unknown as ServerSecretStore.ServerSecretStore["Service"]),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make(() => Effect.die("no HTTP here")),
          ),
          Layer.succeed(ScheduledTaskService.ScheduledTaskService, {
            list: () => Effect.sync(() => ({ tasks: estado.tasks })),
            decideMissedRun: () => Effect.sync(() => estado.resposta),
            missedRuns: () => Effect.sync(() => estado.missed),
            subscribeList: () => Stream.never,
          } as unknown as ScheduledTaskService.ScheduledTaskService["Service"]),
        ),
      ),
    );
    return yield* Effect.gen(function* () {
      const falhadas = yield* Falhadas.JocaRotinasFalhadas;
      const avisos = yield* JocaAvisos.JocaAvisos;
      return yield* body({ estado, falhadas, avisos });
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it("asks in the person's clock, and the question survives a long name", () => {
  const uma = Falhadas.avisoDaFalhada(tarefa(), falhada(1, "2026-07-02T09:00:00.000Z"), lisboa);
  assert.strictEqual(uma.title, "A rotina das 10h, Ver o email, não correu. Correr agora?");
  // The same hour on the wall in winter is another hour in UTC.
  const inverno = Falhadas.avisoDaFalhada(tarefa(), falhada(1, "2026-12-02T10:00:00.000Z"), lisboa);
  assert.include(inverno.title, "das 10h,");
  const alarme = Falhadas.avisoDaFalhada(
    tarefa({
      title: "Dentista ".repeat(30),
      schedule: { type: "once", runAt: "2026-07-02T05:30:00.000Z" },
    }),
    falhada(1, "2026-07-02T05:30:00.000Z"),
    lisboa,
  );
  assert.isTrue(alarme.title.startsWith("O alarme das 6h30, Dentista"));
  assert.isTrue(alarme.title.endsWith("não tocou. Correr agora?"));
  assert.isAtMost(alarme.title.length, 120);
});

it("after «stop everything» it does not blame the computer", () => {
  const parado = Falhadas.avisoDaFalhada(
    tarefa({ lastRunError: ScheduledTaskService.EVERYTHING_STOPPED }),
    falhada(1, "2026-07-02T09:00:00.000Z"),
    lisboa,
  );
  assert.include(parado.body, "Estava tudo parado a essa hora.");
  assert.notInclude(parado.body, "desligado");
});

it.effect("keeps one question while it waits, and closes it once it is answered", () =>
  comAvisos(({ avisos, estado, falhadas }) =>
    Effect.gen(function* () {
      estado.tasks = [tarefa()];
      estado.missed = [falhada(1, "2026-07-02T09:00:00.000Z")];
      yield* falhadas.varrer();
      yield* falhadas.varrer();
      estado.missed = [falhada(3, "2026-07-04T09:00:00.000Z")];
      yield* falhadas.varrer();
      const abertos = yield* avisos.todos;
      assert.deepStrictEqual(
        abertos.map((aviso) => [aviso.id, aviso.status]),
        [["missed:email", "open"]],
      );
      assert.include(abertos[0]!.body, "3 vezes");
      estado.missed = [];
      yield* falhadas.varrer();
      assert.strictEqual((yield* avisos.todos)[0]?.status, "seen");
    }),
  ),
);

it.effect("a yes that could not run leaves the question open, saying why", () =>
  comAvisos(({ avisos, estado, falhadas }) =>
    Effect.gen(function* () {
      estado.tasks = [tarefa()];
      const uma = falhada(1, "2026-07-02T09:00:00.000Z");
      estado.missed = [uma];
      yield* falhadas.varrer();
      estado.resposta = { status: "still-open", notRun: "limit" };
      yield* falhadas.decidir({ ...uma, decision: "run", by: "user" });
      estado.missed = [{ ...uma, stillOpen: "hourly-limit" }];
      yield* falhadas.varrer();
      const [aviso, ...outros] = yield* avisos.todos;
      assert.strictEqual(outros.length, 0);
      assert.strictEqual(aviso!.status, "open");
      assert.include(aviso!.body, "limite de corridas por hora");
      estado.resposta = { status: "waiting", notRun: "busy" };
      yield* falhadas.decidir({ ...uma, decision: "run", by: "user" });
      assert.strictEqual((yield* avisos.todos)[0]!.status, "approved");
    }),
  ),
);

it.effect("three failures in a row make one notice, and the next streak is news again", () =>
  comAvisos(({ avisos, estado, falhadas }) =>
    Effect.gen(function* () {
      const correu = (dia: number, lastRunStatus: ScheduledTask["lastRunStatus"]) => {
        estado.tasks = [
          tarefa({
            lastRunStatus,
            lastRunAt: `2026-07-0${dia}T09:00:00.000Z`,
            lastRunError: lastRunStatus === "failed" ? "No network." : null,
          }),
        ];
        return falhadas.varrer();
      };
      const quantos = Effect.map(avisos.todos, (lista) => lista.length);
      yield* correu(2, "failed");
      yield* avisos.marcarVistos((yield* avisos.todos).map((aviso) => aviso.id));
      yield* correu(3, "failed");
      yield* correu(4, "failed");
      assert.strictEqual(yield* quantos, 1);
      yield* correu(5, "succeeded");
      assert.strictEqual(yield* quantos, 1);
      yield* correu(6, "failed");
      assert.strictEqual(yield* quantos, 2);
    }),
  ),
);
