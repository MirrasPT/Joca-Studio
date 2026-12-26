// Joca Studio (M-C10): tradução em execução dos literais que o `plugin-babel.cjs` envolve (`jocaTexto_t/p/n`).
// A língua é a da sessão, lida de forma síncrona antes de qualquer ecrã: as preferências do T3 chegam tarde e
// o React Compiler guarda os textos em cache. Mudar de língua recarrega a app (`./index.ts`).
import {
  criarTradutor,
  errosNoTelemovel,
  type Tradutor,
} from "@t3tools/client-runtime/joca/dicionario";
import { currentSettingsTrail } from "@t3tools/client-runtime/joca/indicacoes";
import { jocaTextoDaMarca } from "@t3tools/client-runtime/joca/marca";
import { JOCA_AREA_TEXTS } from "@t3tools/client-runtime/joca/textos";
import { resolveLocale, SYSTEM_LANGUAGE } from "@t3tools/client-runtime/locales";
import Storage from "expo-sqlite/kv-store";
import { getMessages, getNativeLocales, useMessages, type M } from "gt-react-native";
import { createElement, Fragment, type ReactNode } from "react";

import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "../../i18n/locales";
import marcaServidor from "./marca-servidor.json";
import dicionarioPt from "./pt-PT.json";

export type Lingua = "en" | "pt-PT";

/** Língua da próxima sessão, gravada por `./index.ts` quando a preferência do T3 muda. */
export const CHAVE_LINGUA = "joca.i18n.lingua";

function lerLinguaGuardada(): Lingua | null {
  try {
    const valor = Storage.getItemSync(CHAVE_LINGUA);
    return valor === "en" || valor === "pt-PT" ? valor : null;
  } catch {
    return null;
  }
}

/** A língua de uma escolha: «system» é a do telemóvel quando a app a tem, senão inglês. */
export function linguaDe(escolha: string | undefined): Lingua {
  const ativa = resolveLocale(
    escolha ?? SYSTEM_LANGUAGE,
    getNativeLocales(),
    SUPPORTED_LOCALES,
    DEFAULT_LOCALE,
  );
  return ativa === "pt-PT" ? "pt-PT" : "en";
}

const lingua: Lingua = lerLinguaGuardada() ?? linguaDe(undefined);

export const linguaDaSessao = (): Lingua => lingua;

const exatas: Readonly<Record<string, string>> =
  lingua === "pt-PT" ? { ...dicionarioPt.exatas, ...JOCA_AREA_TEXTS.exatas } : {};
const padroes: Readonly<Record<string, string>> =
  lingua === "pt-PT" ? { ...dicionarioPt.padroes, ...JOCA_AREA_TEXTS.padroes } : {};

const temChave = (tabela: Readonly<Record<string, string>>, chave: string) =>
  Object.prototype.hasOwnProperty.call(tabela, chave);

function traduzir(
  origem: string,
  tabela: Readonly<Record<string, string>>,
  cache: Map<string, string>,
): string {
  const guardado = cache.get(origem);
  if (guardado !== undefined) return guardado;
  // Os espaços das pontas pertencem à composição («Settings · » + nome): procura-se o núcleo.
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(origem);
  const [antes, nucleo, depois] = m ? [m[1], m[2], m[3]] : ["", origem, ""];
  const traducao = temChave(tabela, nucleo!) ? tabela[nucleo!]! : nucleo!;
  const resultado = currentSettingsTrail(jocaTextoDaMarca(antes + traducao + depois));
  cache.set(origem, resultado);
  return resultado;
}

const cacheExatas = new Map<string, string>();
const cachePadroes = new Map<string, string>();
const partesCache = new Map<string, ReadonlyArray<string | number>>();

/** «Apagar {0} de {1}?» → ["Apagar ", 0, " de ", 1, "?"] (`{{`/`}}` são chavetas literais). */
function partesDe(padrao: string): ReadonlyArray<string | number> {
  const guardado = partesCache.get(padrao);
  if (guardado) return guardado;
  const traduzido = traduzir(padrao, padroes, cachePadroes);
  const partes: Array<string | number> = [];
  let texto = "";
  for (const pedaco of traduzido.split(/(\{\{|\}\}|\{\d+\})/)) {
    if (pedaco === "{{" || pedaco === "}}") texto += pedaco.charAt(0);
    else if (/^\{\d+\}$/.test(pedaco)) {
      partes.push(texto, Number(pedaco.slice(1, -1)));
      texto = "";
    } else texto += pedaco;
  }
  partes.push(texto);
  partesCache.set(padrao, partes);
  return partes;
}

/** @public Literal de texto (gerado pelo plugin Babel). */
export function jocaTexto_t(texto: string): string {
  return traduzir(texto, exatas, cacheExatas);
}

/** @public Template literal `Open ${name}` → padrão «Open {0}»; os valores nunca se traduzem. */
export function jocaTexto_p(padrao: string, valores: ReadonlyArray<unknown>): string {
  return partesDe(padrao)
    .map((parte) => (typeof parte === "number" ? String(valores[parte]) : parte))
    .join("");
}

const ehPrimitivo = (v: unknown) =>
  v === null || (typeof v !== "object" && typeof v !== "function");

/** @public Filhos JSX com texto e valores (`Delete {name}?`). Mesma regra do React para null/boolean. */
export function jocaTexto_n(padrao: string, valores: ReadonlyArray<unknown>): ReactNode {
  const partes = partesDe(padrao).map((parte) =>
    typeof parte === "number" ? valores[parte] : parte,
  );
  if (partes.every(ehPrimitivo)) {
    return partes
      .map((parte) =>
        parte === null || parte === undefined || typeof parte === "boolean" ? "" : String(parte),
      )
      .join("");
  }
  return createElement(Fragment, null, ...(partes as ReactNode[]));
}

// What the app says when something goes wrong, often written by the computer. Only whole phrases change, and
// a pattern has to have words of its own: «{0}, {1}, {2} of {3}» fits any line of prose.
type Tabela = Readonly<Record<string, string>>;
// In English the areas' texts only take the brand and the «chat» swap, so each one stands for itself.
const mesmas = (tabela: Tabela): Tabela =>
  Object.fromEntries(Object.keys(tabela).map((origem) => [origem, origem]));

let tradutorDoServidor: Tradutor | undefined;
const criarDoServidor = () =>
  criarTradutor(jocaTextoDaMarca, [
    marcaServidor,
    errosNoTelemovel({
      exatas:
        lingua === "pt-PT"
          ? exatas
          : { ...mesmas(JOCA_AREA_TEXTS.exatas), "New thread": "New thread" },
      padroes: lingua === "pt-PT" ? padroes : mesmas(JOCA_AREA_TEXTS.padroes),
    }),
  ]);

/** @public Um erro, ou um valor marcado com `jocaDaApp` (gerado pelo plugin Babel): só muda frases conhecidas. */
export function jocaTexto_d<T>(valor: T): T | string {
  if (typeof valor !== "string" || valor.length > 1_000 || !/\S\s+\S/.test(valor)) return valor;
  return (tradutorDoServidor ??= criarDoServidor())(valor) ?? valor;
}

const nossas = new WeakMap<M, M>();
/** GT's resolver, except that what GT has no translation for takes the app's own. */
function comAsNossas(m: M): M {
  const guardada = nossas.get(m);
  if (guardada) return guardada;
  const nossa = ((...args: Parameters<M>) => {
    const texto = m(...args);
    // Equal to its key: a message with no values, which GT left in English.
    return typeof texto === "string" && texto === args[0] ? jocaTexto_t(texto) : texto;
  }) as M;
  nossas.set(m, nossa);
  return nossa;
}

/** @public Imported by the build in place of GT's `useMessages`. */
export const useJocaMessages: typeof useMessages = () => comAsNossas(useMessages());
/** @public Imported by the build in place of GT's `getMessages`. */
export const getJocaMessages: typeof getMessages = async () => comAsNossas(await getMessages());
