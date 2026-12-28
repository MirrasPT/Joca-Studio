/** The packages of a project with many, as npm, pnpm, yarn and bun find them. */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- One synchronous look at the project per command, inside a pure read.
import * as NodeFS from "node:fs";

import { gastar, lembrar } from "../permissoes/orcamento.ts";
import { umaEscrita } from "./pasta.ts";

const MAX_ACIMA = 12;
const MAX_PACOTES = 200;
const MAX_FUNDO = 3;
const MAX_TEXTO = 1_000_000;

const ler = (caminho: string): string | null => {
  gastar();
  try {
    const visto = NodeFS.statSync(caminho);
    return visto.isFile() && visto.size <= MAX_TEXTO ? NodeFS.readFileSync(caminho, "utf8") : null;
  } catch {
    return null;
  }
};

const manifesto = (pasta: string): Record<string, unknown> | null => {
  const lido = ler(`${pasta}/package.json`);
  if (lido === null) return null;
  try {
    const valor: unknown = JSON.parse(lido);
    return typeof valor === "object" && valor !== null ? (valor as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** This folder and those above it, nearest first. */
export const acimaDe = (pasta: string): ReadonlyArray<string> => {
  const todas = [umaEscrita(pasta).replace(/(?<=[^:/])\/+$/u, "")];
  while (todas.length < MAX_ACIMA) {
    const cima = todas.at(-1)!.replace(/\/[^/]+$/u, "");
    if (cima === todas.at(-1) || cima === "" || /^[a-z]:$/iu.test(cima)) break;
    todas.push(cima);
  }
  return todas;
};

/** The folder with all packages, and the patterns they are under. */
const raizDe = (pasta: string): { raiz: string; padroes: ReadonlyArray<string> } | null => {
  for (const raiz of acimaDe(pasta)) {
    const deles = ler(`${raiz}/pnpm-workspace.yaml`);
    if (deles !== null) {
      const lista = /^packages:[^\S\n]*(.*(?:\n(?:[ \t]*-.*|[ \t]*#.*|[ \t]*))*)/mu.exec(
        deles,
      )?.[1];
      const padroes = [
        ...(lista ?? "").matchAll(/(?:^|\n)[ \t]*-[ \t]+["']?([^"'\s#]+)|["']([^"',\]]+)["']/gu),
      ].map(([, um, dois]) => (um ?? dois)!);
      return { raiz, padroes };
    }
    const { workspaces } = manifesto(raiz) ?? {};
    const lista = Array.isArray(workspaces)
      ? workspaces
      : (workspaces as { readonly packages?: unknown } | undefined)?.packages;
    if (Array.isArray(lista)) {
      return { raiz, padroes: lista.filter((um): um is string => typeof um === "string") };
    }
  }
  return null;
};

const pastasEm = (pasta: string): ReadonlyArray<string> => {
  gastar();
  try {
    return NodeFS.readdirSync(pasta, { withFileTypes: true }).flatMap((uma) =>
      uma.name === "node_modules" || uma.name === ".git" || uma.isFile()
        ? []
        : [`${pasta}/${uma.name}`],
    );
  } catch {
    return [];
  }
};

/** Every folder a pattern may name: what it leaves out is only known to the package manager. */
const abrir = (raiz: string, padrao: string): ReadonlyArray<string> => {
  let pastas: ReadonlyArray<string> = [raiz];
  for (const parte of padrao.split(/[\\/]/u)) {
    if (parte === "" || parte === ".") continue;
    if (parte === "**") {
      const todas = [...pastas];
      let nivel = pastas;
      for (let fundo = 0; fundo < MAX_FUNDO && todas.length < MAX_PACOTES * 5; fundo += 1) {
        nivel = nivel.flatMap(pastasEm);
        todas.push(...nivel);
      }
      pastas = todas;
    } else if (/[*?[{]/u.test(parte)) pastas = pastas.flatMap(pastasEm);
    else pastas = pastas.map((uma) => `${uma}/${parte}`);
  }
  return pastas;
};

interface Pacotes {
  readonly raiz: string;
  readonly todos: ReadonlyArray<{ readonly pasta: string; readonly nome: string }>;
}

/** `null` when the folder is in no such project, or there are too many to look at. */
const pacotesDe = (pasta: string): Pacotes | null =>
  lembrar(`pacotes ${pasta}`, () => {
    const achada = raizDe(pasta);
    if (achada === null) return null;
    const { raiz, padroes } = achada;
    const pastas = new Set([
      raiz,
      ...padroes.filter((um) => !um.startsWith("!")).flatMap((um) => abrir(raiz, um)),
    ]);
    const todos: Array<{ pasta: string; nome: string }> = [];
    for (const uma of pastas) {
      const dele = manifesto(uma);
      if (dele === null) continue;
      todos.push({ pasta: uma, nome: typeof dele.name === "string" ? dele.name : "" });
      if (todos.length > MAX_PACOTES) return null;
    }
    return { raiz, todos };
  });

const comoPadrao = (escrito: string) =>
  new RegExp(
    `^${escrito
      .replace(/[.+^${}()|[\]\\]/gu, "\\$&")
      .replaceAll("**", "*")
      .replaceAll("*", ".*")}$`,
    "iu",
  );

/**
 * The folders of the packages that `quais` picks from `pasta`. A selector this does not read, as
 * `...[origin/main]`, picks all. `null` when they cannot be told.
 */
export const pacotesEscolhidos = (
  pasta: string,
  quais: ReadonlyArray<string>,
  naRaiz: boolean,
): ReadonlyArray<string> | null => {
  const achados = pacotesDe(pasta);
  if (achados === null) return null;
  const { raiz, todos } = achados;
  const escolhidos = new Set(naRaiz ? [raiz] : []);
  for (const qual of quais) {
    const limpo = qual.replace(/^\{(.*)\}$/u, "./$1").replace(/(?<=.)\/+$/u, "");
    const simples = limpo !== "*" && /^[\w@./*-]+$/u.test(limpo) && !limpo.includes("...");
    const caminho = limpo.replace(/^\.\//u, "");
    const padrao = comoPadrao(caminho);
    for (const { pasta: dele, nome } of todos) {
      const daqui = [raiz, pasta].flatMap((uma) =>
        dele.startsWith(`${uma}/`) ? [dele.slice(uma.length + 1)] : dele === uma ? ["."] : [],
      );
      if (
        !simples ||
        padrao.test(nome) ||
        padrao.test(nome.replace(/^@[^/]+\//u, "")) ||
        dele === limpo ||
        daqui.some((um) => padrao.test(um) || um.startsWith(`${caminho}/`))
      ) {
        escolhidos.add(dele);
      }
    }
  }
  return escolhidos.size === 0 ? null : [...escolhidos];
};
