// JOCA: REG — os dois pontos de ligação que a onda 3 (cartões no cofre) preenche: de onde vêm os
// cartões e como se retoma um pagamento em pausa. Sem eles, os limites ficam indisponíveis.
import type * as Effect from "effect/Effect";

import type { CartaoConhecido, PagamentoEmPausa } from "../tipos.ts";

type FonteDeCartoes = () => Effect.Effect<ReadonlyArray<CartaoConhecido>>;
type RetomaDePagamentos = (pausa: PagamentoEmPausa) => Effect.Effect<void>;
/** COFRE-SRV: whether a text carries the number of a saved card. Synchronous, in memory. */
type DetetorDeCartoes = (texto: string) => boolean;

let fonte: FonteDeCartoes | undefined;
let retoma: RetomaDePagamentos | undefined;
let detetor: DetetorDeCartoes | undefined;

export const definirFonteDeCartoes = (fn: FonteDeCartoes | undefined): void => {
  fonte = fn;
};
export const fonteDeCartoes = (): FonteDeCartoes | undefined => fonte;

export const definirRetomaDePagamentos = (fn: RetomaDePagamentos | undefined): void => {
  retoma = fn;
};
export const retomaDePagamentos = (): RetomaDePagamentos | undefined => retoma;

export const definirDetetorDeCartoes = (fn: DetetorDeCartoes | undefined): void => {
  detetor = fn;
};
export const detetorDeCartoes = (): DetetorDeCartoes | undefined => detetor;
