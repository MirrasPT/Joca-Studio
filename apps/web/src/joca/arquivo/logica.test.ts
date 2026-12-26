import { describe, expect, it } from "vite-plus/test";

import { filtrarChatsArquivados, filtrarProjetosArquivados, organizarArquivo } from "./logica";

const projeto = (id: string, archivedAt: string | null, isScratch?: true, title: string = id) => ({
  environmentId: "mac",
  id,
  title,
  archivedAt,
  ...(isScratch ? { isScratch } : {}),
});
const chat = (
  id: string,
  projectId: string,
  archivedAt: string | null,
  environmentId = "mac",
  title: string = id,
) => ({
  environmentId,
  id,
  projectId,
  title,
  archivedAt,
  createdAt: "2026-11-01T00:00:00.000Z",
});

describe("organizarArquivo", () => {
  it("separa os soltos dos projetos e mostra projetos arquivados mesmo vazios", () => {
    const resultado = organizarArquivo(
      [
        projeto("soltos", null, true),
        projeto("aberto", null),
        projeto("vazio", "2026-11-10T00:00:00.000Z"),
        projeto("sem-arquivo", null),
      ],
      [
        chat("s1", "soltos", "2026-11-12T00:00:00.000Z"),
        chat("a1", "aberto", "2026-11-11T00:00:00.000Z"),
        chat("orfao", "apagado", "2026-11-13T00:00:00.000Z"),
      ],
    );
    expect(resultado.soltos.map((c) => c.id)).toEqual(["orfao", "s1"]);
    expect(resultado.projetos.map((g) => [g.projeto.id, g.chats.map((c) => c.id)])).toEqual([
      ["aberto", ["a1"]],
      ["vazio", []],
    ]);
  });

  it("não junta projetos com o mesmo id de ambientes diferentes", () => {
    const resultado = organizarArquivo(
      [projeto("p", "2026-11-10T00:00:00.000Z")],
      [chat("x", "p", "2026-11-11T00:00:00.000Z", "outro")],
    );
    expect(resultado.soltos.map((c) => c.id)).toEqual(["x"]);
    expect(resultado.projetos[0]?.chats).toEqual([]);
  });

  // JOCA: MULTI-PC — o mesmo projeto no PC e no Mac aparecia duas vezes no Arquivo.
  it("junta num só grupo o mesmo projeto de máquinas diferentes", () => {
    const noPc = { ...projeto("site", "2026-11-10T00:00:00.000Z"), environmentId: "pc" };
    const noMac = projeto("site-mac", "2026-11-12T00:00:00.000Z");
    const resultado = organizarArquivo(
      [noPc, noMac],
      [
        chat("p1", "site", "2026-11-10T00:00:00.000Z", "pc"),
        chat("m1", "site-mac", "2026-11-12T00:00:00.000Z"),
      ],
      (p) => (p === noMac ? noPc : undefined),
    );
    expect(resultado.projetos).toHaveLength(1);
    expect(resultado.projetos[0]?.projeto).toBe(noPc);
    expect(resultado.projetos[0]?.membros).toEqual([noPc, noMac]);
    expect(resultado.projetos[0]?.chats.map((c) => c.id)).toEqual(["m1", "p1"]);
  });

  it("ordena projetos e chats do mais recente para o mais antigo", () => {
    const resultado = organizarArquivo(
      [projeto("velho", "2026-11-01T00:00:00.000Z"), projeto("novo", "2026-11-05T00:00:00.000Z")],
      [
        chat("v1", "velho", "2026-11-09T00:00:00.000Z"),
        chat("v2", "velho", "2026-11-02T00:00:00.000Z"),
        chat("n1", "novo", "2026-11-05T00:00:00.000Z"),
      ],
    );
    expect(resultado.projetos.map((g) => [g.projeto.id, g.chats.map((c) => c.id)])).toEqual([
      ["velho", ["v1", "v2"]],
      ["novo", ["n1"]],
    ]);
  });
});

describe("filtrarProjetosArquivados e filtrarChatsArquivados", () => {
  const arquivo = organizarArquivo(
    [
      projeto("soltos", null, true),
      projeto("aberto", null, undefined, "Projeto Aberto"),
      projeto("site", "2026-11-10T00:00:00.000Z", undefined, "Site Comercial"),
      projeto("vazio", "2026-11-08T00:00:00.000Z", undefined, "App Vazio"),
    ],
    [
      chat("s1", "soltos", "2026-11-12T00:00:00.000Z", "mac", "Revisão orçamento"),
      chat("a1", "aberto", "2026-11-11T00:00:00.000Z", "mac", "Bug antigo"),
      chat("c1", "site", "2026-11-10T00:00:00.000Z", "mac", "Landing page"),
      chat("c2", "site", "2026-11-09T00:00:00.000Z", "mac", "Footer"),
    ],
  );

  it("na tab Projetos lista apenas projetos arquivados e filtra sem acentos nem maiúsculas", () => {
    expect(filtrarProjetosArquivados(arquivo.projetos, "").map((g) => g.projeto.id)).toEqual([
      "site",
      "vazio",
    ]);
    expect(
      filtrarProjetosArquivados(arquivo.projetos, "comercial").map((g) => g.projeto.id),
    ).toEqual(["site"]);
  });

  it("na tab Chats filtra por título do chat ou do projeto e inclui projeto vazio só quando focado", () => {
    const todos = filtrarChatsArquivados(arquivo, "");
    expect(todos.soltos.map((c) => c.id)).toEqual(["s1"]);
    expect(todos.projetos.map((g) => g.projeto.id)).toEqual(["aberto", "site"]);

    const comFoco = filtrarChatsArquivados(arquivo, "", "projeto:mac:vazio");
    expect(comFoco.projetos.map((g) => g.projeto.id)).toEqual(["aberto", "site", "vazio"]);

    const porProjeto = filtrarChatsArquivados(arquivo, "site");
    expect(porProjeto.soltos).toEqual([]);
    expect(porProjeto.projetos.map((g) => [g.projeto.id, g.chats.map((c) => c.id)])).toEqual([
      ["site", ["c1", "c2"]],
    ]);

    const porChat = filtrarChatsArquivados(arquivo, "orcamento");
    expect(porChat.soltos.map((c) => c.id)).toEqual(["s1"]);
    expect(porChat.projetos).toEqual([]);
  });
});
