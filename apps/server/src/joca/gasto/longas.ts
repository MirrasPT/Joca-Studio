import {
  CommandId,
  JocaRoutineError,
  type RunId,
  type ScheduledTaskId,
  type ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";

import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadViewers from "../../orchestration-v2/ThreadViewers.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import { publicarAviso } from "../assistentes/avisar.ts";
import { registarDecisor } from "../avisos/decisores.ts";
import * as Fila from "./fila.ts";
import { avisoDaCorridaLonga, linguaDaPessoa } from "./frases.ts";
import type { Origem } from "./origem.ts";

const LONG_HOURS = 2;
const LONG_MS = LONG_HOURS * 60 * 60 * 1000;

/** Asks about a routine's run that goes on for hours with nobody watching. It never stops one by itself. */
export const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const viewers = yield* ThreadViewers.ThreadViewers;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const avisos = yield* JocaAvisos.JocaAvisos;
  const random = yield* SecureRandom.SecureRandom;
  const tirarDaFila = yield* Fila.make;
  const relogios = yield* FiberMap.make<RunId>();

  const aCorrer = (threadId: ThreadId, runId: RunId) =>
    threads.getThreadShell(threadId).pipe(Effect.map((shell) => shell?.activeRunId === runId));

  const perguntar = Effect.fn("JocaGastoLongas.perguntar")(function* (
    threadId: ThreadId,
    runId: RunId,
    routine: { readonly id: ScheduledTaskId; readonly name: string },
    waitMs: number,
  ) {
    yield* Effect.sleep(waitMs);
    while (yield* aCorrer(threadId, runId)) {
      if (viewers.isViewed(threadId)) {
        yield* Effect.sleep("10 minutes");
        continue;
      }
      const lingua = linguaDaPessoa(yield* settingsService.getSettings);
      yield* publicarAviso(`long-run:${runId}`, {
        kind: "needsYou",
        ...avisoDaCorridaLonga(lingua, routine.name.slice(0, 60), LONG_HOURS),
        urgent: false,
        source: { type: "routine", routineId: routine.id, routineName: routine.name },
        target: { environmentId: null, threadId },
        action: { type: "longRun", threadId, runId },
      }).pipe(Effect.provideService(JocaAvisos.JocaAvisos, avisos));
      return;
    }
  });

  /** Asks at most once for each run. */
  const vigiar = Effect.fn("JocaGastoLongas.vigiar")(function* (origin: Origem) {
    const { root, routine, threadId } = origin;
    if (root === undefined || routine === null) return;
    const startedAt = DateTime.toEpochMillis(root.startedAt ?? root.requestedAt);
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    if (yield* FiberMap.has(relogios, root.id)) return;
    if ((yield* avisos.todos).some((aviso) => aviso.id === `long-run:${root.id}`)) return;
    yield* FiberMap.run(
      relogios,
      root.id,
      perguntar(
        threadId,
        root.id,
        { id: routine.id, name: routine.task?.title ?? routine.id },
        Math.max(0, startedAt + LONG_MS - now),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not ask about a long run", { runId: root.id, cause }),
        ),
      ),
    );
  });

  yield* Effect.acquireRelease(
    Effect.sync(() =>
      registarDecisor("longRun", ({ aviso, decision }) =>
        Effect.gen(function* () {
          const { action } = aviso;
          if (action?.type !== "longRun" || decision === "decline") return;
          const { threadId, runId } = action;
          // It may have ended on its own meanwhile: then there is nothing left to stop.
          if (!(yield* aCorrer(threadId, runId))) return;
          // Only the routine's turns leave the queue; what the person wrote runs next.
          if (aviso.source.type === "routine" && aviso.source.routineId !== undefined) {
            yield* tirarDaFila(threadId, aviso.source.routineId);
          }
          yield* threads.dispatch({
            type: "run.interrupt",
            commandId: CommandId.make(
              `joca-gasto:longa:${yield* random.uuidV4().pipe(Effect.orDie)}`,
            ),
            threadId,
            runId,
          });
        }).pipe(
          Effect.tapError((cause) => Effect.logWarning("Could not stop a long run", { cause })),
          Effect.mapError(
            () => new JocaRoutineError({ reason: "io", detail: "Could not stop the routine." }),
          ),
        ),
      ),
    ),
    (retirar) => Effect.sync(retirar),
  );

  return { vigiar };
});
