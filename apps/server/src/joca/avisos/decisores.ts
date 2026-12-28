// Quem trata de um aviso que não se decide aqui: as rotinas falhadas (`missed`) e as corridas longas
// (`longRun`) registam-se ao arrancar, e `joca.noticeDecide` chama-as antes de fechar o aviso.
import type { JocaNotice, JocaRoutineError } from "@t3tools/contracts";
import type * as Effect from "effect/Effect";

export interface PedidoDeDecisao {
  readonly aviso: JocaNotice;
  readonly decision: "approve" | "decline";
}

/** Uma falha deixa o aviso aberto; `conflict` quando já foi respondido noutro sítio. */
export type Decisor = (pedido: PedidoDeDecisao) => Effect.Effect<void, JocaRoutineError>;

export type TipoComDecisor = "missed" | "longRun";

const decisores = new Map<TipoComDecisor, Decisor>();

export function registarDecisor(tipo: TipoComDecisor, decisor: Decisor): () => void {
  decisores.set(tipo, decisor);
  return () => {
    if (decisores.get(tipo) === decisor) decisores.delete(tipo);
  };
}

export const decisorDe = (tipo: TipoComDecisor): Decisor | undefined => decisores.get(tipo);
