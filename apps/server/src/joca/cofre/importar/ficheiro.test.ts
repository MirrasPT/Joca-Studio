import { describe, expect, it } from "vite-plus/test";

import type { CofreGuardado } from "../tipos.ts";
import { lerCsv, lerFicheiro } from "./ficheiro.ts";
import { juntarEntradas } from "./juntar.ts";

const de = (texto: string) => lerFicheiro(new TextEncoder().encode(texto));

describe("lerCsv", () => {
  it("keeps commas, quotes and line breaks inside quoted fields", () => {
    expect(lerCsv('a,b\r\n"x, y","he said ""hi""\nbye"\n').linhas).toEqual([
      { numero: 1, campos: ["a", "b"] },
      { numero: 2, campos: ["x, y", 'he said "hi"\nbye'] },
    ]);
  });
});

describe("lerFicheiro", () => {
  it("reads Chrome's export with its note", () => {
    expect(
      de("\uFEFFname,url,username,password,note\nx,https://example.com/login,ana,s3cr3t,a minha\n"),
    ).toEqual({
      ok: true,
      format: "chrome",
      skipped: [],
      entradas: [
        {
          tipo: "login",
          key: "2:0",
          origin: "https://example.com",
          username: "ana",
          password: "s3cr3t",
          nota: "a minha",
        },
      ],
    });
  });

  it("reads Firefox's export", () => {
    expect(
      de(
        '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\n"https://site.pt","rui","pw","","","{x}","1","1","1"\n',
      ),
    ).toMatchObject({
      format: "firefox",
      entradas: [{ origin: "https://site.pt", username: "rui", password: "pw" }],
    });
  });

  it("reads Safari's export and keeps its two-step code", () => {
    expect(
      de(
        "Title,URL,Username,Password,Notes,OTPAuth\nBanco,https://banco.pt,ana,pw,,otpauth://totp/Banco:ana?secret=JBSWY3DPEHPK3PXP\n",
      ),
    ).toMatchObject({
      format: "safari",
      entradas: [
        { tipo: "login", password: "pw" },
        { tipo: "item", kind: "totp", label: "Banco (ana)", sites: ["https://banco.pt"] },
      ],
    });
  });

  it("reads Bitwarden's export: several addresses, extra fields, and what stays out", () => {
    const lido = de(
      'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n,,login,Site,,pin: 1,0,"https://a.com,b.com",u@a.com,p1,\n,,note,Nota,texto,,0,,,,\n,,card,Visa,,,0,,,,\n,,login,App,,,0,androidapp://x,u,p2,\n',
    );
    expect(lido).toMatchObject({
      format: "bitwarden",
      entradas: [
        { origin: "https://a.com", password: "p1", nota: "pin: 1" },
        { origin: "https://b.com", password: "p1" },
      ],
    });
    // What is left out says where and why, never what was in it.
    expect(lido.ok && lido.skipped).toEqual([
      { line: 3, reason: "secureNote" },
      { line: 4, reason: "card" },
      { line: 5, reason: "app" },
    ]);
  });

  it("reads the semicolons and Windows-1252 of an Excel save", () => {
    // "senhã" with ã as the single byte 0xE3.
    const bytes = Uint8Array.from("url;username;password\nb.com;e@b.com;senh\u00e3\n", (letra) =>
      letra.charCodeAt(0),
    );
    expect(lerFicheiro(bytes)).toMatchObject({
      format: "other",
      entradas: [{ origin: "https://b.com", password: "senh\u00e3" }],
    });
  });

  it.each([
    ["", "empty"],
    ["PK\u0003\u0004", "zip"],
    ['{"items":[]}', "json"],
    ["a,b\n1,2\n", "format"],
    ['url,username,password\nb.com,u,"pw\n', "cut"],
  ])("refuses %j as %s", (texto, reason) => {
    expect(de(texto)).toEqual({ ok: false, reason });
  });
});

describe("what does not come in whole", () => {
  it("lists the addresses of a Bitwarden entry that did not fit", () => {
    const sites = ["a", "b", "c", "d", "e", "f"].map((x) => `https://${x}.test`).join(",");
    const lido = de(
      `folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n,,login,x,,,0,"${sites}",ana,pw,\n`,
    );
    if (!lido.ok) throw new Error("not read");
    expect(lido.entradas).toHaveLength(5);
    expect(lido.skipped).toEqual([{ line: 2, reason: "extraSites" }]);
  });

  it("leaves out a line that would be read cut or glued to the next, and says why", () => {
    const lido = de(
      [
        "name,url,username,password",
        "x,https://a.test,ana,abc,def",
        'y,https://b.test,rui,"ab"cd',
        'z,https://c.test,eva,"ok"',
        'w,https://d.test,bia,"um',
        'v,https://e.test,ze,dois"x',
        'k,https://f.test,ivo,"tres',
        'j,https://g.test,gil,quatro"',
        "",
      ].join("\n"),
    );
    if (!lido.ok) throw new Error("not read");
    expect(lido.entradas.map((entrada) => entrada.tipo === "login" && entrada.password)).toEqual([
      "ok",
    ]);
    expect(lido.skipped).toEqual([
      { line: 2, reason: "extraColumns" },
      { line: 3, reason: "brokenQuotes" },
      { line: 5, reason: "brokenQuotes" },
      { line: 7, reason: "brokenQuotes" },
    ]);
  });

  it("leaves out a line whose address is not a website, and brings the others", () => {
    const lido = de(
      [
        "name,url,username,password",
        "a,https://loja.pt/entrar,ana,pw1",
        "b,isto não é um site,ana,pw2",
        "c,ftp://ftp.loja.pt,ana,pw3",
        "d,*,ana,pw4",
        "e,maria@gmail.com,ana,pw5",
        "f,Netflix,ana,pw6",
        "g,192.168.1.1,ana,pw7",
        "h,localhost:3000,ana,pw8",
        "",
      ].join("\n"),
    );
    if (!lido.ok) throw new Error("not read");
    expect(lido.entradas.map((entrada) => entrada.tipo === "login" && entrada.origin)).toEqual([
      "https://loja.pt",
      "https://192.168.1.1",
      "https://localhost:3000",
    ]);
    expect(lido.skipped).toEqual([
      { line: 3, reason: "noSite" },
      { line: 4, reason: "app" },
      { line: 5, reason: "noSite" },
      { line: 6, reason: "noSite" },
      { line: 7, reason: "noSite" },
    ]);
    // A comma glued a name of the local network to the address before it: both still come in.
    const colado = de(
      'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n,,login,x,,,0,"loja.pt,localhost",ana,pw,\n',
    );
    expect(colado).toMatchObject({
      entradas: [{ origin: "https://loja.pt" }, { origin: "https://localhost" }],
    });
  });

  it("never shows a password that quotes joined to the user or the address", () => {
    const lido = de(
      [
        "url,username,password,note",
        'https://a.test,"ana,Segredo1-Teste",nota',
        '"https://b.test,rui",Segredo2-Teste,nota',
        "https://c.test,eva,Segredo3-Teste",
        "",
      ].join("\n"),
    );
    if (!lido.ok) throw new Error("not read");
    expect(lido.skipped).toEqual([
      { line: 2, reason: "brokenQuotes" },
      { line: 3, reason: "brokenQuotes" },
    ]);
    expect(lido.entradas).toHaveLength(1);
  });

  it("never shows as a user or a name what broken quotes swallowed", () => {
    const lido = de(
      [
        "name,url,username,password,totp",
        'a,https://a.test,"maria,Segredo1-Teste',
        'b,https://b.test,rui",Segredo2-Teste',
        '"c,https://c.test,eva,Segredo3-Teste',
        'd",https://d.test,bia,Segredo4-Teste,JBSWY3DPEHPK3PXP',
        "",
      ].join("\n"),
    );
    if (!lido.ok) throw new Error("not read");
    expect(lido.skipped).toEqual([{ line: 2, reason: "brokenQuotes" }]);
    const aVista = lido.entradas.map((entrada) =>
      entrada.tipo === "login"
        ? entrada.username
        : entrada.tipo === "item"
          ? entrada.label
          : entrada.key,
    );
    expect(aVista).toEqual(["bia", "d.test (bia)"]);
  });
});

describe("a big file", () => {
  // Counted, not timed: without an index every entry reads every account saved so far.
  it("compares each account without reading all the others", () => {
    const quantas = 2_000;
    let leituras = 0;
    const entradas = Array.from({ length: quantas }, (_, i) => ({
      tipo: "login" as const,
      key: `${i}`,
      origin: `https://s${i}.test`,
      username: "u",
      password: "p",
    }));
    const logins = entradas.map((entrada) => ({
      id: entrada.key,
      get origin() {
        leituras++;
        return entrada.origin;
      },
      username: "u",
      password: "p",
      createdAt: 1,
      updatedAt: 1,
    }));
    const cofre = { logins, nunca: [], cartoes: [] } as unknown as CofreGuardado;
    let n = 0;
    const junta = juntarEntradas(cofre, entradas, new Map(), 1, "", () => `id${n++}`);
    expect(junta.ok && junta.comparacao.equal).toBe(quantas);
    expect(leituras).toBeLessThan(quantas * 10);
  });
});
