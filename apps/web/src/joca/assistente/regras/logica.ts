// Joca Studio — REG: contas dos limites de gasto e do gasto das rotinas (puras, testáveis sem o GT).
import type { JocaRoutineSpend } from "@t3tools/contracts";
import { getLocale, msg, mSource } from "gt-react";

import type { MessageResolver } from "../../../i18n/messages";

/** Casas decimais da moeda (EUR 2, JPY 0); uma moeda desconhecida fica com 2. */
function casasDecimais(moeda: string): number {
  try {
    return (
      new Intl.NumberFormat("en", { style: "currency", currency: moeda }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

/** 1250 EUR → «12,50», com a vírgula portuguesa e sem separador de milhares (é o que se escreve). */
export function minorParaTexto(minor: number, moeda: string): string {
  const casas = casasDecimais(moeda);
  if (casas === 0) return String(minor);
  const base = 10 ** casas;
  const inteiro = Math.trunc(minor / base);
  const resto = String(Math.abs(minor % base)).padStart(casas, "0");
  return `${inteiro},${resto}`;
}

/** «12,50» ou «12.50» → 1250; vazio, negativo, zero ou com mais casas do que a moeda → `null`. */
export function textoParaMinor(texto: string, moeda = "EUR"): number | null {
  const casas = casasDecimais(moeda);
  const limpo = texto.trim();
  const partes = /^(\d{1,9})(?:[.,](\d+))?$/.exec(limpo);
  if (partes === null) return null;
  const decimais = partes[2] ?? "";
  if (decimais.length > casas) return null;
  const minor = Number(partes[1]) * 10 ** casas + Number(decimais.padEnd(casas, "0") || "0");
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

/** «50,00 EUR», como o servidor escreve nos avisos (`formatarValor`). */
export function formatarValor(minor: number, moeda: string): string {
  return `${minorParaTexto(minor, moeda)} ${moeda}`;
}

/** «30 dias: N corridas · M chamadas · K turnos · X tokens» (ou «Tokens: desconhecido», Lei 3). */
export function resumoDoGasto(
  spend: JocaRoutineSpend,
  resolve: MessageResolver = mSource,
  locale: string = getLocale(),
): string {
  const contas = resolve(
    msg`30 days: ${{ runs: spend.runs }} runs · ${{ decisions: spend.decisionCalls }} decision-model calls · ${{ turns: spend.jocaTurns }} assistant turns`,
  );
  if (spend.inputTokens === null && spend.outputTokens === null) {
    return `${contas} · ${resolve(msg`Tokens: unknown`)}`;
  }
  const total = (spend.inputTokens ?? 0) + (spend.outputTokens ?? 0);
  const tokens = new Intl.NumberFormat(locale).format(total);
  return `${contas} · ${resolve(msg`${{ tokens }} tokens`)}`;
}
