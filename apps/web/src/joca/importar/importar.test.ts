import { describe, expect, it, vi } from "vite-plus/test";

import type { ImportOutcome } from "~/components/settings/browserImportWizard.logic";

import {
  algoEscolhido,
  ESCOLHA_INICIAL,
  escolhaEfetiva,
  importarEscolhidos,
  importarExtrasPelaPonte,
  linhasDoResumo,
  tiposSuportados,
  type ResultadoExtras,
} from "./importar";

const cookiesOk: ImportOutcome = {
  kind: "imported",
  imported: 120,
  skipped: 3,
  skippedDomains: ["a.test"],
  targetName: "Pessoal",
};

const correr = (
  escolha: typeof ESCOLHA_INICIAL,
  options: {
    readonly cookies?: ImportOutcome;
    readonly extras?: () => Promise<ResultadoExtras>;
  } = {},
) => {
  const importarCookies = vi.fn(async () => options.cookies ?? cookiesOk);
  const importarExtras = vi.fn(
    options.extras ??
      (async (tipos: {
        bookmarks: boolean;
        history: boolean;
        passwords: boolean;
      }): Promise<ResultadoExtras> => ({
        ...(tipos.bookmarks
          ? { bookmarks: { _tag: "imported" as const, imported: 40, skipped: 1 } }
          : {}),
        ...(tipos.history
          ? { history: { _tag: "imported" as const, imported: 900, skipped: 0 } }
          : {}),
        ...(tipos.passwords
          ? { passwords: { _tag: "imported" as const, imported: 12, skipped: 2, updated: 0 } }
          : {}),
      })),
  );
  const depoisDosMarcadores = vi.fn(async () => {});
  const resultado = importarEscolhidos({
    escolha,
    importarCookies,
    importarExtras,
    motivoDaFalha: () => "browserRunning",
    depoisDosMarcadores,
  });
  return { resultado, importarCookies, importarExtras, depoisDosMarcadores };
};

describe("escolha do que importar", () => {
  it("por omissão vem tudo; o Safari só dá cookies e o Firefox não dá histórico nem palavras-passe", () => {
    expect(tiposSuportados("helium", true)).toEqual(ESCOLHA_INICIAL);
    expect(tiposSuportados("chrome", true).passwords).toBe(true);
    expect(tiposSuportados("safari", true)).toEqual({
      cookies: true,
      bookmarks: false,
      history: false,
      passwords: false,
    });
    expect(tiposSuportados("zen", true)).toEqual({
      cookies: true,
      bookmarks: true,
      history: false,
      passwords: false,
    });
    expect(tiposSuportados("chrome", false)).toEqual({
      cookies: true,
      bookmarks: false,
      history: false,
      passwords: false,
    });
    const safari = escolhaEfetiva(
      { ...ESCOLHA_INICIAL, cookies: false },
      tiposSuportados("safari", true),
    );
    expect(algoEscolhido(safari)).toBe(false);
  });

  it("corre só o escolhido e junta as contagens; recarrega a barra depois dos marcadores", async () => {
    const run = correr({ cookies: false, bookmarks: true, history: false, passwords: false });
    await expect(run.resultado).resolves.toEqual({
      kind: "imported",
      imported: 0,
      skipped: 0,
      skippedDomains: [],
      targetName: "",
      joca: {
        cookies: false,
        extras: { bookmarks: { _tag: "imported", imported: 40, skipped: 1 } },
      },
    });
    expect(run.importarCookies).not.toHaveBeenCalled();
    expect(run.importarExtras).toHaveBeenCalledWith({
      bookmarks: true,
      history: false,
      passwords: false,
    });
    expect(run.depoisDosMarcadores).toHaveBeenCalledOnce();
  });

  it("só cookies segue o fluxo do T3 sem resumo JOCA nem ponte", async () => {
    const run = correr({ cookies: true, bookmarks: false, history: false, passwords: false });
    await expect(run.resultado).resolves.toEqual(cookiesOk);
    expect(run.importarExtras).not.toHaveBeenCalled();
  });

  it("cookies bloqueados param tudo, para o «Try again» não duplicar marcadores", async () => {
    const blocked: ImportOutcome = { kind: "blocked", reason: "needsKeychainApproval" };
    const run = correr(ESCOLHA_INICIAL, { cookies: blocked });
    await expect(run.resultado).resolves.toEqual(blocked);
    expect(run.importarExtras).not.toHaveBeenCalled();
  });

  it("sem cookies, a recusa do desktop (browser aberto) bloqueia com o motivo", async () => {
    const run = correr(
      { cookies: false, bookmarks: true, history: true, passwords: true },
      {
        extras: async () => {
          throw new Error("Importing cookies from chrome failed: browserRunning.");
        },
      },
    );
    await expect(run.resultado).resolves.toEqual({ kind: "blocked", reason: "browserRunning" });
  });

  it("com cookies já importados, a falha dos extras fica por tipo e com a mensagem", async () => {
    const run = correr(ESCOLHA_INICIAL, {
      extras: async () => {
        throw new Error("IPC down");
      },
    });
    const resultado = await run.resultado;
    expect(resultado).toMatchObject({
      imported: 120,
      joca: {
        cookies: true,
        extras: {
          bookmarks: { _tag: "failed", error: "IPC down" },
          history: { _tag: "failed", error: "IPC down" },
          passwords: { _tag: "failed", error: "IPC down" },
        },
      },
    });
    expect(run.depoisDosMarcadores).not.toHaveBeenCalled();
  });
});

describe("linhasDoResumo", () => {
  it("uma linha por tipo, com contagem, erro com nome ou «não disponível»", () => {
    const linhas = linhasDoResumo(
      {
        imported: 1200,
        skipped: 3,
        joca: {
          cookies: true,
          extras: {
            bookmarks: { _tag: "failed", error: "Could not import bookmarks (invalid) from /x." },
            history: { _tag: "unsupported" },
          },
        },
      },
      "Firefox",
    );
    expect(linhas).toEqual([
      {
        tipo: "cookies",
        titulo: "Cookies",
        detalhe: `${(1200).toLocaleString("en")} imported, 3 skipped`,
        falhou: false,
      },
      {
        tipo: "bookmarks",
        titulo: "Bookmarks",
        detalhe: "Failed: Could not import bookmarks (invalid) from /x.",
        falhou: true,
      },
      {
        tipo: "history",
        titulo: "History (last 90 days)",
        detalhe: "Not available for Firefox",
        falhou: false,
      },
    ]);
  });
});

describe("palavras-passe no resumo", () => {
  it("só contagens: importadas/atualizadas/ignoradas, porquê e as que não decifraram", () => {
    const [linha] = linhasDoResumo(
      {
        imported: 0,
        skipped: 0,
        joca: {
          cookies: false,
          extras: {
            passwords: {
              _tag: "imported",
              imported: 9,
              updated: 1,
              skipped: 4,
              failed: 1,
              skippedBy: {
                alreadySaved: 1,
                neverSaved: 1,
                noPassword: 1,
                notWebsite: 1,
                duplicate: 0,
              },
            },
          },
        },
      },
      "Chrome",
    );
    expect(linha).toEqual({
      tipo: "passwords",
      titulo: "Passwords",
      detalhe: "9 imported, 1 updated, 4 skipped",
      notas: [
        "Skipped: already saved 1, never-save sites 1, no password 1, not a website 1, repeated 0",
        "1 couldn’t be decrypted",
      ],
      falhou: true,
    });
  });

  it("um erro do cofre lê-se em texto do dono; um desconhecido passa tal como veio", () => {
    const linhas = linhasDoResumo(
      {
        imported: 0,
        skipped: 0,
        joca: {
          cookies: false,
          extras: {
            history: { _tag: "failed", error: "joca-cofre:indisponivel x" },
            passwords: { _tag: "failed", error: "joca-cofre:indisponivel sem keychain" },
          },
        },
      },
      "Chrome",
    );
    expect(linhas.map((linha) => linha.detalhe)).toEqual([
      "Failed: joca-cofre:indisponivel x",
      "Failed: The system keychain is unavailable, so passwords can’t be saved or read.",
    ]);
  });

  it("a resposta do desktop só aceita números; nada mais passa para o resumo", async () => {
    const importBrowserExtras = vi.fn(async () => ({
      passwords: {
        _tag: "imported",
        imported: 2,
        skipped: 0,
        updated: 0,
        failed: 0,
        skippedBy: { alreadySaved: 0, neverSaved: 0, noPassword: 0, notWebsite: 0, duplicate: 0 },
        password: "não-devia-estar-aqui",
      },
    }));
    vi.stubGlobal("window", { jocaDesktop: { importBrowserExtras } });
    try {
      const resultado = await importarExtrasPelaPonte({
        sourceId: "chrome",
        sourceProfileDirectory: "Default",
        bookmarks: false,
        history: false,
        passwords: true,
      });
      expect(JSON.stringify(resultado)).not.toContain("não-devia-estar-aqui");
      expect(resultado.passwords).toMatchObject({ _tag: "imported", imported: 2 });
      expect(importBrowserExtras).toHaveBeenCalledWith(
        expect.objectContaining({ passwords: true, bookmarks: false }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
