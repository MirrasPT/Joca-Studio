// Joca Studio — a pessoa ligou tudo outra vez, depois de «Parar tudo» ou de repor uma cópia: saem as
// mensagens que ficaram retidas e retoma o trabalho que esperava.
import { CommandId, ThreadId } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import { continueRestartedRun } from "../../orchestration-v2/RestartContinuation.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { FILAS_RETIDAS } from "./conversas.ts";
import { aoRetomar, tudoParado } from "./espera.ts";
import { enviarMensagem, soltarGuardados } from "./guardados.ts";

const Fios = Schema.fromJsonString(Schema.Array(ThreadId));
const lerFios = Schema.decodeEffect(Fios);
const escreverFios = Schema.encodeEffect(Fios);

const retomarFila = Effect.fnUntraced(
  function* (
    threads: ThreadManagement.ThreadManagementService["Service"],
    random: SecureRandom.SecureRandom["Service"],
    threadId: ThreadId,
  ) {
    yield* threads.dispatch({
      type: "queue.resume",
      commandId: CommandId.make(`joca-copias:soltar:${yield* random.uuidV4()}`),
      threadId,
    });
  },
  (effect, _threads, _random, threadId) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not send a chat's held messages", { threadId, cause }),
      ),
    ),
);

/** Sends the messages the restore held. One chat that refuses keeps its own, and says so there. */
const soltarFilas = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const random = yield* SecureRandom.SecureRandom;
  const lista = path.join(stateDir, "joca-copias", FILAS_RETIDAS);
  if (!(yield* fileSystem.exists(lista))) return;
  const fios = yield* fileSystem.readFileString(lista).pipe(Effect.flatMap(lerFios));
  for (const [indice, threadId] of fios.entries()) {
    yield* retomarFila(threads, random, threadId);
    // What is left if the server stops half way: the chats already sent are not sent again.
    yield* fileSystem.writeFileString(lista, yield* escreverFios(fios.slice(indice + 1)));
  }
  yield* fileSystem.remove(lista);
}).pipe(
  Effect.catchCause((cause) =>
    Effect.logWarning("Could not send the messages held by the restore", { cause }),
  ),
  Effect.withSpan("JocaCopias.soltarFilas"),
);

const soltarOGuardado = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const random = yield* SecureRandom.SecureRandom;
  yield* soltarGuardados((item) => {
    switch (item.tipo) {
      case "mensagem":
        return enviarMensagem(threads, item);
      case "fila":
        return retomarFila(threads, random, item.threadId);
      case "continuar":
        return continueRestartedRun(item).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not go on with a turn a restart cut short", {
              threadId: item.threadId,
              cause,
            }),
          ),
        );
    }
  });
});

/** The person turned everything on again. */
export const retomar = soltarFilas.pipe(
  Effect.andThen(soltarOGuardado),
  Effect.andThen(
    Effect.suspend(() =>
      Effect.forEach(
        [...aoRetomar],
        (efeito) =>
          efeito.pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not go on with work the restore held", { cause }),
            ),
          ),
        { discard: true },
      ),
    ),
  ),
);

/** A server that stopped half way through resuming still owes the rest. */
export const soltarFilasEsquecidas = (sql: Option.Option<SqlClient.SqlClient>) =>
  Effect.flatMap(tudoParado(sql), (parado) =>
    parado ? Effect.void : Effect.andThen(soltarFilas, soltarOGuardado),
  );
