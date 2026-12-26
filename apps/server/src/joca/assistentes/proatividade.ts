import type { JocaProactivity, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { JocaAssistentes } from "./JocaAssistentes.ts";

/** What the chat's own assistant chose; null when it follows the person's general setting. */
export const proatividadeDoFio = Effect.fnUntraced(
  function* (assistentes: Option.Option<JocaAssistentes["Service"]>, threadId: ThreadId) {
    if (Option.isNone(assistentes)) return null;
    const dono = yield* assistentes.value.autoridadeDoFio(threadId);
    // An assistant on another machine keeps its setting there.
    if (dono.tipo === "nenhuma" || dono.assistantId === null || dono.environmentId !== null) {
      return null;
    }
    return (yield* assistentes.value.obter(dono.assistantId)).proactivity;
  },
  (effect): Effect.Effect<JocaProactivity | null> => effect.pipe(Effect.orElseSucceed(() => null)),
);
