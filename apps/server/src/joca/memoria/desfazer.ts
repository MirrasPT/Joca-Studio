import { CommandId, JocaMemoryError, type JocaMemoryUndoInput } from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as JocaMemoria from "../assistente/memoria/JocaMemoria.ts";
import { mudancaSemSegredos } from "../assistente/memoria/versoes.ts";

const naoDeu = () => new JocaMemoryError({ reason: "io", detail: "Could not undo it. Try again." });

/** Takes back what a chat's line says was saved, and marks the line so no device offers it again. */
export const desfazerDoChat = Effect.fn("desfazerDoChat")(function* ({
  threadId,
  itemId,
}: JocaMemoryUndoInput) {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const memoria = yield* JocaMemoria.JocaMemoria;
  const item = yield* projections.getTurnItem({ threadId, itemId }).pipe(Effect.mapError(naoDeu));
  if (
    item?.type !== "system_notice" ||
    item.jocaMemory === undefined ||
    item.jocaMemory.changes.length === 0
  ) {
    return yield* new JocaMemoryError({ reason: "invalid", detail: "There is nothing to undo." });
  }
  const notice = item.jocaMemory;
  const { changes, undone } = notice;
  if (undone) return {};
  // A line from before secrets were kept out of it must not bring one back.
  const notRestored = yield* memoria.desfazer(changes.map(mudancaSemSegredos));
  const now = yield* DateTime.now;
  const commandId = CommandId.make(`command:joca-memory-undo:${itemId}`);
  yield* Effect.gen(function* () {
    yield* eventSink.write({
      events: [
        {
          id: yield* ids.allocate.event({ threadId, commandId }),
          type: "turn-item.updated",
          threadId,
          ...(item.runId === null ? {} : { runId: item.runId }),
          ...(item.nodeId === null ? {} : { nodeId: item.nodeId }),
          occurredAt: now,
          payload: {
            ...item,
            updatedAt: now,
            jocaMemory: {
              ...notice,
              undone: true,
              ...(notRestored.length === 0 ? {} : { notRestored }),
            },
          },
        },
      ],
    });
  }).pipe(Effect.mapError(naoDeu));
  return {};
});
