import { CommandId, type ScheduledTaskId, type ThreadId } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";

import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as Origem from "./origem.ts";

/**
 * Takes a routine's runs out of a chat's queue. What the person or others asked stays there and
 * goes on, which is why a stop never holds the whole queue.
 */
export const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const random = yield* SecureRandom.SecureRandom;
  const origemDe = yield* Origem.make;

  return Effect.fn("JocaGasto.tirarDaFila")(function* (
    threadId: ThreadId,
    routineId: ScheduledTaskId,
  ) {
    const { runs } = yield* threads.getThreadRecords(threadId, ["runs"]);
    for (const run of runs.filter((item) => item.status === "queued")) {
      const { routine } = yield* origemDe(threadId, run.id);
      if (routine?.id !== routineId) continue;
      // A run that started meanwhile cannot leave the queue; the stop that follows still has to happen.
      yield* threads
        .dispatch({
          type: "queued-run.cancel",
          commandId: CommandId.make(`joca-gasto:fila:${yield* random.uuidV4().pipe(Effect.orDie)}`),
          threadId,
          runId: run.id,
        })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not take a stopped routine's run out of the queue", {
              threadId,
              cause,
            }),
          ),
        );
    }
  });
});
