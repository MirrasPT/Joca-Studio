import { describe, expect, it } from "vite-plus/test";

import {
  COFRE_VAZIO,
  type Cofre,
  editarEntrada,
  escolherParaPreencher,
  guardarCredencial,
  juntarImportadas,
  marcarNunca,
  ofertaPara,
  origemDoRemetente,
  origemPreenchivel,
} from "./regras.ts";

const entrada = (id: string, origin: string, username: string) => ({
  id,
  origin,
  username,
  password: `segredo-${id}`,
  createdAt: 1,
  updatedAt: 1,
});

const cofre: Cofre = {
  ...COFRE_VAZIO,
  entradas: [
    entrada("a", "https://site.test", "maria"),
    entrada("b", "https://site.test", "joao"),
    entrada("c", "https://outro.test", "maria"),
  ],
};

describe("escolherParaPreencher", () => {
  it.each([
    ["outra origem", "https://evil.test"],
    ["http em vez de https", "http://site.test"],
    ["subdomínio", "https://www.site.test"],
    ["outra porta", "https://site.test:8443"],
  ])("recusa %s", (_caso, origem) => {
    expect(escolherParaPreencher(cofre, origem, { username: "maria" })).toEqual({
      ok: false,
      reason: "noLogin",
    });
  });

  it("nunca devolve uma entrada de outra origem, nem pedida por id", () => {
    expect(escolherParaPreencher(cofre, "https://site.test", { id: "c" })).toEqual({
      ok: false,
      reason: "noLogin",
    });
  });

  it("com várias contas pede o utilizador e só devolve os nomes", () => {
    const resultado = escolherParaPreencher(cofre, "https://site.test", {});
    expect(resultado).toEqual({ ok: false, reason: "ambiguous", usernames: ["maria", "joao"] });
    expect(JSON.stringify(resultado)).not.toContain("segredo");
    const escolhida = escolherParaPreencher(cofre, "https://site.test", { username: "joao" });
    expect(escolhida.ok && escolhida.entrada.id).toBe("b");
  });
});

describe("origemDoRemetente", () => {
  const principal = { origin: "https://site.test", detached: false };
  const evento = (overrides: {
    readonly tipo?: string;
    readonly frame?: { readonly origin: string; readonly detached: boolean } | null;
  }) => ({
    sender: { getType: () => overrides.tipo ?? "webview", mainFrame: principal },
    senderFrame: overrides.frame === undefined ? principal : overrides.frame,
  });

  it("aceita só o frame principal de uma webview, com origem http(s)", () => {
    expect(origemDoRemetente(evento({}))).toBe("https://site.test");
    // Um iframe (mesmo da mesma origem) não é o frame principal.
    expect(
      origemDoRemetente(evento({ frame: { origin: "https://site.test", detached: false } })),
    ).toBeUndefined();
    expect(
      origemDoRemetente(evento({ frame: { origin: "https://evil.test", detached: false } })),
    ).toBeUndefined();
    expect(origemDoRemetente(evento({ tipo: "window" }))).toBeUndefined();
    expect(origemDoRemetente(evento({ frame: null }))).toBeUndefined();
  });

  it("recusa frames desligados e origens opacas", () => {
    const desligado = { origin: "https://site.test", detached: true };
    expect(
      origemDoRemetente({
        sender: { getType: () => "webview", mainFrame: desligado },
        senderFrame: desligado,
      }),
    ).toBeUndefined();
    expect(origemPreenchivel("null")).toBe(false);
    expect(origemPreenchivel("file://")).toBe(false);
    expect(origemPreenchivel("https://site.test/caminho")).toBe(false);
    expect(origemPreenchivel("http://localhost:5173")).toBe(true);
  });
});

describe("ofertas", () => {
  it("oferece nova, atualiza só se mudou, e cala-se nos sites «Nunca»", () => {
    const credencial = { origin: "https://site.test", username: "maria", password: "x" };
    expect(ofertaPara(COFRE_VAZIO, credencial)).toBe("nova");
    expect(ofertaPara(cofre, { ...credencial, password: "segredo-a" })).toBeUndefined();
    expect(ofertaPara(cofre, credencial)).toBe("atualizar");
    expect(ofertaPara(marcarNunca(cofre, "https://site.test"), credencial)).toBeUndefined();

    const guardado = guardarCredencial(cofre, credencial, 5, () => "novo");
    expect(guardado.entradas).toHaveLength(3);
    expect(guardado.entradas[0]).toMatchObject({ id: "a", password: "x", updatedAt: 5 });
  });

  it("não deixa dois logins iguais na mesma origem", () => {
    expect(editarEntrada(cofre, "b", { username: "maria" }, 5)).toEqual({
      ok: false,
      motivo: "duplicada",
    });
    expect(editarEntrada(cofre, "c", { username: "joao" }, 5).ok).toBe(true);
  });
});

describe("juntarImportadas («Import from»)", () => {
  it("não duplica: a do outro browser só substitui se foi alterada depois da do cofre", () => {
    // Entradas do cofre com updatedAt = 1.
    const { cofre: junto, contagem } = juntarImportadas(
      cofre,
      [
        { origin: "https://novo.test", username: "ana", password: "n1", alteradaEm: 0 },
        // Mais recente e diferente → atualiza.
        { origin: "https://site.test", username: "maria", password: "chrome", alteradaEm: 9 },
        // Mais antiga → fica a do cofre.
        { origin: "https://site.test", username: "joao", password: "velha", alteradaEm: 0 },
        // Igual → nada muda.
        { origin: "https://outro.test", username: "maria", password: "segredo-c", alteradaEm: 9 },
      ],
      50,
      () => "novo",
    );
    expect(contagem).toEqual({ imported: 1, updated: 1, kept: 2 });
    expect(junto.entradas).toHaveLength(4);
    expect(junto.entradas.find((e) => e.id === "a")).toMatchObject({
      password: "chrome",
      updatedAt: 50,
    });
    expect(junto.entradas.find((e) => e.id === "b")?.password).toBe("segredo-b");
    expect(junto.entradas.find((e) => e.id === "novo")).toMatchObject({
      origin: "https://novo.test",
      username: "ana",
      createdAt: 50,
      updatedAt: 50,
    });

    // Importar outra vez o mesmo não muda nada (updatedAt = momento da importação).
    const repetido = juntarImportadas(
      junto,
      [{ origin: "https://site.test", username: "maria", password: "chrome-2", alteradaEm: 9 }],
      60,
      () => "outro",
    );
    expect(repetido.contagem).toEqual({ imported: 0, updated: 0, kept: 1 });
    expect(repetido.cofre).toBe(junto);
  });
});
