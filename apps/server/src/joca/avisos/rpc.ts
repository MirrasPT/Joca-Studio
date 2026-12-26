import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import * as assistentesArea from "../assistentes/rpc.ts";
import { registarDonoDoFio } from "./dono.ts";

export const handlers = Effect.succeed({});

/** Tells the notices which project and assistant the chat they point at belongs to. */
export const services = Layer.effectDiscard(
  Effect.gen(function* () {
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        registarDonoDoFio((threadId) =>
          Effect.all({
            shell: threads.getThreadShell(threadId).pipe(Effect.orElseSucceed(() => null)),
            quem: assistentes.donoDoFio(threadId),
          }).pipe(
            Effect.map(({ shell, quem }) => ({
              projectId: shell?.projectId,
              assistantId:
                quem?.tipo === "assistente" ? (quem.assistantId ?? undefined) : undefined,
            })),
          ),
        ),
      ),
      (tirar) => Effect.sync(tirar),
    );
  }),
).pipe(Layer.provide(assistentesArea.services));
