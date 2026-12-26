import { useAtomValue } from "@effect/atom-react";
import type { AssistantId, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { useState } from "react";

import { listaDosAssistentesAtom } from "./dados";
import type { AssistenteNaLista } from "./lista";

type Lista = ReadonlyArray<AssistenteNaLista>;
type Chat = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

// One being deleted stays listed while its chats go to the archive, and no longer counts.
const vivo = (
  assistentes: Lista,
  environmentId: EnvironmentId,
  serve: (assistente: AssistenteNaLista["assistente"]) => boolean,
) =>
  assistentes.find(
    (linha) =>
      linha.environmentId === environmentId &&
      linha.assistente.state !== "deleting" &&
      serve(linha.assistente),
  )?.assistente ?? null;

export interface AssistenteSeguido extends Chat {
  readonly id: AssistantId;
  readonly name: string;
  /** The assistant itself went away; a chat archived elsewhere leaves it alive. */
  readonly deleted: boolean;
}

/**
 * The assistant a chat belongs to: its permanent chat, or any other in its folder. A chat that
 * loses its own row keeps the assistant it had, to say why it went away.
 */
export function seguirAssistente(
  ultimo: AssistenteSeguido | null,
  assistentes: Lista,
  chat: Chat | null,
  projectId: ProjectId | null,
): AssistenteSeguido | null {
  if (chat === null) return null;
  const { environmentId, threadId } = chat;
  const anterior =
    ultimo?.threadId === threadId && ultimo.environmentId === environmentId ? ultimo : null;
  const atual = vivo(
    assistentes,
    environmentId,
    ({ mainThreadId, projectId: pasta }) =>
      mainThreadId === threadId || (projectId !== null && pasta === projectId),
  );
  const seguido =
    atual ?? (anterior && vivo(assistentes, environmentId, ({ id }) => id === anterior.id));
  if (!seguido)
    return anterior === null || anterior.deleted ? anterior : { ...anterior, deleted: true };
  const { id, name } = seguido;
  return anterior?.id === id && anterior.name === name && !anterior.deleted
    ? anterior
    : { environmentId, threadId, id, name, deleted: false };
}

export function useAssistenteDoChat(chat: Chat | null, projectId: ProjectId | null) {
  const [ultimo, setUltimo] = useState<AssistenteSeguido | null>(null);
  const seguido = useAtomValue(listaDosAssistentesAtom, ({ assistentes }) =>
    seguirAssistente(ultimo, assistentes, chat, projectId),
  );
  if (seguido !== ultimo) setUltimo(seguido);
  return seguido;
}
