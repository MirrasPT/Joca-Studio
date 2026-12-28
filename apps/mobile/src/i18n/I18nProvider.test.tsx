// JOCA: M-C10 — teste nosso (M-LINGUA): o GT recebe a língua da sessão antes de as preferências chegarem.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeURL from "node:url";

import { RegistryContext } from "@effect/atom-react";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({ locales: [] as Array<unknown>, lingua: "pt-BR" }));

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  TurboModuleRegistry: { get: () => null },
  View: () => null,
}));
vi.mock("gt-react-native", () => ({
  getNativeLocales: () => [mocks.lingua],
  getMessages: async () => (texto: string) => texto,
  useMessages: () => (texto: string) => texto,
  setLocale: async (locale: unknown) => {
    mocks.locales.push(locale);
  },
  GTProvider: (props: { children?: unknown }) => props.children,
}));
// Instalação nova: nada gravado, a app segue a língua do aparelho.
vi.mock("expo-sqlite/kv-store", () => ({ default: { getItemSync: () => null } }));
// Preferências ainda por ler do disco, como no 1.º render de cada arranque.
vi.mock("../state/preferences", () => ({
  mobilePreferencesAtom: Atom.make(AsyncResult.initial(true)),
}));

it("passa ao GT a língua da sessão no 1.º render, sem esperar pelas preferências", async () => {
  const { I18nProvider } = await import("./I18nProvider");
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.createElement("div"));
  await act(async () => {
    root.render(
      <RegistryContext.Provider value={AtomRegistry.make()}>
        <I18nProvider>{null}</I18nProvider>
      </RegistryContext.Provider>,
    );
  });
  expect(mocks.locales).toEqual(["pt-PT"]);
  act(() => root.unmount());
});

it("diz em português, inteira, a frase de versão que o servidor escreve", async () => {
  const { jocaTexto_d } = await import("../joca/i18n/texto");
  expect(
    jocaTexto_d(
      "Codex 0.148.0 does not work with this T3 Code release. Update Codex to a newer version, then retry.",
    ),
  ).toBe(
    "O Codex 0.148.0 não funciona com esta versão do Joca Studio. Atualiza o Codex para uma versão mais recente e tenta outra vez.",
  );
});

it("nenhuma frase partilhada sai em inglês, e um nome de uma palavra não muda", async () => {
  const { jocaTexto_d, jocaTexto_p, jocaTexto_t } = await import("../joca/i18n/texto");
  const { JOCA_AREA_TEXTS } = await import("@t3tools/client-runtime/joca/textos");
  const { jocaTextoDaMarca } = await import("@t3tools/client-runtime/joca/marca");
  const { currentSettingsTrail } = await import("@t3tools/client-runtime/joca/indicacoes");
  // A provider's name is a word of the pattern; other values are not.
  const palavras = (texto: string) =>
    texto
      .replace(/\{\d+(?::id)?\}/g, " ")
      .split(/\s+/)
      .filter((palavra) => /\p{L}/u.test(palavra)).length;
  // Each value by its type: `{0:agente}` only takes one of the app's providers.
  const VALOR = /\{(\d+)(?::([a-z]+))?\}/g;
  const exemplo = (i: string, tipo?: string) => (tipo === "agente" ? "Codex" : `Zed${i}`);
  const com = (padrao: string) =>
    padrao.replace(VALOR, (_, i: string, tipo?: string) => exemplo(i, tipo));
  const emIngles: Array<string> = [];
  const esperar = (origem: string, saiu: unknown, pt: string) => {
    if (saiu !== currentSettingsTrail(jocaTextoDaMarca(pt)))
      emIngles.push(`${origem} → ${String(saiu)}`);
  };
  // Phrases may arrive from the computer; single words and short patterns are only written by the app.
  for (const [en, pt] of Object.entries(JOCA_AREA_TEXTS.exatas)) {
    esperar(en, palavras(en) > 1 ? jocaTexto_d(en) : jocaTexto_t(en), pt);
  }
  for (const [en, pt] of Object.entries(JOCA_AREA_TEXTS.padroes)) {
    const valores = [...en.matchAll(VALOR)]
      .sort((a, b) => Number(a[1]) - Number(b[1]))
      .map((m) => exemplo(m[1]!, m[2]));
    esperar(en, palavras(en) > 2 ? jocaTexto_d(com(en)) : jocaTexto_p(en, valores), com(pt));
  }
  expect(emIngles).toEqual([]);
  expect(["Delete", "Permissions", "Zed"].map(jocaTexto_d)).toEqual([
    "Delete",
    "Permissions",
    "Zed",
  ]);
});

// What a person, a model or a program wrote is shown byte by byte: a screen is compiled here with the
// app's own Babel plugin, and rendered.
const require = NodeModule.createRequire(import.meta.url);
const babel = require(
  require.resolve("@babel/core", { paths: [require.resolve("babel-preset-expo/package.json")] }),
);
const caminho = (relativo: string) => NodeURL.fileURLToPath(new URL(relativo, import.meta.url));

const LEIAME = NodeFS.readFileSync(caminho("../../../../README.md"), "utf8");
const DIFF = [
  "diff --git a/notes.md b/notes.md",
  "@@ -1,3 +1,3 @@",
  "-the user.",
  "+Read  only",
  "\tThread safety is hard.",
  " Settings → Providers",
].join("\n");
const ERRO_DO_PROGRAMA = "error: No project\r\n  at Thread.run (Thread.java:750)\nTry again\n";
const DE_PESSOA = [
  ...LEIAME.split("\n"),
  LEIAME,
  ...DIFF.split("\n"),
  DIFF,
  ERRO_DO_PROGRAMA,
  "Thread on memory leaks",
  "Open thread on leaks",
  "Threads",
  "New project",
  "Read only",
  "the user.",
  "Settings → Providers",
  "T3 Code is great",
  "one, two, three of four",
];

/** The screen as the phone gets it: its places for text, compiled, with a value in each. */
const ECRA = `
import { jocaDaApp } from "./joca/i18n/daApp";
import { useMessages } from "gt-react-native";
export function Ecra({ chat, ficheiro, ferramenta, comentario, linha, error, estado }) {
  const m = useMessages();
  return <>
    <p title={chat.title}>{chat.title}</p>
    <p>{ficheiro.name}</p>
    <pre>{ficheiro.contents}</pre>
    <p>{linha.text}</p>
    <p>{ferramenta.output}</p>
    <p>{ferramenta.detail}</p>
    <p>{comentario.body}</p>
    <p>{[chat.title].join(" ")}</p>
    <i>Delete {chat.title}?</i>
    <b>{error.message}</b>
    <b>{jocaDaApp(estado)}</b>
    <b>{m("Read only")}</b>
  </>;
}`;

async function carregarEcra() {
  const { code } = babel.transformSync(ECRA, {
    babelrc: false,
    configFile: false,
    filename: caminho("../Ecra.tsx"),
    plugins: [require("../joca/i18n/plugin-babel.cjs")],
    presets: [[require.resolve("babel-preset-expo"), { "react-compiler": false }]],
    caller: { name: "metro", platform: "android" },
  });
  const modulos: Record<string, unknown> = {
    "./joca/i18n/daApp": {},
    "./joca/i18n/texto": await import("../joca/i18n/texto"),
    "gt-react-native": await import("gt-react-native"),
  };
  const modulo = { exports: {} as { Ecra: (props: object) => ReactNode } };
  new Function("module", "exports", "require", code)(
    modulo,
    modulo.exports,
    (nome: string) => modulos[nome] ?? require(nome),
  );
  return (props: Record<string, unknown>) =>
    renderToStaticMarkup(createElement(modulo.exports.Ecra, props));
}
const comTexto = (texto: string) => ({
  chat: { title: texto },
  ficheiro: { name: texto, contents: texto },
  linha: { text: texto },
  ferramenta: { output: texto, detail: texto },
  comentario: { body: texto },
  error: { message: "" },
  estado: "",
});
const partes = (html: string, marca: string) =>
  [...html.matchAll(new RegExp(`<${marca}(?: title="([^"]*)")?>([^]*?)</${marca}>`, "g"))].flatMap(
    ([, atributo, dentro]) => (atributo === undefined ? [dentro!] : [atributo, dentro!]),
  );
const escapado = (texto: string) =>
  renderToStaticMarkup(createElement("a", null, texto)).slice("<a>".length, -"</a>".length);

describe.each(["pt-PT", "en-US"])("a app em %s", (lingua) => {
  beforeEach(() => {
    vi.resetModules();
    mocks.lingua = lingua;
  });

  it("mostra tal e qual o que uma pessoa ou um programa escreveu", async () => {
    const ecra = await carregarEcra();
    const mudados: Array<string> = [];
    for (const texto of new Set(DE_PESSOA)) {
      const html = ecra(comTexto(texto));
      const vistos = [...partes(html, "p"), ...partes(html, "pre")];
      expect(vistos).toHaveLength(9);
      if (vistos.some((visto) => visto !== escapado(texto))) mudados.push(texto);
      expect(partes(html, "i")[0]).toContain(escapado(texto));
    }
    expect(mudados).toEqual([]);
  });

  it("traduz o erro, o estado marcado e a mensagem da app", async () => {
    const N1 =
      "Everything is stopped, so this chat did not start. Press Resume in Settings → Assistants, then send the message again.";
    const html = (await carregarEcra())({ ...comTexto("x"), error: { message: N1 }, estado: N1 });
    const { JOCA_AREA_TEXTS } = await import("@t3tools/client-runtime/joca/textos");
    const n1 = lingua === "pt-PT" ? JOCA_AREA_TEXTS.exatas[N1]! : N1;
    expect(partes(html, "b")).toEqual([
      escapado(n1),
      escapado(n1),
      lingua === "pt-PT" ? "Só de leitura" : "Read only",
    ]);
  });
});
