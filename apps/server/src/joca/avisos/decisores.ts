// Quem trata de um aviso que não se decide aqui: Permissões (`permission`) e as rotinas falhadas
// (`missed`) registam-se ao arrancar, e `joca.noticeDecide` chama-as antes de fechar o aviso.
import type { JocaNotice, JocaRoutineError } from "@t3tools/contracts";
import type * as Effect from "effect/Effect";

export interface PedidoDeDecisao {
  readonly aviso: JocaNotice;
  readonly decision: "approve" | "decline";
  /** De um aviso só vem `once` ou `chat` (sempre neste chat); o decisor volta a recusar `always`. */
  readonly scope: "once" | "chat" | "always";
  /** That the session that answers was shown all of what the notice hides. */
  readonly proof?: string | undefined;
  readonly aparelho?: string | undefined;
}

/** Uma falha deixa o aviso aberto; `conflict` quando já foi respondido noutro sítio. */
export type Decisor = (pedido: PedidoDeDecisao) => Effect.Effect<void, JocaRoutineError>;

export type TipoComDecisor = "permission" | "missed" | "longRun";

const decisores = new Map<TipoComDecisor, Decisor>();

export function registarDecisor(tipo: TipoComDecisor, decisor: Decisor): () => void {
  decisores.set(tipo, decisor);
  return () => {
    if (decisores.get(tipo) === decisor) decisores.delete(tipo);
  };
}

export const decisorDe = (tipo: TipoComDecisor): Decisor | undefined => decisores.get(tipo);
