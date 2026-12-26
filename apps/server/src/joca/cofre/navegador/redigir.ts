// Joca Studio — COFRE-SRV: o que o agente lê do browser sai sem os dados que o cofre escreveu nas
// últimas 24 h (número, CVC e titular de um cartão, códigos, PINs, dados pessoais), em qualquer forma: tal e qual, JSON, URL e formulário.
// Estado de módulo como `../ligacoes.ts`: um só servidor por processo. Sem segredos não custa nada.
import { JOCA_SEGREDOS_TTL_MS } from "../tipos.ts";
import { digitosDoSegredo, formasDe, type Onde, type TipoDeSegredo } from "./formas.ts";
import { siteDe } from "./sitio.ts";

export const TAPADO = "[cofre]";

interface Segredo {
  readonly valor: string;
  readonly tipo: TipoDeSegredo | undefined;
  readonly expira: number;
  /** Procurado também quando tem menos de 4 caracteres: só o CVC de um cartão. */
  readonly curto: boolean;
  /** The sites it was entered on, as `siteDe` names them; null when not known, which counts as all. */
  readonly sites: ReadonlySet<string> | null;
}

/** A value of the vault, with the field it comes from when that is known. */
export type ValorDoCofre =
  | string
  | { readonly valor: string; readonly tipo: TipoDeSegredo | undefined };

/** Text of a page; `junto` when it was put together from several of its elements. */
export type TextoDaPagina = string | { readonly junto: string };

let segredos: ReadonlyArray<Segredo> = [];
/** By which secrets are on their own site, and how the text was read. */
const padroes = new Map<string, RegExp>();

const vivos = (agoraMs: number) => {
  if (segredos.some((segredo) => segredo.expira <= agoraMs)) {
    segredos = segredos.filter((segredo) => segredo.expira > agoraMs);
    padroes.clear();
  }
  return segredos;
};

export const registarSegredos = (
  valores: ReadonlyArray<ValorDoCofre>,
  agoraMs: number,
  validoMs = JOCA_SEGREDOS_TTL_MS,
  curto = false,
  origens?: ReadonlyArray<string>,
): void => {
  const expira = agoraMs + validoMs;
  for (const dado of valores) {
    const { valor: escrito, tipo } =
      typeof dado === "string" ? { valor: dado, tipo: undefined } : dado;
    const valor = escrito.trim();
    if (valor === "") continue;
    const igual = (outro: Segredo) => outro.valor === valor && outro.tipo === tipo;
    const antes = vivos(agoraMs).find(igual);
    const sites =
      origens === undefined || antes?.sites === null
        ? null
        : new Set([...(antes?.sites ?? []), ...origens.map(siteDe)]);
    segredos = [
      ...segredos.filter((outro) => !igual(outro)),
      { valor, tipo, expira, curto, sites },
    ];
  }
  padroes.clear();
};

export const haSegredos = (agoraMs: number): boolean => vivos(agoraMs).length > 0;

/**
 * Os textos de um só carácter que vêm uns a seguir aos outros: um código repartido pela página. Um
 * algarismo sozinho («Encomendas: 3») não é um. `null` é uma linha sem texto, que não separa.
 */
export const pedacosEmSerie = (textos: ReadonlyArray<string | null>): ReadonlySet<number> => {
  const emSerie = new Set<number>();
  let antes: number | null = null;
  for (const [indice, texto] of textos.entries()) {
    if (texto === null) continue;
    const pedaco = /^(?:[^\s]|\d{1,3})$/u.test(texto);
    if (pedaco && antes !== null) emSerie.add(antes).add(indice);
    antes = pedaco ? indice : null;
  }
  return emSerie;
};

/** Numa página onde o cofre escreveu: um carácter de uma série, ou uma parte dos dígitos de um segredo. */
export const pedacoDeSegredo = (texto: string, agoraMs: number, emSerie: boolean): boolean =>
  (emSerie && /^[^\s]$/u.test(texto)) ||
  (/^\d{2,}$/.test(texto) &&
    vivos(agoraMs).some(
      ({ valor, tipo }) => digitosDoSegredo(valor, tipo)?.includes(texto) === true,
    ));

const padraoPara = (ondes: ReadonlyArray<Onde>) => {
  const chave = ondes.join();
  let padrao = padroes.get(chave);
  if (padrao === undefined) {
    const partes = segredos
      .map((segredo, i) => ({ ...segredo, onde: ondes[i]! }))
      // Um valor curto está em todo o lado: tapa-se no campo onde se escreveu (`leitura.ts`), não no texto.
      .filter(({ valor, curto }) => curto || valor.length >= 4)
      // The longest first, or a part of it would match instead.
      .sort((a, b) => b.valor.length - a.valor.length)
      .flatMap(({ valor, tipo, onde }) => formasDe(valor, tipo, onde));
    const todas = [...new Set(partes)];
    padrao = new RegExp(todas.length > 0 ? todas.join("|") : "(?!)", "giu");
    padroes.set(chave, padrao);
  }
  return padrao;
};

const limpar = (valor: unknown, regra: RegExp): unknown => {
  if (typeof valor === "string") {
    const limpo = valor.replace(regra, TAPADO);
    return limpo === valor ? valor : limpo;
  }
  if (Array.isArray(valor)) {
    let mudou = false;
    const novo = valor.map((item) => {
      const limpo = limpar(item, regra);
      if (limpo !== item) mudou = true;
      return limpo;
    });
    return mudou ? novo : valor;
  }
  if (
    typeof valor === "object" &&
    valor !== null &&
    Object.getPrototypeOf(valor) === Object.prototype
  ) {
    // Os píxeis de uma captura (`{ data, width, height }`) não se limpam: trocar texto no
    // base64 só estragava a imagem. O documento do cartão já não dá imagens (guarda.ts).
    const imagem = "width" in valor && typeof valor.width === "number";
    let mudou = false;
    const novo: Record<string, unknown> = {};
    for (const [chave, item] of Object.entries(valor)) {
      const limpo = imagem && chave === "data" ? item : limpar(item, regra);
      if (limpo !== item) mudou = true;
      novo[chave] = limpo;
    }
    return mudou ? novo : valor;
  }
  return valor;
};

/** Says of a site, as `siteDe` names it, whether what is being read belongs to it. */
export type NoSite = (site: string) => boolean;

const ondesPara = (noSite: NoSite, fora: Onde) =>
  segredos.map(({ sites }): Onde => (sites === null || [...sites].some(noSite) ? "dentro" : fora));

/**
 * Troca cada segredo vivo por `[cofre]`; sem segredos (ou sem nada a trocar) devolve a mesma referência.
 * Sem `noSite` não se sabe de onde vem o texto, e conta como do site onde se escreveu.
 */
export const redigir = <T>(valor: T, agoraMs: number, noSite: NoSite = () => true): T =>
  haSegredos(agoraMs) ? (limpar(valor, padraoPara(ondesPara(noSite, "fora"))) as T) : valor;

/**
 * Se uma página mostra um dado do cofre. `noSite` diz se ela é de um site onde ele foi escrito: fora dele,
 * um número curto só conta escrito inteiro (`formas.ts`).
 */
export const temSegredo = (
  texto: TextoDaPagina,
  agoraMs: number,
  noSite: NoSite = () => true,
): boolean => {
  if (!haSegredos(agoraMs)) return false;
  const junto = typeof texto !== "string";
  const ondes = ondesPara(noSite, junto ? "junto" : "fora");
  return (junto ? texto.junto : texto).search(padraoPara(ondes)) !== -1;
};

/** Só para testes. */
export const limparSegredos = (): void => {
  segredos = [];
  padroes.clear();
};
