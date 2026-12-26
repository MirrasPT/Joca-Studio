// JOCA: REG — a avaliação de um pagamento contra os limites do cartão, antes de chegar ao dono.
// Puro. Ordem: sem limites → recusa; outra moeda → recusa; acima do máximo por pagamento →
// recusa; acima do teto do mês → pausa (não cancela); senão segue.
import type { JocaCardLimits } from "@t3tools/contracts";

import type { PedidoDePagamento } from "../tipos.ts";

export type Avaliacao =
  | "Seguir"
  | "Pausar"
  | {
      readonly _tag: "Recusar";
      readonly razao: "inactive" | "currency" | "perPayment";
      readonly motivo: string;
    };

/** The currency's decimals: JPY has none, KWD three; null when it is unknown. */
export const casasDe = (moeda: string): number | null => {
  try {
    return (
      new Intl.NumberFormat("en", { style: "currency", currency: moeda }).resolvedOptions()
        .maximumFractionDigits ?? null
    );
  } catch {
    return null;
  }
};

/** 5000, "EUR" → "50,00 EUR"; 5000, "JPY" → "5000 JPY". */
export const formatarValor = (minor: number, moeda: string): string => {
  const casas = casasDe(moeda) ?? 2;
  const unidade = 10 ** casas;
  const inteiro = Math.trunc(minor / unidade);
  const fracao = casas === 0 ? "" : `,${String(Math.abs(minor % unidade)).padStart(casas, "0")}`;
  return `${inteiro}${fracao} ${moeda}`;
};

export const avaliar = (
  limites: JocaCardLimits | undefined,
  gastoDoMes: number,
  pedido: Pick<PedidoDePagamento, "amountMinor" | "currency">,
): Avaliacao => {
  if (limites === undefined) {
    return {
      _tag: "Recusar",
      razao: "inactive",
      motivo: "Este cartão não tem limites de gasto: o dono tem de os escrever antes de o usar.",
    };
  }
  if (pedido.currency !== limites.currency) {
    return {
      _tag: "Recusar",
      razao: "currency",
      motivo: `O pagamento é em ${pedido.currency} e os limites do cartão estão em ${limites.currency}.`,
    };
  }
  if (pedido.amountMinor > limites.perPaymentMinor) {
    return {
      _tag: "Recusar",
      razao: "perPayment",
      motivo: `${formatarValor(pedido.amountMinor, pedido.currency)} passa o máximo por pagamento (${formatarValor(limites.perPaymentMinor, limites.currency)}).`,
    };
  }
  return gastoDoMes + pedido.amountMinor > limites.perMonthMinor ? "Pausar" : "Seguir";
};

/** A paused payment can resume when it now fits every limit. */
export const podeRetomar = (
  limites: JocaCardLimits | undefined,
  gastoDoMes: number,
  pausa: Pick<PedidoDePagamento, "amountMinor" | "currency">,
): boolean => avaliar(limites, gastoDoMes, pausa) === "Seguir";
