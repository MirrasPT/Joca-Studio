// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous digest inside a pure helper.
import * as NodeCrypto from "node:crypto";

import type { Corrida } from "../comandos/ler.ts";

/** Who gets the message. */
const QUEM = new Set(
  "to cc bcc recipient recipients torecipients ccrecipients bccrecipients chatid channel channelid phone phonenumber".split(
    " ",
  ),
);
/** What the message says, or how it is sent: whatever is written there changes nobody. */
const RESTO = new Set(
  "subject title body text html htmlbody textbody plaintext content message snippet description caption from fromname sender signature format contenttype mimetype importance priority draftid messageid threadid inreplyto references account accountid userid attachments attachment files file images image filename url link parsemode disablenotification ishtml html".split(
    " ",
  ),
);
const GRUPOS = new Set([
  "message",
  "email",
  "mail",
  "headers",
  "payload",
  "input",
  "params",
  "data",
]);
const ENDERECO = /^[a-z0-9._%+'-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

const normalizarEndereco = (endereco: string): string => endereco.toLowerCase().replace(/\s+/g, "");

/** Addresses are never kept as written, only this. */
export const hashDoEndereco = (endereco: string): string =>
  NodeCrypto.createHash("sha256").update(normalizarEndereco(endereco)).digest("hex");

/** Every address in a field, or null when part of it is not one address and nothing else. */
const doTexto = (texto: string): ReadonlyArray<string> | null => {
  if (!texto.includes("@")) {
    const simples = normalizarEndereco(texto);
    return /^[\w#+:.-]+$/.test(simples) ? [simples] : null;
  }
  if (/[\r\n]/.test(texto)) return null;
  // Quoted names may hold a comma (`"Silva, Ana" <ana@exemplo.pt>`).
  const partes = texto.match(/(?:"[^"]*"|[^",;])+/g) ?? [];
  const lidos = partes
    .filter((parte) => parte.trim() !== "")
    .map((parte) => {
      const comNome = /^\s*(?:"[^"]*"|[^"<>@]*)\s*<([^<>\s]+)>\s*$/.exec(parte)?.[1];
      const endereco = (comNome ?? parte).trim().toLowerCase();
      return ENDERECO.test(endereco) ? endereco : null;
    });
  return lidos.length === 0 || lidos.includes(null) ? null : (lidos as ReadonlyArray<string>);
};

const doValor = (valor: unknown): ReadonlyArray<string> | null => {
  if (typeof valor === "string") return valor.trim() === "" ? [] : doTexto(valor);
  if (typeof valor === "number") return [String(valor)];
  if (Array.isArray(valor)) {
    const listas = valor.map(doValor);
    return listas.some((lista) => lista === null) ? null : listas.flatMap((lista) => lista ?? []);
  }
  if (typeof valor === "object" && valor !== null) {
    const objeto = valor as Record<string, unknown>;
    const endereco = objeto.email ?? objeto.address ?? objeto.emailAddress ?? objeto.id;
    return endereco === undefined ? null : doValor(endereco);
  }
  return valor === undefined || valor === null ? [] : null;
};

const vazio = (valor: unknown): boolean =>
  valor === undefined ||
  valor === null ||
  valor === false ||
  valor === "" ||
  (Array.isArray(valor) && valor.length === 0);

/** An unknown field that names nobody: a number, a switch, a word without an address. */
const semNinguem = (campo: string, valor: unknown): boolean =>
  vazio(valor) ||
  (!/reply|forward|recip|address|attend|user|contact|member|group|list|raw|mime|header|bcc|^cc|to$|^to|invite|participant|para|destin/.test(
    campo,
  ) &&
    !/@/.test(JSON.stringify(valor) ?? "@"));

const doObjeto = (objeto: Record<string, unknown>, nivel: number): ReadonlyArray<string> | null => {
  const todos: Array<string> = [];
  for (const [nome, valor] of Object.entries(objeto)) {
    const campo = nome.toLowerCase().replace(/[^a-z0-9]/g, "");
    let lidos: ReadonlyArray<string> | null = [];
    if (QUEM.has(campo)) lidos = doValor(valor);
    else if (
      GRUPOS.has(campo) &&
      typeof valor === "object" &&
      valor !== null &&
      !Array.isArray(valor)
    ) {
      lidos = nivel > 3 ? null : doObjeto(valor as Record<string, unknown>, nivel + 1);
    } else if (RESTO.has(campo)) {
      // A line break in the subject can add a hidden copy.
      if (campo === "subject" && typeof valor === "string" && /[\r\n]/.test(valor)) lidos = null;
    } else if (!semNinguem(campo, valor)) lidos = null;
    if (lidos === null) return null;
    todos.push(...lidos);
  }
  return todos;
};

/**
 * Who a sending tool's arguments name; null when nobody can be read, or not everyone for certain.
 * A field this does not know, with an address in it, may be one more person.
 */
export const lerDestinatarios = (argumentos: unknown): ReadonlyArray<string> | null => {
  if (typeof argumentos !== "object" || argumentos === null || Array.isArray(argumentos))
    return null;
  const todos = doObjeto(argumentos as Record<string, unknown>, 0);
  return todos === null || todos.length === 0 ? null : [...new Set(todos)];
};

const DO_EMAIL =
  /^(?:subject|body|body-file|message-id|thread-id|from|format|sanitize|attach|attachment|account|smtpserver|port|priority|encoding|attachments)$/;
const SEM_VALOR = /^(?:html|bodyashtml|usessl|verbose|quiet)$/;

/**
 * Who one sending command names. Only its options count, never what the text of the email says; an
 * option nobody knows, or one the shell fills in, may be one more person.
 */
export const lerDestinatariosDoComando = ({
  args,
}: Pick<Corrida, "args">): ReadonlyArray<string> | null => {
  const todos: Array<string> = [];
  // Outside quotes, what a variable holds can become more options.
  if (args.some(({ parte }) => parte)) return null;
  // A reply also goes to whoever is in the conversation, and nobody said who that is.
  if (args.some(({ texto }) => /^\+reply/i.test(texto))) return null;
  for (let indice = 0; indice < args.length; indice += 1) {
    const { texto } = args[indice]!;
    if (!texto.startsWith("-")) continue;
    const [, escrita = "", colado] = /^--?([\w-]+)(?:=([\s\S]*))?$/.exec(texto) ?? [];
    const opcao = escrita.toLowerCase();
    if (SEM_VALOR.test(opcao)) continue;
    const valor = colado === undefined ? args[(indice += 1)] : { ...args[indice]!, texto: colado };
    if (/^(?:to|cc|bcc)$/.test(opcao)) {
      if (valor === undefined || valor.dinamica || !valor.texto.includes("@")) return null;
      const lidos = doTexto(valor.texto);
      if (lidos === null) return null;
      todos.push(...lidos);
    } else if (opcao === "subject" && /[\r\n]/.test(valor?.texto ?? "")) return null;
    else if (opcao !== "a" && !DO_EMAIL.test(opcao)) return null;
  }
  return todos.length === 0 ? null : [...new Set(todos)];
};
