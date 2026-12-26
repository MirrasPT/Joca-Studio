// Joca Studio — palavras-passe exportadas noutro sítio, em CSV, lidas pelo cabeçalho. Formatos confirmados a
// 2026-12-23 no escritor de CSV do Chromium, no `LoginExport.sys.mjs` do Firefox e nas ajudas da Apple e do
// Bitwarden (o CSV dele só traz logins e notas). Nada daqui vai para um registo nem para um erro.
import type {
  JocaCofreEntradaImportada,
  JocaVaultImportSkipReason,
  JocaVaultImportUnreadableReason,
} from "@t3tools/contracts";

import { lerSegredoTotp } from "../itens.ts";
import { origemDeSite } from "../logins.ts";

export const MAX_FICHEIRO = 4_000_000;
const MAX_CAMPO = 4096;
const MAX_NOTA = 10_000;
/** A Bitwarden entry may list several addresses. */
const MAX_SITES = 5;

export type Formato = "chrome" | "firefox" | "safari" | "bitwarden" | "other";

export type FicheiroLido =
  | { readonly ok: false; readonly reason: JocaVaultImportUnreadableReason }
  | {
      readonly ok: true;
      readonly format: Formato;
      readonly entradas: ReadonlyArray<JocaCofreEntradaImportada>;
      readonly skipped: ReadonlyArray<{
        readonly line: number;
        readonly reason: JocaVaultImportSkipReason;
      }>;
    };

/**
 * CSV com aspas (RFC 4180): separadores e mudanças de linha dentro de aspas ficam no campo. `numero` é a
 * linha do ficheiro onde o registo começa. `cortado`: há umas aspas que nunca fecham. `estragada`: há
 * texto a seguir a umas aspas que fecharam, e o que se leu não é o que lá estava.
 */
export const lerCsv = (texto: string, separador = ",") => {
  const linhas: Array<{
    readonly numero: number;
    readonly campos: Array<string>;
    readonly estragada?: true;
  }> = [];
  let estragada = false;
  let campos: Array<string> = [];
  let campo = "";
  let aspas = false;
  let numero = 1;
  let comecou = 1;
  const fonte = texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto;
  const fechar = () => {
    campos.push(campo);
    campo = "";
    if (campos.some((valor) => valor.trim() !== "")) {
      linhas.push({ numero: comecou, campos, ...(estragada ? { estragada } : {}) });
    }
    campos = [];
    estragada = false;
  };
  for (let i = 0; i < fonte.length; i++) {
    const c = fonte[i]!;
    const quebra = c === "\n" || (c === "\r" && fonte[i + 1] !== "\n");
    if (quebra) numero++;
    if (aspas) {
      if (c === '"' && fonte[i + 1] === '"') {
        campo += '"';
        i++;
      } else if (c === '"') {
        aspas = false;
        const depois = fonte[i + 1];
        if (depois !== undefined && depois !== separador && depois !== "\n" && depois !== "\r") {
          estragada = true;
        }
      } else campo += c;
    } else if (c === '"' && campo === "") aspas = true;
    else if (c === separador) {
      campos.push(campo);
      campo = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && fonte[i + 1] === "\n") {
        i++;
        numero++;
      }
      fechar();
      comecou = numero;
    } else campo += c;
  }
  if (campo !== "" || campos.length > 0) fechar();
  return { linhas, cortado: aspas };
};

/** Excel com a região portuguesa grava com `;`. */
const separadorDe = (texto: string) => {
  const cabecalho = texto.slice(0, texto.search(/[\r\n]|$/));
  const contar = (s: string) => cabecalho.split(s).length - 1;
  return [";", "\t"].reduce((melhor, s) => (contar(s) > contar(melhor) ? s : melhor), ",");
};

/** UTF-8, UTF-16 com marca, ou o Windows-1252 de um CSV gravado pelo Excel. */
const descodificar = (bytes: Uint8Array): string => {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
};

const normalizar = (nome: string) =>
  nome
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");

// Por ordem de preferência: o primeiro cabeçalho que existir ganha.
const COLUNAS_URL = ["url", "loginuri", "website", "uri", "loginurl", "origin"];
const COLUNAS_UTILIZADOR = ["username", "loginusername", "login", "user", "email", "username2"];
const COLUNAS_PASSWORD = ["password", "loginpassword"];
const COLUNAS_NOTA = ["note", "notes", "comments", "extra"];
const COLUNAS_CODIGO = ["logintotp", "otpauth", "totp", "otpsecret"];
const COLUNAS_NOME = ["name", "title", "account"];

const formatoDe = (cabecalho: ReadonlyArray<string>): Formato => {
  const tem = (nome: string) => cabecalho.includes(nome);
  if (tem("loginuri") && tem("loginpassword")) return "bitwarden";
  if (tem("formactionorigin") || tem("httprealm")) return "firefox";
  if (tem("title") && tem("otpauth")) return "safari";
  const doChrome = ["name", "url", "username", "password", "note"];
  return tem("name") && tem("url") && cabecalho.every((nome) => doChrome.includes(nome))
    ? "chrome"
    : "other";
};

/** Bitwarden junta vários endereços com vírgulas; uma vírgula também pode fazer parte de um só. */
const enderecosDe = (valor: string) =>
  valor
    .split(",")
    .reduce<Array<string>>((todos, parte) => {
      const novo = /^\s*([a-z][a-z0-9+.-]*:\/\/|[\w-]+(\.[\w-]+)*\.[a-z]{2,}(?=[/:?]|\s*$))/i;
      if (todos.length === 0 || novo.test(parte)) todos.push(parte);
      else todos[todos.length - 1] += `,${parte}`;
      return todos;
    }, [])
    // What is glued and is not a site may still hold one: «loja.pt,localhost».
    .flatMap((endereco) => (origemDeSite(endereco) === null ? endereco.split(",") : [endereco]));

const TIPOS_SEM_LOGIN: Readonly<Record<string, JocaVaultImportSkipReason>> = {
  note: "secureNote",
  securenote: "secureNote",
  card: "card",
  creditcard: "card",
  identity: "identity",
};

export const lerFicheiro = (bytes: Uint8Array): FicheiroLido => {
  if (bytes.length > MAX_FICHEIRO) return { ok: false, reason: "tooBig" };
  // O Safari exporta um ZIP com o CSV dentro.
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3) return { ok: false, reason: "zip" };
  const texto = descodificar(bytes).replace(/^\uFEFF/, "");
  if (texto.trim() === "") return { ok: false, reason: "empty" };
  if (/^\s*[{[]/.test(texto)) return { ok: false, reason: "json" };
  if (texto.includes("\u0000")) return { ok: false, reason: "format" };
  const separador = separadorDe(texto);
  const { linhas, cortado } = lerCsv(texto, separador);
  const [primeira, ...dados] = linhas;
  if (primeira === undefined) return { ok: false, reason: "empty" };
  const cabecalho = primeira.campos.map(normalizar);
  const coluna = (nomes: ReadonlyArray<string>) =>
    nomes.map((nome) => cabecalho.indexOf(nome)).find((i) => i !== -1) ?? -1;
  const colUrl = coluna(COLUNAS_URL);
  const colPassword = coluna(COLUNAS_PASSWORD);
  if (colUrl === -1 || colPassword === -1) return { ok: false, reason: "format" };
  if (cortado) return { ok: false, reason: "cut" };

  const format = formatoDe(cabecalho);
  // Proton e Dashlane têm email e utilizador: vale o primeiro que vier preenchido.
  const colsUtilizador = COLUNAS_UTILIZADOR.map((nome) => cabecalho.indexOf(nome)).filter(
    (i) => i !== -1,
  );
  const colNota = coluna(COLUNAS_NOTA);
  const colCodigo = coluna(COLUNAS_CODIGO);
  const colNome = coluna(COLUNAS_NOME);
  const colTipo = coluna(["type"]);
  const colCampos = coluna(["fields"]);
  const colCartao = coluna(["cardnumber"]);

  const entradas: Array<JocaCofreEntradaImportada> = [];
  const skipped: Array<{ line: number; reason: JocaVaultImportSkipReason }> = [];
  for (const { campos, numero: line, estragada } of dados) {
    const saltar = (reason: JocaVaultImportSkipReason) => void skipped.push({ line, reason });
    const de = (i: number) => (i === -1 ? "" : (campos[i] ?? ""));
    if (estragada) {
      saltar("brokenQuotes");
      continue;
    }
    // Mais colunas do que o cabeçalho: uma vírgula sem aspas partiu um valor em dois.
    if (
      campos.length > cabecalho.length ||
      campos.some((valor, i) => cabecalho[i] === "" && valor !== "")
    ) {
      saltar("extraColumns");
      continue;
    }
    const tipo = normalizar(de(colTipo));
    if (tipo === "folder") continue;
    const semLogin = TIPOS_SEM_LOGIN[tipo];
    if (semLogin !== undefined) {
      saltar(semLogin);
      continue;
    }
    const password = de(colPassword);
    const username = colsUtilizador.map((i) => de(i).trim()).find((valor) => valor !== "") ?? "";
    // Colunas a menos e o separador dentro de um valor à vista: as aspas juntaram-lhe os seguintes.
    if (
      campos.length < cabecalho.length &&
      (username.includes(separador) || de(colUrl).includes(separador))
    ) {
      saltar("brokenQuotes");
      continue;
    }
    // Nem uma palavra-passe nem um utilizador têm mudanças de linha: são umas aspas que engoliram o
    // que vinha a seguir, e o utilizador fica à vista.
    if (/[\r\n]/.test(password) || /[\r\n]/.test(username)) {
      saltar("brokenQuotes");
      continue;
    }
    const codigo = de(colCodigo).trim();
    if (password === "" && codigo === "" && de(colCartao).trim() !== "") {
      saltar("card");
      continue;
    }
    const enderecos = format === "bitwarden" ? enderecosDe(de(colUrl)) : [de(colUrl)];
    const todos = [...new Set(enderecos.map(origemDeSite).filter((origem) => origem !== null))];
    const sites = todos.slice(0, MAX_SITES);
    if (sites.length === 0) {
      saltar(/^\s*(?!https?:)[a-z][a-z0-9+.-]*:\/\//i.test(de(colUrl)) ? "app" : "noSite");
      continue;
    }
    if (password.length > MAX_CAMPO || username.length > MAX_CAMPO) {
      saltar("tooLong");
      continue;
    }
    if (password === "" && codigo === "") {
      saltar("noPassword");
      continue;
    }
    if (todos.length > MAX_SITES) saltar("extraSites");
    // Os campos extra do Bitwarden não têm sítio próprio: seguem na nota, para não se perderem.
    let nota = [de(colNota), de(colCampos)].filter((parte) => parte.trim() !== "").join("\n");
    if (nota.length > MAX_NOTA) {
      saltar("noteTooLong");
      nota = "";
    }
    if (password !== "") {
      sites.forEach((origin, i) =>
        entradas.push({
          tipo: "login",
          key: `${line}:${i}`,
          origin,
          username,
          password,
          ...(nota === "" ? {} : { nota }),
        }),
      );
    }
    if (codigo !== "") {
      const totp = lerSegredoTotp(codigo);
      if (totp === null) saltar(password === "" ? "noPassword" : "code");
      else {
        // O nome também fica à vista: com mudanças de linha, pode trazer o que as aspas engoliram.
        const dado = de(colNome).trim();
        const nome = /[\r\n]/.test(dado) || dado === "" ? new URL(sites[0]!).hostname : dado;
        entradas.push({
          tipo: "item",
          key: `${line}:totp`,
          kind: "totp",
          label: (username === "" ? nome : `${nome} (${username})`).slice(0, 80),
          sites,
          totp,
        });
      }
    }
  }
  return { ok: true, format, entradas, skipped };
};

type Importada = JocaCofreEntradaImportada;

/** The same account, or the same code: what a file may repeat. */
const chaveDaRepeticao = (entrada: Importada) =>
  entrada.tipo === "login"
    ? JSON.stringify([entrada.tipo, entrada.origin, entrada.username])
    : entrada.tipo === "item"
      ? JSON.stringify([entrada.kind, entrada.label.toLowerCase(), [...entrada.sites].sort()])
      : entrada.key;
const chaveDoConteudo = (entrada: Importada) =>
  entrada.tipo === "login"
    ? JSON.stringify([entrada.password, entrada.nota ?? ""])
    : entrada.tipo === "item"
      ? JSON.stringify(entrada.totp ?? entrada.valor ?? entrada.dados)
      : entrada.key;

/**
 * An account on several lines of a file counts once, with its last line. The others (identical ones
 * are one) come back only when the owner keeps them all, under the choice named `key`.
 */
export const separarRepetidas = (entradas: ReadonlyArray<Importada>) => {
  const grupos = new Map<string, Map<string, Importada>>();
  for (const entrada of entradas) {
    const chave = chaveDaRepeticao(entrada);
    const grupo = grupos.get(chave) ?? new Map<string, Importada>();
    const conteudo = chaveDoConteudo(entrada);
    // Taken out and put back, so that the order is that of the last time each one showed up.
    grupo.delete(conteudo);
    grupo.set(conteudo, entrada);
    grupos.set(chave, grupo);
  }
  const contam: Array<Importada> = [];
  const repetidas: Array<{
    readonly key: string;
    readonly ultima: Importada;
    readonly outras: ReadonlyArray<Importada>;
  }> = [];
  for (const grupo of grupos.values()) {
    const linhas = [...grupo.values()];
    const ultima = linhas.pop()!;
    contam.push(ultima);
    if (linhas.length > 0) {
      repetidas.push({ key: `repeated:${ultima.key}`, ultima, outras: linhas });
    }
  }
  return { contam, repetidas };
};
