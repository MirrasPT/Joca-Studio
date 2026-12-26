/**
 * One «just this once» for a page also covers looking at that page, and pressing Enter after a
 * login was filled in it, so one sign-in is not asked four times. It holds for that site, in that
 * tab, in that turn. Everything else in the browser is still asked: clicks, typing, code, another
 * site, and whatever buys. Pure.
 */
import type { RunId } from "@t3tools/contracts";

import { registo } from "../assistente/reg/regras/classificar.ts";
import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import type { Visto } from "./pagina.ts";

export interface LicencaDoSite {
  readonly volta: RunId;
  readonly origem: string;
  /** Null until the result of opening the page says which tab it got. */
  readonly separador: string | null;
  /** A login was just filled: the next Enter sends it. */
  readonly entrar: boolean;
}

/** Chats just let press Enter after a login, and the site it was for. */
const entradas = new Map<string, string>();

export const deixarEntrar = (threadId: string, origem: string): void => {
  entradas.set(threadId, origem);
};

/**
 * Whether the Enter about to be pressed was let through for another page: the tab may have moved
 * on by itself since the server last saw it. Asked once, right before the browser presses it.
 */
export const entrouNoutroSite = (threadId: string, url: string | null): boolean => {
  const origem = entradas.get(threadId);
  entradas.delete(threadId);
  return origem !== undefined && origem !== origemDe(url);
};
export const temEntrada = (threadId: string): boolean => entradas.has(threadId);

const origemDe = (url: unknown): string | null => {
  const lido = typeof url === "string" ? URL.parse(url) : null;
  return lido?.protocol === "https:" || lido?.protocol === "http:" ? lido.origin : null;
};

const SO_VE = new Set(["preview_snapshot", "preview_status", "preview_wait_for"]);

/** What a call the person just let through once leaves open. */
export const licencaDe = (
  { superficie, ferramenta, argumentos }: PedidoAoTravao,
  visto: Visto | undefined,
  volta: RunId | null,
): LicencaDoSite | null => {
  if (superficie !== "t3" || volta === null) return null;
  const args = registo(argumentos) ?? {};
  const separador = typeof args.tabId === "string" ? args.tabId : null;
  if (ferramenta === "joca_vault_signin") {
    const origem = origemDe(args.site);
    return origem === null || separador === null
      ? null
      : { volta, origem, separador, entrar: true };
  }
  if (ferramenta === "preview_open" || ferramenta === "preview_navigate") {
    const origem = origemDe(args.url);
    return origem === null ? null : { volta, origem, separador, entrar: false };
  }
  const origem = origemDe(visto?.pagina?.url);
  return SO_VE.has(ferramenta) && origem !== null && separador !== null
    ? { volta, origem, separador, entrar: false }
    : null;
};

/** What stays open after this call, when what is already open covers it; null when it does not. */
export const valeNoSite = (
  licenca: LicencaDoSite | undefined,
  { superficie, ferramenta, argumentos }: PedidoAoTravao,
  visto: Visto | undefined,
  volta: RunId | null,
): LicencaDoSite | null => {
  if (licenca === undefined || superficie !== "t3" || licenca.volta !== volta) return null;
  const args = registo(argumentos) ?? {};
  // The page last seen is of one tab: the call has to name that same one.
  const { tabId } = args;
  if (typeof tabId !== "string" || tabId !== visto?.separador) return null;
  if (licenca.separador !== null && licenca.separador !== tabId) return null;
  if (origemDe(visto.pagina?.url) !== licenca.origem) return null;
  const agora = { ...licenca, separador: tabId };
  if (SO_VE.has(ferramenta)) return args.save === true ? null : agora;
  const eEnter =
    ferramenta === "preview_act" &&
    args.action === "press" &&
    args.key === "Enter" &&
    (args.modifiers === undefined || (args.modifiers as ReadonlyArray<unknown>).length === 0);
  return eEnter && licenca.entrar ? { ...agora, entrar: false } : null;
};
