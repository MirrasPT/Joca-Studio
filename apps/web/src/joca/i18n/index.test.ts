import { currentSettingsTrail } from "@t3tools/client-runtime/joca/indicacoes";
import { jocaTextoDaMarca } from "@t3tools/client-runtime/joca/marca";
import { JOCA_AREA_TEXTS } from "@t3tools/client-runtime/joca/textos";
import { describe, expect, it } from "vite-plus/test";

import { textoDoErro } from "../cofre/textos";
import { criarTradutor, type DicionarioJson } from "./dicionario";
import { tradutores, whenTextsReady } from "./index";
import marcaEn from "./marca-en.json";
import marcaServidor from "./marca-servidor.json";
import pt from "./pt-PT.json";
import { definirTextoDoEcra } from "./texto";

describe("whenTextsReady", () => {
  it("opens the app when the texts never arrive, and passes a failure on", async () => {
    await expect(whenTextsReady(() => new Promise(() => {}), 5)).resolves.toBeUndefined();
    await expect(whenTextsReady(async () => {}, 60_000)).resolves.toBeUndefined();
    await expect(whenTextsReady(() => Promise.reject(new Error("no")), 60_000)).rejects.toThrow(
      "no",
    );
  });
});

it("translates the server's version error as one sentence, not half of it", () => {
  const traduzir = criarTradutor(
    marcaEn as DicionarioJson,
    marcaServidor as DicionarioJson,
    pt as DicionarioJson,
    JOCA_AREA_TEXTS,
  );
  expect(
    traduzir(
      "Codex 0.148.0 does not work with this T3 Code release. Update Codex to >=0.159.0, then retry.",
    ),
  ).toBe(
    "O Codex 0.148.0 não funciona com esta versão do Joca Studio. Atualiza o Codex para >=0.159.0 e tenta outra vez.",
  );
});

it("says an app error in Portuguese and leaves what a program wrote as it is", () => {
  const { erros } = tradutores(
    marcaEn as DicionarioJson,
    marcaServidor as DicionarioJson,
    pt as DicionarioJson,
    JOCA_AREA_TEXTS,
  );
  expect(erros("Failed to open codex provider session ses_1.")).toBe(
    "Não foi possível abrir a sessão do agente. Confirma que está instalado e com a sessão iniciada, e tenta outra vez.",
  );
  expect(
    erros("Could not download what Claude needs. Check the internet connection and try again."),
  ).toContain("Não foi possível descarregar o que o Claude precisa.");
  // The screen's short patterns («Failed to {0}», «{0} provider settings.») would half translate these.
  for (const program of [
    "Failed to fetch models from the server",
    "Could not read config: ENOENT /Users/dev/x",
    "Sign in with your provider settings.",
  ]) {
    expect(erros(program)).toBeNull();
  }
});

it("says in Portuguese why the data was not copied, with the path", () => {
  const traduzir = criarTradutor(pt as DicionarioJson);
  const pasta = "/Users/dev/.joca-studio/memoria";
  expect(
    traduzir(
      `Could not back up your data before updating; nothing was installed. The folder ${pasta} is a link to /Volumes/Disco Um/memoria, which is not available. Connect that disk and try again.`,
    ),
  ).toBe(
    `Não foi possível copiar os dados antes de atualizar; não se instalou nada. A pasta ${pasta} é uma ligação para /Volumes/Disco Um/memoria, que não está disponível. Liga esse disco e tenta de novo.`,
  );
  expect(traduzir(`Cannot read ${pasta}/nota.md. Check its permissions and try again.`)).toBe(
    `Não consigo ler ${pasta}/nota.md. Verifica as permissões e tenta de novo.`,
  );
});

it("says the whole action a card asks about in Portuguese", () => {
  const traduzir = criarTradutor(pt as DicionarioJson, JOCA_AREA_TEXTS);
  expect(traduzir("Bia wants to delete files in /Users/dev/velha")).toBe(
    "Bia quer apagar ficheiros em /Users/dev/velha",
  );
  expect(
    traduzir(
      "With Codex, an assistant can read any file on this computer, including saved keys and passwords, without asking you.",
    ),
  ).toBe(
    "Com Codex, um assistente pode ler qualquer ficheiro deste computador, incluindo chaves e palavras-passe guardadas, sem te perguntar.",
  );
});

it("leaves no shared phrase in English on a Portuguese screen", () => {
  const traduzir = criarTradutor(
    marcaEn as DicionarioJson,
    marcaServidor as DicionarioJson,
    pt as DicionarioJson,
    JOCA_AREA_TEXTS,
  );
  // `{0:agente}` only takes one of the app's providers.
  const com = (padrao: string) =>
    padrao.replace(/\{(\d+)(?::([a-z]+))?\}/g, (_, i: string, tipo?: string) =>
      tipo === "agente" ? "Codex" : `Zed${i}`,
    );
  const inEnglish: Array<string> = [];
  for (const table of [JOCA_AREA_TEXTS.exatas, JOCA_AREA_TEXTS.padroes]) {
    for (const [en, translated] of Object.entries(table)) {
      const source = com(en);
      // `null` means the page stays as it is, which is right only when the word is the same.
      const shown = traduzir(source) ?? source;
      const expected = currentSettingsTrail(jocaTextoDaMarca(com(translated)));
      if (shown !== expected) inEnglish.push(`${source} → ${shown}`);
    }
  }
  expect(inEnglish).toEqual([]);
});

it("says why the vault refused something in the screen's language", () => {
  definirTextoDoEcra(criarTradutor(pt as DicionarioJson, JOCA_AREA_TEXTS));
  expect(textoDoErro(new Error("The item does not exist."))).toBe("Esse item não existe.");
  definirTextoDoEcra(() => null);
});

it("keeps old chats' errors in Portuguese and under the app's name", () => {
  const { erros } = tradutores(
    marcaEn as DicionarioJson,
    marcaServidor as DicionarioJson,
    pt as DicionarioJson,
    JOCA_AREA_TEXTS,
  );
  expect(erros("Workspace preparation failed: disk full")).toBe(
    "Não foi possível preparar a pasta de trabalho: disk full",
  );
  const ingles = criarTradutor(marcaEn as DicionarioJson, marcaServidor as DicionarioJson);
  expect(ingles("OpenCode is waiting on a request T3 Code couldn't answer.")).toBe(
    "OpenCode is waiting on a request Joca Studio couldn't answer.",
  );
});
