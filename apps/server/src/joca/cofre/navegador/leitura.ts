// Joca Studio — COFRE-SRV: o que o agente lê de uma página onde o cofre escreveu (guarda.ts). Os campos
// saem sem valor, e um código repartido por caixas, na página ou no endereço, não mostra nenhum dígito:
// tapar só o valor inteiro (redigir.ts) deixava ler as partes.
import type { PreviewAutomationSnapshotMetadata, PreviewSessionSnapshot } from "@t3tools/contracts";

import { enderecoFechado, type SemValores } from "./guarda.ts";
import { pedacoDeSegredo, pedacosEmSerie, TAPADO } from "./redigir.ts";

const NO =
  /^(\s*- '?)([a-z]+)( "(?:[^"\\]|\\.)*"| \/(?:.*?\/)?)?((?: \[[^\]]*\])*'?)(?::(?: (.*))?)?$/;
const CAMPOS = new Set(["textbox", "searchbox", "spinbutton", "slider", "combobox", "listbox"]);
const recuoDe = (linha: string) => linha.length - linha.trimStart().length;
const semAspas = (texto: string) => texto.trim().replace(/^(["'])(.*)\1$/, "$2");

/** What still says how to use a page when its text cannot be shown. */
const DE_USAR = new Set(["button", "link", "tab", "menuitem", "checkbox", "radio", "switch"]);
const arvoreSemTexto = (arvore: string): string =>
  arvore
    .split("\n")
    .map((linha) => {
      const no = NO.exec(linha);
      if (no === null) return `${" ".repeat(recuoDe(linha))}- text: "${TAPADO}"`;
      const [, inicio = "", papel = "", nome = "", atributos = "", valor] = no;
      const mostra = (DE_USAR.has(papel) || CAMPOS.has(papel)) && !/\d/.test(nome);
      const fim = valor === undefined ? (linha.endsWith(":") ? ":" : "") : `: "${TAPADO}"`;
      return `${inicio}${papel}${mostra || nome === "" ? nome : ` "${TAPADO}"`}${atributos}${fim}`;
    })
    .join("\n");

const arvoreSemValores = (arvore: string, agoraMs: number): string => {
  const emSerie = pedacosEmSerie(
    arvore.split("\n").map((linha) => {
      const no = NO.exec(linha);
      if (no === null || CAMPOS.has(no[2]!)) return null;
      const texto = semAspas(no[5] ?? no[3] ?? "");
      return texto === "" ? null : texto;
    }),
  );
  /** The indent of the field whose children are being read. */
  let campo: number | null = null;
  return arvore
    .split("\n")
    .map((linha, indice) => {
      const recuo = recuoDe(linha);
      if (campo !== null && recuo <= campo) campo = null;
      const no = NO.exec(linha);
      const papel = no?.[2] ?? /^\s*- '?([a-z]+)/.exec(linha)?.[1];
      if (campo !== null) {
        if (papel === "text" || no === null) {
          return linha.trimStart().startsWith("- /placeholder")
            ? linha
            : `${" ".repeat(recuo)}- text: "${TAPADO}"`;
        }
        // Which option is chosen is the field's value.
        return linha.replace(" [selected]", "");
      }
      if (papel !== undefined && CAMPOS.has(papel)) {
        campo = recuo;
        // A line that does not read keeps only its role.
        if (no === null) return `${" ".repeat(recuo)}- ${papel}: "${TAPADO}"`;
        const [, inicio = "", , nome = "", atributos = "", valor] = no;
        const cabeca = `${inicio}${papel}${nome}${atributos}`;
        return valor === undefined ? linha : `${cabeca}: "${TAPADO}"`;
      }
      if (no === null) return linha.trimStart().startsWith("- /url:") ? semConsulta(linha) : linha;
      const [, inicio = "", , nome = "", atributos = "", valor] = no;
      const tapaNome = pedacoDeSegredo(semAspas(nome), agoraMs, emSerie.has(indice));
      const tapaValor =
        valor !== undefined && pedacoDeSegredo(semAspas(valor), agoraMs, emSerie.has(indice));
      if (!tapaNome && !tapaValor) return linha;
      return `${inicio}${papel}${tapaNome ? ` "${TAPADO}"` : nome}${atributos}${
        valor === undefined
          ? linha.endsWith(":")
            ? ":"
            : ""
          : `: ${tapaValor ? `"${TAPADO}"` : valor}`
      }`;
    })
    .join("\n");
};

const textoSemPedacos = (texto: string, agoraMs: number): string => {
  const linhas = texto.split("\n");
  const emSerie = pedacosEmSerie(linhas.map((linha) => linha.trim() || null));
  return linhas
    .map((linha, indice) =>
      pedacoDeSegredo(linha.trim(), agoraMs, emSerie.has(indice)) ? TAPADO : linha,
    )
    .join("\n");
};

/** An address keeps where it goes and loses what it carries. */
const semConsulta = (url: string) => {
  const fim = url.search(/[?#]/);
  return fim === -1 ? url : `${url.slice(0, fim)}?${TAPADO}`;
};

/** The site alone: a page can put what was entered in its path or in its title. */
export const soOSite = (url: string): string => {
  const lida = URL.parse(url);
  return lida === null || lida.origin === "null" ? "about:blank" : `${lida.origin}/`;
};

/** A tab as the agent lists it: on a site the vault closed, only which site it is. */
export const separadorParaOAgente = (separador: PreviewSessionSnapshot): PreviewSessionSnapshot => {
  const { navStatus } = separador;
  if (navStatus._tag === "Idle") return separador;
  return enderecoFechado(`${separador.threadId}\u0000${separador.tabId}`, navStatus.url)
    ? {
        ...separador,
        navStatus: {
          ...navStatus,
          url: soOSite(navStatus.url),
          title: URL.parse(navStatus.url)?.host ?? "",
        },
      }
    : separador;
};

export const semValoresDaPagina = <
  A extends Pick<
    PreviewAutomationSnapshotMetadata,
    | "accessibilityTree"
    | "consoleEntries"
    | "loadError"
    | "networkEntries"
    | "title"
    | "url"
    | "visibleText"
  >,
>(
  lida: A,
  agoraMs: number,
  fechada: SemValores,
): A => ({
  ...lida,
  url: soOSite(lida.url),
  title: URL.parse(lida.url)?.host ?? "",
  ...(lida.loadError === undefined
    ? {}
    : { loadError: { ...lida.loadError, url: soOSite(lida.loadError.url) } }),
  visibleText: [
    ...(fechada.aviso === undefined ? [] : [fechada.aviso]),
    fechada.semTexto ? TAPADO : textoSemPedacos(lida.visibleText, agoraMs),
  ].join("\n"),
  accessibilityTree:
    typeof lida.accessibilityTree === "string"
      ? fechada.semTexto
        ? arvoreSemTexto(lida.accessibilityTree)
        : arvoreSemValores(lida.accessibilityTree, agoraMs)
      : lida.accessibilityTree,
  // A page can write there what was entered in any form.
  consoleEntries: [],
  networkEntries: [],
});
