// Joca Studio: de quem é um aviso, para «calar um projeto» ou «um assistente» valer em todos. Quem
// cria o aviso raramente sabe; a conversa que ele aponta sabe.
import type { AssistantId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

export interface DonoDoAviso {
  readonly projectId?: ProjectId | undefined;
  readonly assistantId?: AssistantId | undefined;
}

type Procura = (threadId: ThreadId) => Effect.Effect<DonoDoAviso>;

// One per process, as `JocaAvisos` is built by several layer graphs.
let procura: Procura | undefined;

export function registarDonoDoFio(nova: Procura): () => void {
  procura = nova;
  return () => {
    if (procura === nova) procura = undefined;
  };
}

export const donoDoFio = (threadId: ThreadId): Effect.Effect<DonoDoAviso> =>
  Effect.suspend(() => procura?.(threadId) ?? Effect.succeed({}));
