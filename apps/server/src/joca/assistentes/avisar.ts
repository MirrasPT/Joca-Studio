import * as Effect from "effect/Effect";

import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import type { AvisoNovo } from "../assistente/rotinas/tipos.ts";

/**
 * The one way assistants, permissions, bots and routines tell the person something. `chave` is
 * `permission:<requestId>`, `missed:<taskId>` or `alarm:<taskId>:<runAt>`.
 */
export const publicarAviso = Effect.fn("publicarAviso")(function* (
  chave: string,
  aviso: Omit<AvisoNovo, "chave">,
) {
  const avisos = yield* JocaAvisos.JocaAvisos;
  return yield* avisos.criar({ ...aviso, chave });
});
