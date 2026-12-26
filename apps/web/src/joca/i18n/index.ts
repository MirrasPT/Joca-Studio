// Joca Studio (C10): interface em pt-PT quando a língua escolhida, ou a do aparelho, é português — o T3 só marca ~72 frases; o resto traduz-se no DOM
// com `./pt-PT.json` (gerado por `joca/i18n/extrair-frases.mjs` + `traduzir.mjs`). A marca «JOCA STUDIO» entra
// em qualquer língua, só nas frases de interface com «T3» (`./marca-en.json`). Texto fora delas passa intacto.
import { errosNaWeb } from "@t3tools/client-runtime/joca/dicionario";
import { getLocale } from "gt-react";

import { criarCamada, type Camada } from "./camada";
import { criarTradutor, type DicionarioJson, type Tradutor } from "./dicionario";
import { definirTextoDoEcra } from "./texto";
import marcaEn from "./marca-en.json";
// Frases com «T3» que chegam do servidor (erros, estados): `joca/i18n/extrair-marca-servidor.mjs`.
import marcaServidor from "./marca-servidor.json";

// Interruptor de diagnóstico (medir o custo da camada): `localStorage["joca:i18n:desligado"] = "1"`.
const desligado = (() => {
  try {
    return localStorage.getItem("joca:i18n:desligado") === "1";
  } catch {
    return false;
  }
})();

const marca = marcaEn as DicionarioJson;
const servidor = marcaServidor as DicionarioJson;
/**
 * The screen's translator and the one for errors, which may carry what a program wrote: there, only
 * whole phrases and patterns with four words of their own change. Built on the first error.
 *
 * @public Also used by its test.
 */
export const tradutores = (...dicionarios: DicionarioJson[]) => {
  let erros: Tradutor | undefined;
  return {
    ecra: criarTradutor(...dicionarios),
    erros: (texto: string) => (erros ??= criarTradutor(...dicionarios.map(errosNaWeb)))(texto),
  };
};
type Tradutores = ReturnType<typeof tradutores>;
const soMarca = tradutores(marca, servidor);
let tradutorPt: Promise<Tradutores> | null = null;
// Import tardio: o dicionário só se transfere quando a língua é pt-PT.
const carregarPt = () =>
  (tradutorPt ??= Promise.all([
    import("./pt-PT.json"),
    import("@t3tools/client-runtime/joca/textos"),
  ]).then(([m, { JOCA_AREA_TEXTS }]) =>
    tradutores(marca, servidor, m.default as DicionarioJson, JOCA_AREA_TEXTS),
  ));

/** For text shown outside this page, such as the overlay window: the layer below only sees this one. */
export const inPortuguese = async (text: string) =>
  document.documentElement.lang === "pt-PT" ? ((await carregarPt()).ecra(text) ?? text) : text;

let camadaAtiva: Camada | null = null;

function aplicar(camada: Camada, { ecra, erros }: Tradutores): void {
  definirTextoDoEcra(ecra);
  camada.definirTradutor(ecra, erros);
}

/** Resolves once the Portuguese texts are in place, so the first screen is never drawn in English. */
async function whenPortugueseReady(): Promise<void> {
  if (!camadaAtiva || getLocale() !== "pt-PT") return;
  try {
    aplicar(camadaAtiva, await carregarPt());
  } catch (error) {
    console.error("[joca] Portuguese texts did not load", error);
  }
}

/**
 * The texts the first screen waits for. Only for a few seconds: on a connection that hangs, the app
 * opens in English and each text changes when its translation arrives.
 */
export const whenTextsReady = (localeReady: () => Promise<void>, limitMs = 5_000): Promise<void> =>
  Promise.race([
    localeReady().then(whenPortugueseReady),
    new Promise<void>((resolve) => setTimeout(resolve, limitMs)),
  ]);

function iniciar(): void {
  const camada: Camada = criarCamada(document.body, soMarca.ecra, soMarca.erros);
  camadaAtiva = camada;
  (globalThis as { __jocaTraducao?: Camada }).__jocaTraducao = camada;

  let pedido = 0;
  // O T3 põe `<html lang>` quando a língua escolhida está pronta (`i18n/runtime.ts`): é a fonte da verdade.
  const aplicarLingua = () => {
    const lingua = document.documentElement.lang;
    const meu = ++pedido;
    if (lingua !== "pt-PT") {
      aplicar(camada, soMarca);
      return;
    }
    void carregarPt().then((carregados) => {
      if (meu === pedido) aplicar(camada, carregados);
    });
  };
  new MutationObserver(aplicarLingua).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["lang"],
  });
  aplicarLingua();
}

// Só arranca num DOM completo: os testes do T3 trocam o `document` por um objeto mínimo
// (`main.test.ts`), e aí a camada não faz nada.
const domCompleto = () =>
  typeof document !== "undefined" &&
  typeof document.addEventListener === "function" &&
  typeof MutationObserver === "function" &&
  typeof requestAnimationFrame === "function";

// Nomes neutros dos temas do T3 (`../marca/temas.ts`): import tardio para não antecipar a avaliação dos
// módulos dos temas antes do resto da app (o `boot.ts`, que carrega este ficheiro, corre primeiro).
if (domCompleto()) void import("../marca/temas");

if (!desligado && domCompleto()) {
  if (document.body) iniciar();
  else document.addEventListener("DOMContentLoaded", iniciar, { once: true });
}
