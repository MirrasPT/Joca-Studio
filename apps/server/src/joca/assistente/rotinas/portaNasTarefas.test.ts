// JOCA: ROT — the routines' gate inside T3's scheduled tasks. Without a gate T3 runs as before.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import { ScheduledTaskUpsertInput } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { afterEach } from "vite-plus/test";

import * as ThreadLaunchService from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../../../persistence/Sqlite.ts";
import * as ManagedPolicy from "../../../policy/ManagedPolicy.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as ScheduledTaskService from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as Scheduler from "../../../scheduling/Scheduler.ts";
import * as SecretRequests from "../../../secrets/SecretRequests.ts";
import { ServerActivation } from "../../../serverActivation.ts";
import { definirPortaDasRotinas } from "./portaRegisto.ts";
import type { DecisaoDaPorta } from "./tipos.ts";

afterEach(() => definirPortaDasRotinas(undefined));

const decodeInput = Schema.decodeUnknownEffect(ScheduledTaskUpsertInput);
const input = {
  title: "Rotina",
  prompt: "Instruções do dono.",
  enabled: true,
  projectId: "project-joca",
  schedule: { type: "interval", everyMs: 3_600_000 },
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: "codex", model: "gpt-5.4" },
  runtimeMode: "approval-required",
  interactionMode: "default",
};

const correr = (porta: DecisaoDaPorta | undefined, agendada = false) => {
  const lancados: Array<string> = [];
  if (porta !== undefined) definirPortaDasRotinas(() => Effect.succeed(porta));
  const layer = ScheduledTaskService.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        NodeCrypto.layer,
        Scheduler.layer,
        ManagedPolicy.layerTest(),
        Layer.mock(ThreadLaunchService.ThreadLaunchService)({
          launch: (launch) => {
            lancados.push(launch.initialMessage?.text ?? "");
            return Effect.die("synthetic dispatch failure");
          },
          isNonGitProject: () => Effect.succeed(false),
        }),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
          namedProjectsRoot: "/projects",
          isScratchProject: () => Effect.succeed(false),
        }),
        Layer.mock(ThreadManagementService.ThreadManagementService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
      ),
    ),
  );
  return Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-11-30T12:00:00.000Z"));
    return yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const created = yield* service.upsert(yield* decodeInput(input));
      if (agendada) {
        // The scheduler fires the due run itself.
        yield* TestClock.adjust("61 minutes");
        for (let i = 0; i < 20; i++) yield* Effect.yieldNow;
        const [task] = (yield* service.list()).tasks;
        return { created: created.task, run: { task: task!, threadId: null }, lancados };
      }
      yield* TestClock.adjust("90 minutes");
      const run = yield* service.runNow({ id: created.task.id });
      return { created: created.task, run, lancados };
    }).pipe(Effect.provide(layer));
  }).pipe(
    Effect.provideService(ServerActivation, agendada ? Effect.void : Effect.never),
    Effect.provide(SqlitePersistence.layerMemory),
  );
};

it.effect("runs as T3 always did without a gate", () =>
  Effect.gen(function* () {
    const { run, lancados } = yield* correr(undefined);
    expect(lancados).toEqual(["Instruções do dono."]);
    expect(run.task.runCount).toBe(1);
  }),
);

it.effect("skips a manual run without launching a thread", () =>
  Effect.gen(function* () {
    const { run, lancados } = yield* correr({ _tag: "Saltar", motivo: "nada novo" });
    expect(lancados).toEqual([]);
    expect(run.threadId).toBeNull();
    expect(run.task.runCount).toBe(0);
    expect(run.task.lastRunStatus).toBe("never");
  }),
);

it.effect("skips a scheduled run without launching a thread and moves the next run on", () =>
  Effect.gen(function* () {
    const { created, run, lancados } = yield* correr({ _tag: "Saltar", motivo: "nada novo" }, true);
    expect(lancados).toEqual([]);
    expect(run.task.runCount).toBe(0);
    expect(Date.parse(run.task.nextRunAt!)).toBeGreaterThan(Date.parse(created.nextRunAt!));
  }),
);

it.effect("sends the gate's prompt instead of the task's", () =>
  Effect.gen(function* () {
    const { lancados } = yield* correr({
      _tag: "Enviar",
      prompt: "[Rotina «Rotina»] Decisão: joca",
    });
    expect(lancados).toEqual(["[Rotina «Rotina»] Decisão: joca"]);
  }),
);
