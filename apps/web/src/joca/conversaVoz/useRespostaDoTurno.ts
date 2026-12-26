// JOCA: VOZ-LIVE — the reply of the current turn as it streams, so its first sentence can be read at once.
import { useAtomValue } from "@effect/atom-react";
import {
  atomDasRespostas,
  turnoDaConversa,
} from "@t3tools/client-runtime/joca/conversa-voz/resposta";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { environmentThreadDetails } from "../../state/threads";

export interface RespostaDoTurno {
  /** The person's message that opened the turn; null before the first one. */
  readonly turno: string | null;
  /** Every assistant message since it; grows only at the end while the turn runs. */
  readonly texto: string;
}

export function useRespostaDoTurno(
  ref: ScopedThreadRef | null,
  itens: ReadonlyArray<ThreadStructureVisibleTurnItem>,
): RespostaDoTurno {
  const { turno, respostas } = turnoDaConversa(itens);
  const environmentId = ref?.environmentId;
  const threadId = ref?.threadId;
  const atom = atomDasRespostas(
    environmentThreadDetails.assistantMessageTextAtom,
    environmentId === undefined || threadId === undefined ? null : { environmentId, threadId },
    respostas,
  );
  return { turno, texto: useAtomValue(atom) };
}
