/**
 * What a chat last saw in a browser or on the screen: the page, and the name behind each reference
 * in it. Read from the results of the tools that show them, because the call that clicks carries
 * neither. Pure.
 */
import { registo } from "../assistente/reg/regras/classificar.ts";
import { arvoreDoResultado, nomesPorRef } from "../assistente/reg/regras/snapshot.ts";
import { eDeCasa, type Pagina, TITULO_DE_COMPRA } from "./comprar.ts";

export interface Visto {
  readonly pagina?: Pagina | undefined;
  /** The browser tab `pagina` was seen in. */
  readonly separador?: string | undefined;
  readonly nomes?: ReadonlyMap<string, string> | undefined;
  /** The browser from outside that showed `pagina`; absent for the app's own. */
  readonly servidor?: string | undefined;
}

export const servidorDe = (ferramenta: string): string | undefined =>
  /^mcp__(.+?)__/u.exec(ferramenta)?.[1];

export const FERRAMENTAS_QUE_MOSTRAM: ReadonlySet<string> = new Set([
  "preview_snapshot",
  "preview_navigate",
  "preview_open",
  "preview_status",
  "preview_act",
  "computer_observe",
]);

const MAX_TEXTO = 200_000;

/** The first text under one of these names, a few levels deep. */
const procurar = (valor: unknown, nomes: ReadonlyArray<string>, fundo = 4): string | null => {
  const objeto = registo(valor);
  if (objeto === undefined || objeto === null || fundo === 0) return null;
  for (const nome of nomes) {
    const direto = objeto[nome];
    if (typeof direto === "string" && direto !== "") return direto;
  }
  for (const dentro of Object.values(objeto)) {
    const achado = procurar(dentro, nomes, fundo - 1);
    if (achado !== null) return achado;
  }
  return null;
};

const textoDe = (resultado: unknown): string => {
  const direto = registo(resultado)?.text;
  const texto =
    typeof resultado === "string"
      ? resultado
      : typeof direto === "string"
        ? direto
        : arvoreDoResultado(resultado);
  if (texto !== null) return texto.slice(0, MAX_TEXTO);
  // The Agent SDK hands over an MCP result as its list of blocks.
  return Array.isArray(resultado)
    ? (arvoreDoResultado({ content: resultado }) ?? "").slice(0, MAX_TEXTO)
    : "";
};

const LINHA_DO_ECRA = /^\s*[-~+]?\s*\[(\d+)\]\s+(\w+)\s+"((?:[^"\\]|\\.)*)"/gm;

const doEcra = (texto: string, antes: Visto | undefined): Visto => {
  const id = /\bsnapshotId=(\w+)/.exec(texto)?.[1];
  if (id === undefined) return antes ?? {};
  // A second read brings only what changed, under a new number.
  const muda = /^\s*[~+]\s*\[\d+\]/m.test(texto);
  const nomes = new Map<string, string>();
  if (muda) {
    for (const [ref, nome] of antes?.nomes ?? []) nomes.set(`${id}:${ref.split(":")[1]}`, nome);
  }
  const janelas: Array<string> = [];
  for (const [, indice, papel, nome] of texto.matchAll(LINHA_DO_ECRA)) {
    nomes.set(`${id}:${indice}`, nome!);
    if (/^(?:window|document|pane|titlebar)$/i.test(papel!)) janelas.push(nome!);
  }
  const titulo = janelas.slice(0, 4).join(" · ");
  return {
    nomes,
    pagina:
      titulo === "" && muda
        ? antes?.pagina
        : { url: /https?:\/\/\S+/.exec(texto)?.[0] ?? "", titulo },
  };
};

/** What is known after this result, or null when it says nothing new. */
export const oQueSeViu = (
  ferramenta: string,
  argumentos: unknown,
  resultado: unknown,
  antes: Visto | undefined,
): Visto | null => {
  const texto = textoDe(resultado);
  if (ferramenta === "computer_observe") return doEcra(texto, antes);
  const args = registo(argumentos) ?? {};
  if (ferramenta === "preview_act") {
    // «Ver carrinho» may have changed the page; until it is read again, take its word for it.
    const alvo = [args.locator, args.selector, args.text]
      .filter((valor) => typeof valor === "string")
      .map((valor) => antes?.nomes?.get(valor.replace(/^aria-ref=/, "")) ?? valor)
      .join(" ");
    if (args.action === "press") {
      // Enter may have opened another page: the result says where the tab is now.
      const url = registo(registo(resultado)?.toolIcon)?.pageUrl;
      const tab = typeof args.tabId === "string" ? args.tabId : null;
      return typeof url !== "string" || tab === null || url === antes?.pagina?.url
        ? null
        : { pagina: { url, titulo: "" }, separador: tab };
    }
    if (args.action !== "click") return null;
    if (TITULO_DE_COMPRA.test(alvo)) {
      return { ...antes, pagina: { url: antes?.pagina?.url ?? "", titulo: alvo.slice(0, 200) } };
    }
    // A shop on this machine sends the payment elsewhere, so its page is known again when read.
    return eDeCasa(antes?.pagina) ? { ...antes, pagina: undefined } : null;
  }
  const url =
    procurar(resultado, ["url", "currentUrl"]) ??
    /\burl["']?\s*[:=]\s*["']?(https?:\/\/[^\s"'<>)]+)/i.exec(texto)?.[1] ??
    (typeof args.url === "string" ? args.url : null);
  const titulo =
    procurar(resultado, ["title"]) ??
    /\btitle["']?\s*[:=]\s*["']?([^\n"']{1,200})/i.exec(texto)?.[1] ??
    "";
  const nomes = nomesPorRef(texto);
  if (url === null && nomes.size === 0) return null;
  const separador =
    procurar(resultado, ["tabId"]) ?? (typeof args.tabId === "string" ? args.tabId : null);
  const servidor = servidorDe(ferramenta);
  return {
    ...(separador === null ? {} : { separador }),
    ...(servidor === undefined ? {} : { servidor }),
    pagina: url === null ? antes?.pagina : { url, titulo },
    // References belong to one page: another page forgets them.
    nomes: nomes.size > 0 ? nomes : url === antes?.pagina?.url ? antes?.nomes : undefined,
  };
};
