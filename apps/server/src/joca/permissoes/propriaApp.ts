/**
 * Joca Studio itself in a browser: whoever drives that page can press its own «Approve». The browser
 * keeps the session of whoever signed in there, so an assistant is asked each time it goes near it,
 * whatever it may do on other pages. The control of the computer refuses its windows by itself.
 */
import * as Effect from "effect/Effect";

import { registo } from "../assistente/reg/regras/classificar.ts";
import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import { servidorDe, type Visto } from "./pagina.ts";

/** Where this server and the linked ones answer. */
export interface Moradas {
  readonly porta: number;
  readonly origens: ReadonlyArray<string>;
}
type Pagina = { readonly url?: string | null; readonly titulo?: string | null };

/** By its port, since this computer has many names. A tunnel changes it: there the title tells. */
const ePropriaApp = ({ url, titulo }: Pagina, { porta, origens }: Moradas): boolean => {
  // Not the development build, which bots open to test it: it has data of its own.
  if (/JOCA STUDIO(?! \(Dev\))/u.test(titulo ?? "")) return true;
  const comEsquema = /^[a-z][a-z\d+.-]*:\/\//iu.test(url ?? "") ? url! : `http://${url ?? ""}`;
  const lido = URL.parse(comEsquema);
  return lido !== null && (lido.port === String(porta) || origens.includes(lido.origin));
};

const ABRE = /^preview_(?:open|navigate)$/u;

/** Whether this call of a browser goes to the app, or acts on it as last seen. */
export const vaiAPropriaApp = (
  { superficie, ferramenta, argumentos }: PedidoAoTravao,
  visto: Visto | undefined,
  moradas: Moradas,
): boolean => {
  const args = registo(argumentos) ?? {};
  if (registo(args.target)?.port === moradas.porta) return true;
  if (typeof args.url === "string" && ePropriaApp({ url: args.url }, moradas)) return true;
  return (
    superficie === "t3" &&
    !(ABRE.test(ferramenta) && args.url !== undefined) &&
    visto?.pagina !== undefined &&
    ePropriaApp(visto.pagina, moradas)
  );
};

/** Going somewhere, or looking: nothing on the page is pressed. */
const SO_OLHA =
  /^(?:browser_)?(?:navigate(?:_back|_forward|_page)?|new_page|select_page|close(?:_page)?|read_\w+|get_\w+|list_\w+|(?:take_)?(?:full_)?(?:snapshot|screenshot)|tabs?(?:_\w+)?|find|wait(?:_for)?|hover|mouse_move|scroll(?:_to)?|resize\w*|console_\w+|network_\w+|zoom)$/u;
const soOlha = (nome: string, args: Record<string, unknown>): boolean => {
  if (typeof args.url === "string" && /^\s*(?:javascript|data):/iu.test(args.url)) return false;
  const passos = args.actions ?? args.steps;
  if (Array.isArray(passos)) {
    return passos.every((passo) => {
      const { name, input, ...resto } = registo(passo) ?? {};
      return soOlha(typeof name === "string" ? name : nome, registo(input) ?? resto);
    });
  }
  return SO_OLHA.test(nome === "computer" ? String(args.action) : nome);
};

const nomeNoServidor = (ferramenta: string) => ferramenta.replace(/^mcp__.+?__/u, "");
/** A call to a browser from outside that only goes somewhere or looks. */
export const soOlhaNoBrowser = ({ ferramenta, argumentos }: PedidoAoTravao): boolean =>
  soOlha(nomeNoServidor(ferramenta), registo(argumentos) ?? {});

/**
 * Whether a browser from outside would press something with nobody knowing on which page, or on the
 * app: nothing looks at that page right before, as the app's own browser does.
 */
export const carregaAsCegas = (
  { superficie, ferramenta, argumentos }: PedidoAoTravao,
  visto: Visto | undefined,
  moradas: Moradas,
): boolean => {
  if (superficie === "t3") return false;
  if (soOlha(nomeNoServidor(ferramenta), registo(argumentos) ?? {})) return false;
  return (
    !visto?.pagina?.url ||
    visto.servidor !== servidorDe(ferramenta) ||
    ePropriaApp(visto.pagina, moradas)
  );
};

/** Chats whose last call was let through knowing that it was on the app. */
const deixados = new Set<string>();
export const deixarNaApp = (threadId: string, naApp: boolean): void => {
  if (naApp) deixados.add(threadId);
  else deixados.delete(threadId);
};

let lerMoradas: Effect.Effect<Moradas> | undefined;
export const definirMoradas = (ler: Effect.Effect<Moradas>): (() => void) => {
  lerMoradas = ler;
  return () => {
    if (lerMoradas === ler) lerMoradas = undefined;
  };
};

/** Asked with the page the tab is on now, right before the browser acts: it may have moved there. */
export const passouParaAPropriaApp = (threadId: string, pagina: Pagina): Effect.Effect<boolean> =>
  deixados.delete(threadId) || lerMoradas === undefined
    ? Effect.succeed(false)
    : Effect.map(lerMoradas, (moradas) => ePropriaApp(pagina, moradas));
