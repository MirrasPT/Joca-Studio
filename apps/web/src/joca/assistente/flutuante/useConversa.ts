// Joca Studio — JOCA-OLHO: a última troca com o JOCA, lida do detalhe do fio só enquanto é precisa (aberto, ou à
// espera da resposta a uma mensagem enviada da linha). A shell não traz texto: o servidor manda
// `latestVisibleMessage: null` (o detalhe é dono do corpo das mensagens). Nunca marca o chat como visto.
import type { ScopedThreadRef } from "@t3tools/contracts";

import { useAssistantMessageText, useQuietThreadVisibleTurnItems } from "../../../state/entities";
import { ultimasMensagens } from "./logica";

export function useConversa(
  chat: ScopedThreadRef | null,
  ativo: boolean,
  /** A mensagem enviada da linha: só conta uma resposta que venha depois dela. */
  depoisDe: string | null = null,
): {
  readonly dono: string | null;
  readonly joca: { readonly messageId: string; readonly texto: string } | null;
} {
  const ref = ativo ? chat : null;
  const ultimas = ultimasMensagens(useQuietThreadVisibleTurnItems(ref), depoisDe);
  const texto = useAssistantMessageText(ref, ultimas.jocaItemId ?? undefined);
  return {
    dono: ultimas.dono,
    joca:
      ultimas.jocaMessageId === null || texto === null
        ? null
        : { messageId: ultimas.jocaMessageId, texto },
  };
}
