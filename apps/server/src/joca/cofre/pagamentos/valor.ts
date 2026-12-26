// JOCA: COFRE-SRV — o valor de um pagamento em unidades menores, com as casas decimais da moeda
// (`Intl.NumberFormat(…).resolvedOptions().maximumFractionDigits`). Puro.
import { casasDe, formatarValor as formatarDoReg } from "../../assistente/reg/limites/avaliar.ts";

/** "12.50", "EUR" → 1250; null when the currency is unknown or has fewer decimals than given. */
export const paraMinor = (amount: string, currency: string): number | null => {
  const partes = /^(\d{1,9})(?:\.(\d{1,3}))?$/.exec(amount.trim());
  const casas = casasDe(currency);
  if (partes === null || casas === null) return null;
  const fracao = partes[2] ?? "";
  if (fracao.length > casas) return null;
  const minor = Number(partes[1]) * 10 ** casas + Number(fracao.padEnd(casas, "0") || "0");
  return Number.isSafeInteger(minor) ? minor : null;
};

/** 1250, "EUR" → "12,50 EUR" (the REG's format, shared with the spending limits). */
export const formatarValor = (minor: number, currency: string): string =>
  formatarDoReg(minor, currency);
