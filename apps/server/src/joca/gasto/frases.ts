import { type JocaBudgetAction, jocaPersonValue, type ServerSettings } from "@t3tools/contracts";
import { formatMinorUnits } from "@t3tools/shared/jocaGasto";

import type { RoutineAnomaly } from "./anomalia.ts";

export type Lingua = "pt" | "en";

/** The language the person chose, which reaches every machine with their other choices. */
export const linguaDaPessoa = ({ jocaPerson }: Pick<ServerSettings, "jocaPerson">): Lingua => {
  const chosen = String(jocaPersonValue(jocaPerson, "language"));
  const locale =
    chosen === "system" ? Intl.DateTimeFormat().resolvedOptions().locale : chosen.toLowerCase();
  return locale.startsWith("pt") ? "pt" : "en";
};

const LOCALE = { pt: "pt-PT", en: "en-US" } as const;
const dinheiro = (lingua: Lingua, cents: number) => formatMinorUnits(cents, "USD", LOCALE[lingua]);
const numero = (lingua: Lingua, value: number) =>
  new Intl.NumberFormat(LOCALE[lingua], { maximumFractionDigits: 0 }).format(value);

const lista = (lingua: Lingua, partes: ReadonlyArray<string>) =>
  new Intl.ListFormat(LOCALE[lingua], { type: "conjunction" }).format(partes);

/** What the brake stopped besides the routine itself; empty when nothing was running. */
export function oQueParou(
  lingua: Lingua,
  { corridas, bots }: { readonly corridas: number; readonly bots: number },
): string {
  if (corridas + bots === 0) return "";
  return lingua === "pt"
    ? `Parei também ${lista(lingua, [
        ...(corridas === 0
          ? []
          : [corridas === 1 ? "a corrida que estava a meio" : `${corridas} corridas a meio`]),
        ...(bots === 0 ? [] : [bots === 1 ? "um bot dela" : `${bots} bots dela`]),
      ])}.`
    : `I also stopped ${lista(lingua, [
        ...(corridas === 0
          ? []
          : [corridas === 1 ? "the run in progress" : `${corridas} runs in progress`]),
        ...(bots === 0 ? [] : [bots === 1 ? "one of its bots" : `${bots} of its bots`]),
      ])}.`;
}

export const avisoDaCorridaLonga = (lingua: Lingua, nome: string, horas: number) =>
  lingua === "pt"
    ? {
        title: `A rotina «${nome}» está a correr há mais de ${horas} horas`,
        body: "Ninguém está a ver. Continua a gastar enquanto corre. Queres que pare?",
      }
    : {
        title: `The routine “${nome}” has been running for over ${horas} hours`,
        body: "Nobody is watching it. It keeps using your plan or money while it runs. Should I stop it?",
      };

export function avisoDoTeto(
  lingua: Lingua,
  teto: {
    readonly limitMinorUnits: number;
    readonly spentMinorUnits: number;
    readonly action: JocaBudgetAction;
  },
): { readonly title: string; readonly body: string } {
  const limit = dinheiro(lingua, teto.limitMinorUnits);
  const spent = dinheiro(lingua, teto.spentMinorUnits);
  if (teto.spentMinorUnits < teto.limitMinorUnits) {
    return lingua === "pt"
      ? {
          title: `Perto do teto mensal (${limit})`,
          body: `Este computador já gastou ${spent} este mês em serviços pagos à parte, e o último pedido não cabia no que resta. Não foi feito por essa via.`,
        }
      : {
          title: `Close to the monthly cap (${limit})`,
          body: `This computer has spent ${spent} this month on services paid separately, and the last request didn't fit in what is left. It was not sent that way.`,
        };
  }
  return lingua === "pt"
    ? {
        title: `Teto mensal atingido (${limit})`,
        body:
          `Este computador já gastou ${spent} este mês em serviços pagos à parte. ` +
          (teto.action === "fallback"
            ? "A partir daqui usa a forma que não se paga à parte."
            : "Os serviços pagos à parte ficam parados até mudares o teto ou começar outro mês."),
      }
    : {
        title: `Monthly cap reached (${limit})`,
        body:
          `This computer has spent ${spent} this month on services paid separately. ` +
          (teto.action === "fallback"
            ? "From here on it uses the option that isn't paid separately."
            : "Services paid separately stay stopped until you change the cap or a new month starts."),
      };
}

export const tituloDaParagem = (lingua: Lingua, nome: string) =>
  lingua === "pt"
    ? `Parei a rotina «${nome}». Ligar outra vez?`
    : `I stopped the routine “${nome}”. Turn it back on?`;

/** What happened and why that stopped it, in plain words. */
export function motivoDaParagem(lingua: Lingua, parou: RoutineAnomaly): string {
  const valor = (value: number) =>
    parou.metric === "cost_minor" ? dinheiro(lingua, value) : numero(lingua, value);
  const observed = valor(parou.observedValue);
  const baseline = valor(parou.baselineValue);
  if (lingua === "pt") {
    switch (parou.reason) {
      case "usual":
        return parou.metric === "tokens"
          ? `Hoje já usou ${observed} tokens. O costume são ${baseline} por dia.`
          : `Hoje já gastou ${observed} à parte. O costume são ${baseline} por dia.`;
      case "daily-limit":
        return `Hoje já gastou ${observed} à parte. O limite por dia é ${baseline}.`;
      case "schedule":
        return `Correu ${observed} vezes na última hora. O previsto é ${baseline}.`;
      case "hourly-limit":
        return `Correu ${observed} vezes na última hora. O limite por hora é ${baseline}.`;
    }
  }
  switch (parou.reason) {
    case "usual":
      return parou.metric === "tokens"
        ? `It has used ${observed} tokens today. The usual is ${baseline} a day.`
        : `It has spent ${observed} separately today. The usual is ${baseline} a day.`;
    case "daily-limit":
      return `It has spent ${observed} separately today. The daily limit is ${baseline}.`;
    case "schedule":
      return `It ran ${observed} times in the last hour. Its schedule expects ${baseline}.`;
    case "hourly-limit":
      return `It ran ${observed} times in the last hour. The hourly limit is ${baseline}.`;
  }
}
