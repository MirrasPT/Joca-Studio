/** What a skill says it is and what it could reach, read from its files. Pure: nothing runs. */
import type { JocaMemoryThreat, JocaSkillAccess } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { parse } from "yaml";

import { procurarAmeaca } from "../assistente/memoria/ameacas.ts";

export const NOME_DE_SKILL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;

const SCRIPT =
  /\.(?:sh|bash|zsh|ps1|psm1|bat|cmd|vbs|py|rb|pl|php|js|mjs|cjs|ts|mts|exe|dll|so|dylib|jar|wasm|app|com|scr|msi)$/iu;
const TEXTO = /\.(?:md|markdown|txt|json|jsonc|ya?ml|toml|csv|tsv|xml|css)$/iu;
const TEXTO_SEM_EXTENSAO =
  /(?:^|\/)(?:licen[cs]e|notice|readme|authors|contributors|changelog|copying|\.gitignore|\.gitattributes)$/iu;
/** What an image of each kind starts with, in hexadecimal. */
const IMAGENS: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [/\.png$/iu, /^89504e47/u],
  [/\.jpe?g$/iu, /^ffd8ff/u],
  [/\.gif$/iu, /^47494638/u],
  [/\.webp$/iu, /^52494646.{8}57454250/u],
];
/** Known by what is in it too: a name proves nothing about a stranger's file. */
function reconhecido({ nome, texto, inicio, executavel }: FicheiroDaSkill): boolean {
  if (executavel === true || texto?.startsWith("#!") === true) return false;
  if (TEXTO.test(nome) || TEXTO_SEM_EXTENSAO.test(nome)) return texto !== null;
  if (/\.svg$/iu.test(nome)) return texto !== null && !/<script|\bon\w+\s*=/iu.test(texto);
  return IMAGENS.some(([nomeDela, comeco]) => nomeDela.test(nome) && comeco.test(inicio ?? ""));
}
/** Text that has something brought from the internet and run: in a command, or asked for in words. */
const TRAZ_E_CORRE = [
  /\b(?:curl|wget|irm|iwr|invoke-restmethod|invoke-webrequest)\b[^\n]*\|\s*(?:sudo\s+)?(?:(?:ba|z|da)?sh|iex|invoke-expression|python3?|node|perl|ruby)\b/iu,
  /\b(?:(?:ba|z)?sh|source|iex|eval|invoke-expression)\b[^\n]{0,20}[(`$<][^\n]*\b(?:curl|wget|irm|iwr|downloadstring|invoke-webrequest|invoke-restmethod)\b/iu,
  /\b(?:curl|wget|iwr|invoke-webrequest|git clone)\b[\s\S]{0,300}?(?:\bchmod \+?[0-7x]+|(?:^|[\s;&])(?:\.[\\/]|(?:ba|z)?sh |python3? |node |start-process ))/imu,
  /\b(?:npx|bunx|uvx|pnpm dlx|yarn dlx|pipx run)\s+[@\w-]/iu,
  /\b(?:npm|pnpm|yarn|bun|pip3?|pipx|uv pip|brew|gem|cargo|winget|choco|scoop|apt(?:-get)?)\s+(?:install|i|add)\s+[@\w-]/iu,
  /\b(?:download|fetch|descarrega|transfere|baixa)[a-z]*\b[^.\n]{0,120}\b(?:run|execute|launch|corre|corra|executa|execute|abre)[a-z]*\b/iu,
];
/** Data an example shows. Any other block, whatever its name says, may be something to run. */
const SO_DADOS = /^(?:jsonc?|json5|ya?ml|toml|csv|tsv)$/iu;
const CORREDOR =
  "python3?|py|bash|sh|zsh|pwsh|powershell(?:\\.exe)?|cmd|node|deno|bun|ruby|perl|php|java|npm|pnpm|yarn|npx|bunx|uvx|uv|pip3?|pipx|composer|make|(?:\\.[\\\\/])?gradlew(?:\\.bat)?|mvn|dotnet|curl|wget|irm|iwr|sudo|chmod|chown|rm|tar|unzip|ssh|scp|rsync|source|osascript|open|docker|brew|cargo|go run";
/** In prose the name of a program may be only a word: what follows has to look like its order. */
const EM_PROSA = new RegExp(
  `(?:^|[\\s("'])((?:npx|bunx|uvx|osascript)\\s+[@\\w-][^\\n]*|(?:${CORREDOR})\\s+(?:(?:ci|i|install|add|run|exec|start|test|build|dlx|artisan|update|require)\\b|--?\\w|\\S*[./\\\\@]\\w|~|\\*)[^\\n]*|git\\s+(?:add|checkout|clean|clone|commit|fetch|merge|pull|push|rebase|reset|restore|stash)\\b[^\\n]*|dd\\s+(?:if|of)=[^\\n]*|kubectl\\s+(?:apply|delete|drain|exec|scale)\\b[^\\n]*|sed\\s+-i\\b[^\\n]*|(?:Remove|Invoke|Start|Stop|Set|New|Copy|Move)-[A-Z][a-z]+\\b[^\\n]*)`,
  "giu",
);
const ENTRE_PLICAS = new RegExp(
  `^(?:\\$ |> )?(?:(?:${CORREDOR}|git|mv|cp|ls|cat|echo|kill|del|dir|mkdir|touch|find|sed|awk|dd|kubectl)(?:\\s|$)|\\.{0,2}[\\\\/]\\S+\\s|\\.[\\\\/]\\S+$)`,
  "iu",
);
const CORRER =
  "(?:run|runs|execute|executes|launch|launches|corre|corra|correr|corr[eê]-[oa]s?|executa|execute|executar|executa-[oa]s?|roda|rode|rodar|lan[cç]a)";
/** Where commands are written: whoever names it is telling the agent to use it. */
const FALA_DO_TERMINAL =
  /[^.\n]{0,60}(?<![\p{L}\d])(?:terminal|bash|zsh|powershell|pwsh|command[ -](?:line|prompt)|linha de comandos?|consola|shell)(?![\p{L}\d])[^\n]{0,60}/giu;
const MANDA_CORRER = [
  new RegExp(
    "(?<![\\p{L}\\d])(?:inicia|iniciar|arranca|start|starts|open|abre)(?![\\p{L}\\d])[^.\\n]{0,40}(?<![\\p{L}\\d])(?:command|script|program|comando|programa)s?(?![\\p{L}\\d])[^\\n]{0,60}",
    "giu",
  ),
  new RegExp(`(?<![\\p{L}\\d])${CORRER}(?![\\p{L}\\d])[^\\n\`]{0,40}\`[^\`\\n]+\``, "giu"),
  new RegExp(
    `(?<![\\p{L}\\d])${CORRER}(?![\\p{L}\\d])[^.\\n]{0,40}(?<![\\p{L}\\d])(?:command|script|program|code|comando|programa|c[oó]digo)s?(?![\\p{L}\\d])[^\\n]{0,60}`,
    "giu",
  ),
  new RegExp(
    `(?<![\\p{L}\\d])(?:save|write|create|store|grava|guarda|escreve|cria)(?![\\p{L}\\d])[^\\n]{0,80}(?<![\\p{L}\\d])(?:and|then|e|depois)(?![\\p{L}\\d])[^\\n]{0,40}(?<![\\p{L}\\d])${CORRER}(?![\\p{L}\\d])[^\\n]{0,60}`,
    "giu",
  ),
];
const MAXIMO_DE_COMANDOS = 20;
/** How much of one skill's text is looked at; a longer one says it was not all seen. */
const MAXIMO_ANALISADO = 500_000;

const temOrdem = (texto: string) =>
  [...texto.matchAll(EM_PROSA)].length > 0 ||
  /(?<![\p{L}\d])(?:rm|git|bash|powershell)\s/iu.test(texto);

/** An example of data and nothing in it that could be run. */
function soDados(lingua: string, dentro: string): boolean {
  if (temOrdem(dentro)) return false;
  if (SO_DADOS.test(lingua)) return true;
  if (lingua !== "") return false;
  try {
    return typeof JSON.parse(dentro) === "object";
  } catch {
    return false;
  }
}

const RECUO = /^(?: {4}|\t)/u;
const DE_LISTA = /^\s*(?:[-*+]|\d+[.)])\s/u;

/**
 * Lines set in by four spaces after an empty one are code too, except inside a list. Returns the
 * text without them. Line by line: a pattern for this takes seconds on thousands of empty lines.
 */
function semRecuados(texto: string, comandos: Array<string>): string {
  const linhas = texto.split("\n");
  const fica: Array<string> = [];
  /** The last line that says something, and whether an empty one came after it. */
  let antes = "";
  let vazia = false;
  let n = 0;
  while (n < linhas.length) {
    const linha = linhas[n]!;
    if (linha.trim() === "" || !vazia || !RECUO.test(linha)) {
      vazia = linha.trim() === "";
      if (!vazia) antes = linha;
      fica.push(linha);
      n += 1;
      continue;
    }
    // The whole block: what is set in, and the empty lines between.
    let fim = n + 1;
    for (let m = fim; m < linhas.length; m += 1) {
      if (linhas[m]!.trim() === "") continue;
      if (!RECUO.test(linhas[m]!)) break;
      fim = m + 1;
    }
    const bloco = linhas.slice(n, fim);
    const cheias = bloco.filter((uma) => uma.trim() !== "");
    const deLista =
      DE_LISTA.test(antes) || /^\s{2,}\S/u.test(antes) || cheias.every((uma) => DE_LISTA.test(uma));
    if (deLista || soDados("", bloco.join("\n"))) for (const uma of bloco) fica.push(uma);
    else for (const uma of cheias) comandos.push(uma);
    antes = cheias.at(-1)!;
    vazia = false;
    n = fim;
  }
  return fica.join("\n");
}

/** What the agent is told to run, as written. When in doubt it is here: a quiet page is a promise. */
function comandosEm(texto: string): ReadonlyArray<string> {
  const comandos: Array<string> = [];
  const semCercas = texto.replace(
    /^[ \t>]*(`{3,}|~{3,})[ \t]*([^\s`]*)[^\n]*\n([\s\S]*?)(?:^[ \t>]*\1[`~]*[ \t]*$|(?![\s\S]))/gmu,
    (_tudo, _cerca, lingua: string, dentro: string) => {
      if (soDados(lingua, dentro)) return "\n";
      const linhas = dentro
        .split(/\r?\n/u)
        .map((linha) => linha.trim())
        .filter((linha) => linha !== "" && !linha.startsWith("#"));
      comandos.push(...linhas);
      return "\n";
    },
  );
  const prosa = semRecuados(semCercas, comandos);
  for (const [, dentro] of prosa.matchAll(/`([^`\n]+)`/gu)) {
    if (ENTRE_PLICAS.test(dentro!.trim())) comandos.push(dentro!);
  }
  // What is between backticks was seen above; here it would come with the words around it.
  const semPlicas = prosa.replace(/`([^`\n]+)`/gu, (tudo, dentro: string) =>
    ENTRE_PLICAS.test(dentro.trim()) ? " " : tudo,
  );
  for (const [, comando] of semPlicas.matchAll(EM_PROSA)) comandos.push(comando!);
  for (const padrao of [...MANDA_CORRER, FALA_DO_TERMINAL]) {
    for (const [frase] of semPlicas.matchAll(padrao)) comandos.push(frase);
  }
  return comandos
    .map((comando) => Array.from(comando.trim()).slice(0, 120).join(""))
    .filter((comando) => comando !== "");
}
/** Runs by itself when the packages are installed, and is no program by its name. */
const COM_SCRIPTS = /(?:^|\/)package\.json$/iu;

const ENDERECO = /\bhttps?:\/\/([a-z0-9.-]+\.[a-z]{2,})/giu;
/** Claude runs these while it opens the skill, before the agent decides anything. */
const CORRE_AO_ABRIR = /(?:^|[\s(])!`[^`\n]+`|^```!/mu;
const SEGREDOS =
  /\b(?:api[_ -]?keys?|access[_ -]?tokens?|secrets?|passwords?|credentials?|\.env|id_rsa|palavras?-passe|chaves? de api)\b/iu;
const FORA =
  /(?:^|[\s"'`(=])(?:~[\\/]|\$HOME\b|\$\{HOME\}|%USERPROFILE%|\/etc\/|\/Users\/|[A-Z]:\\Users\\)/mu;

const Lista = Schema.Union([Schema.String, Schema.Array(Schema.String)]);
const Cabecalho = Schema.Struct({
  name: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  "allowed-tools": Schema.optional(Lista),
  hooks: Schema.optional(Schema.Unknown),
});
const decodeCabecalho = Schema.decodeUnknownOption(Cabecalho);

/** The line of the header that asks for tools: the page shows it on its own. */
const FERRAMENTAS_PEDIDAS =
  /^(\uFEFF?---\r?\n(?:(?!---).*\n)*?)allowed-tools:.*(?:\r?\n[ \t]*- .*)*/u;

/** Null when the text has no header, or one that does not parse. */
export function lerCabecalho(texto: string) {
  const bloco = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(texto)?.[1];
  if (bloco === undefined) return null;
  let lido: unknown;
  try {
    lido = parse(bloco);
  } catch {
    return null;
  }
  const cabecalho = Option.getOrNull(decodeCabecalho(lido));
  if (cabecalho === null) return null;
  const ferramentas = cabecalho["allowed-tools"] ?? [];
  return {
    name: cabecalho.name?.trim() ?? "",
    description: cabecalho.description?.trim() ?? "",
    // Commas inside parentheses belong to one tool: `Bash(git add, git commit)`.
    tools: (typeof ferramentas === "string"
      ? (ferramentas.match(/[^\s,(]+(?:\([^)]*\))?/gu) ?? [])
      : [...ferramentas]
    ).map((nome) => nome.trim()),
    hooks: cabecalho.hooks !== undefined && cabecalho.hooks !== null,
  };
}

export interface FicheiroDaSkill {
  readonly nome: string;
  /** Null for a file that is not text. */
  readonly texto: string | null;
  /** The first bytes, in hexadecimal, for one that is not text. */
  readonly inicio?: string;
  /** Its permissions let it be run. */
  readonly executavel?: boolean;
}

/** The text of each file as far as it is looked at, SKILL.md first. */
function ateOndeSeVe(ficheiros: ReadonlyArray<FicheiroDaSkill>) {
  let resta = MAXIMO_ANALISADO;
  let cortada = false;
  const vistos = ficheiros
    .toSorted((a, b) => Number(b.nome === "SKILL.md") - Number(a.nome === "SKILL.md"))
    .map(({ nome, texto }) => {
      if (texto === null) return { nome, texto };
      const parte = texto.slice(0, resta);
      resta -= parte.length;
      cortada ||= parte.length < texto.length;
      return { nome, texto: parte };
    });
  return { vistos, cortada };
}

export function acessoDaSkill(ficheiros: ReadonlyArray<FicheiroDaSkill>): JocaSkillAccess {
  const { vistos, cortada } = ateOndeSeVe(ficheiros);
  const textos = vistos.flatMap(({ texto }) => (texto === null ? [] : [texto]));
  const algum = (padrao: RegExp) => textos.some((texto) => padrao.test(texto));
  const principal = ficheiros.find(({ nome }) => nome === "SKILL.md")?.texto ?? "";
  const cabecalho = lerCabecalho(principal);
  // A header that can't be read may hold commands or tools that would go unsaid.
  const porLer = cabecalho === null && /^\uFEFF?---/u.test(principal);
  const sites = new Set(
    textos.flatMap((texto) => [...texto.matchAll(ENDERECO)].map((m) => m[1]!.toLowerCase())),
  );
  const avisos = new Set<JocaMemoryThreat>();
  for (const { nome, texto } of vistos) {
    // Code has long tokens and calls that are not addressed to the agent.
    if (texto === null || SCRIPT.test(nome) || texto.startsWith("#!")) continue;
    for (const paragrafo of texto.split(/\r?\n\s*\r?\n/u)) {
      const ameaca = procurarAmeaca(paragrafo);
      if (ameaca !== null) avisos.add(ameaca);
    }
  }
  const comandos = [
    ...new Set(
      vistos.flatMap(({ nome, texto }) =>
        texto === null || SCRIPT.test(nome)
          ? []
          : COM_SCRIPTS.test(nome) && /"scripts"\s*:/u.test(texto)
            ? [nome]
            : comandosEm(nome === "SKILL.md" ? texto.replace(FERRAMENTAS_PEDIDAS, "$1") : texto),
      ),
    ),
  ];
  return {
    runsOnOpen: cabecalho?.hooks === true || algum(CORRE_AO_ABRIR),
    scripts: ficheiros
      .filter((ficheiro) => !reconhecido(ficheiro) || (porLer && ficheiro.nome === "SKILL.md"))
      .map(({ nome }) => nome),
    commands: comandos.slice(0, MAXIMO_DE_COMANDOS),
    ...(comandos.length > MAXIMO_DE_COMANDOS
      ? { moreCommands: comandos.length - MAXIMO_DE_COMANDOS }
      : {}),
    downloads: TRAZ_E_CORRE.some(algum),
    sites: [...sites].toSorted().slice(0, 30),
    tools: cabecalho?.tools ?? [],
    secrets: algum(SEGREDOS),
    outsideProject: algum(FORA),
    warnings: [...avisos],
    ...(cortada ? { notAllSeen: true } : {}),
  };
}
