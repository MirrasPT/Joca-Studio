/**
 * The tasks of a project that a command runs by name (`npm run x`, `make x`, `turbo run x`): what
 * each does and the folder it does it in, which is the one of the file that has it.
 */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The files with the tasks one command names, read once when it is judged.
import * as NodeFS from "node:fs";

import { registo } from "../assistente/reg/regras/classificar.ts";
import { type Corrida, DO_GESTOR } from "../comandos/ler.ts";
import { acimaDe, pacotesEscolhidos } from "../comandos/pacotes.ts";
import { podeEstar } from "./listagem.ts";
import { gastar } from "./orcamento.ts";

export const MAX_LETRAS = 200_000;

/** The text of a file; `null` when it cannot be read whole, `undefined` when it is not there. */
export const lerInteiro = (caminho: string): string | null | undefined => {
  if (!podeEstar(caminho)) return undefined;
  gastar();
  let visto: NodeFS.Stats;
  try {
    visto = NodeFS.statSync(caminho);
  } catch {
    return undefined;
  }
  if (!visto.isFile()) return undefined;
  if (visto.size > MAX_LETRAS) return null;
  gastar(visto.size / 50_000);
  try {
    const lido = NodeFS.readFileSync(caminho, "utf8");
    // A program that is not text.
    return lido.includes("\0") ? null : lido;
  } catch {
    return null;
  }
};

export interface Tarefas {
  readonly linhas: ReadonlyArray<{ readonly texto: string; readonly pasta: string }>;
  /** Files where the tasks are written as code: only looked at for words. */
  readonly codigo: ReadonlyArray<string>;
  /** The names it is asked for. */
  readonly nomes: ReadonlyArray<string>;
  /** The folder cannot be told, or what is there cannot be read. */
  readonly porVer: boolean;
  /** None of the folders has it. */
  readonly falta: boolean;
}

const NADA: Tarefas = { linhas: [], codigo: [], nomes: [], porVer: false, falta: false };

const GESTORES = /^(?:npm|pnpm|yarn|bun|composer)$/u;
const RECEITA = /^(?:g?make|just)$/u;
/** They run scripts of `package.json`, a few at a time. */
const VARIOS = /^(?:run-s|run-p|npm-run-all|npm-run-all2|concurrently)$/u;
/** The same script in every package. */
const EM_TODOS = /^(?:turbo|nx|lerna|vp|vpr)$/u;
const EM_CODIGO: ReadonlyMap<string, ReadonlyArray<string>> = new Map([
  ["task", ["Taskfile.yml", "Taskfile.yaml", "Taskfile.dist.yml", "taskfile.yml"]],
  ["rake", ["Rakefile", "rakefile", "Rakefile.rb"]],
  ["gulp", ["gulpfile.js", "gulpfile.mjs", "gulpfile.cjs", "gulpfile.ts"]],
  ["grunt", ["Gruntfile.js", "Gruntfile.cjs", "gruntfile.js", "Gruntfile.coffee"]],
]);
const INSTALA = /^(?:i|install|ci|add|update|upgrade|rebuild)$/u;
const DA_INSTALACAO = ["preinstall", "install", "postinstall", "prepare"];
const COM_VALOR =
  /^(?:-C|-F|-d|--(?:filter|filter-prod|dir|cwd|prefix|registry|tag|loglevel|userconfig|working-dir|reporter|directory))$/u;

/** Folders a build makes again: throwing them away before it loses nothing. */
const LIMPA_O_QUE_FAZ =
  /(?<![\w-])(?:rm\s+-[rf]{1,2}|rimraf|shx\s+rm\s+-[rf]{1,2}|del-cli)(?:\s+(?:\.\/)?(?:dist|build|out|\.next|\.nuxt|\.turbo|\.cache|coverage|\.output|storybook-static)(?:\/\*)?(?=\s|$))+(?=\s*(?:&&|;|$))/gu;

/** The words that are neither an option nor the value of one. */
const soltasDo = ({ programa, args }: Corrida): ReadonlyArray<string> => {
  const comValor = programa === "npm" ? /^(?:-w|--workspace)$/u : /(?!)/u;
  return args.flatMap(({ texto }, indice) => {
    const antes = args[indice - 1]?.texto ?? "";
    return texto.startsWith("-") || COM_VALOR.test(antes) || comValor.test(antes) ? [] : [texto];
  });
};

/** What a target of a `Makefile` or `justfile` does, with those it needs; `null` when it is not there. */
const daReceita = (escrito: string, pedidos: ReadonlyArray<string>): string | null => {
  const receitas = new Map<string, { readonly precisa: string; dentro: string }>();
  let atual: { readonly precisa: string; dentro: string } | undefined;
  for (const linha of escrito.split("\n")) {
    const [, nome, precisa = ""] =
      /^@?([\w./-]+)(?:\s+[^:=]*)?\s*:(?![=:])\s*(.*)$/u.exec(linha) ?? [];
    if (nome !== undefined) {
      // `x: y ; z` begins the recipe in the same line, and a target said twice needs both lists.
      const [antes = "", ...aqui] = precisa.split(";");
      const outra = receitas.get(nome) ?? { precisa: "", dentro: "" };
      const dentro = `${outra.dentro}${aqui.join(";")}\n`;
      receitas.set(nome, (atual = { precisa: `${outra.precisa} ${antes}`, dentro }));
    } else if (/^\s+\S/u.test(linha) && atual !== undefined) atual.dentro += `${linha}\n`;
  }
  const primeira = [...receitas.keys()].find((nome) => !nome.startsWith("."));
  const porVer = pedidos.length > 0 ? [...pedidos] : primeira === undefined ? [] : [primeira];
  if (porVer.length === 0) return null;
  const vistas = new Set<string>();
  let dentro = "";
  for (let nome = porVer.shift(); nome !== undefined; nome = porVer.shift()) {
    if (vistas.has(nome)) continue;
    vistas.add(nome);
    const receita = receitas.get(nome);
    if (receita === undefined) {
      if (pedidos.includes(nome) || (pedidos.length === 0 && nome === primeira)) return null;
      continue;
    }
    dentro += receita.dentro;
    porVer.push(...receita.precisa.split(/\s+/u).filter(Boolean));
  }
  return dentro;
};

const daMake = (corrida: Corrida, pastas: ReadonlyArray<string>): Tarefas => {
  const nomes = soltasDo(corrida).filter((um) => !um.includes("="));
  // Another file than the one of the folder.
  if (
    corrida.args.some(({ texto }) => /^(?:-f|--(?:file|makefile|justfile)(?:=|$))/u.test(texto))
  ) {
    return { ...NADA, nomes, porVer: true };
  }
  const linhas: Array<Tarefas["linhas"][number]> = [];
  let porVer = false;
  let achou = false;
  for (const daqui of pastas) {
    for (const pasta of corrida.programa === "just" ? acimaDe(daqui) : [daqui]) {
      const lidas = ["Makefile", "makefile", "GNUmakefile", "justfile"].flatMap(
        (nome) => lerInteiro(`${pasta}/${nome}`) ?? [],
      );
      if (lidas.length === 0) continue;
      for (const lida of lidas) {
        const dentro = daReceita(lida, nomes);
        if (dentro === null) {
          porVer = true;
          continue;
        }
        achou = true;
        // `@`, `-` and `+` only say how `make` shows it; `$(X)` is one of its own values.
        for (const linha of dentro.split("\n")) {
          const texto = linha.replace(/^\s*[@+-]*/u, "");
          if (texto !== "") linhas.push({ texto, pasta });
        }
      }
      break;
    }
  }
  return { ...NADA, linhas, nomes, porVer, falta: !achou };
};

/** `build:*` of `npm-run-all`, `/^build/` of pnpm: the scripts a name stands for. */
const escolher = (nome: string, scripts: ReadonlyArray<string>): ReadonlyArray<string> => {
  const deles = /^\/(.+)\/$/u.exec(nome)?.[1];
  // A pattern is not run here, where it could take for ever: every script may be one of them.
  if (deles !== undefined) return scripts;
  if (!nome.includes("*")) return scripts.includes(nome) ? [nome] : [];
  const inicio = nome.slice(0, nome.indexOf("*"));
  return scripts.filter((um) => um.startsWith(inicio));
};

/** The nearest `package.json`, as npm looks for it, and the scripts in it that have these names. */
const dosScripts = (
  daqui: string,
  ficheiro: string,
  nomes: ReadonlyArray<string>,
): {
  readonly linhas: Tarefas["linhas"];
  readonly porVer: boolean;
  readonly achados: ReadonlySet<string>;
} => {
  const linhas: Array<Tarefas["linhas"][number]> = [];
  const achados = new Set<string>();
  for (const pasta of acimaDe(daqui)) {
    const lido = lerInteiro(`${pasta}/${ficheiro}`);
    if (lido === undefined) continue;
    let scripts: Record<string, unknown>;
    try {
      if (lido === null) return { linhas, porVer: true, achados };
      scripts = registo(registo(JSON.parse(lido))?.scripts) ?? {};
    } catch {
      return { linhas, porVer: true, achados };
    }
    const ha = Object.keys(scripts);
    for (const nome of new Set(nomes)) {
      for (const qual of escolher(nome, ha)) {
        achados.add(nome);
        for (const um of [`pre${qual}`, qual, `post${qual}`]) {
          if (!Object.hasOwn(scripts, um)) continue;
          for (const linha of [scripts[um]].flat()) {
            if (typeof linha !== "string") return { linhas, porVer: true, achados };
            // `composer` calls its own scripts, and its own PHP, by an `@`.
            const texto = linha
              .replace(/^@php\s/u, "php ")
              .replace(/^@(?=[\w:-]+(?:\s|$))/u, "composer run ")
              .replace(LIMPA_O_QUE_FAZ, "true");
            linhas.push({ texto, pasta });
          }
        }
      }
    }
    break;
  }
  return { linhas, porVer: false, achados };
};

export const tarefasDe = (corrida: Corrida): Tarefas => {
  const { programa, args } = corrida;
  const palavras = args.map(({ texto }) => texto);
  const doNode = programa === "node" ? palavras.findIndex((um) => /^--run(?:=|$)/u.test(um)) : -1;
  const emCodigo = EM_CODIGO.get(programa);
  const gestor = GESTORES.test(programa);
  const varios = VARIOS.test(programa);
  // `vp test` is its own; `vp run test` is of the project.
  const emTodos = EM_TODOS.test(programa) && (programa !== "vp" || soltasDo(corrida)[0] === "run");
  if (
    doNode === -1 &&
    emCodigo === undefined &&
    !gestor &&
    !varios &&
    !emTodos &&
    !RECEITA.test(programa)
  ) {
    return NADA;
  }
  const soltas = soltasDo(corrida);
  const corre = /^(?:run|run-script)$/u.test(soltas[0] ?? "");
  const nomes =
    doNode !== -1
      ? [palavras[doNode]!.slice(6) || (palavras[doNode + 1] ?? "")]
      : (corre ? soltas.slice(1) : soltas).map((um) => um.replace(/^npm:/u, ""));
  const pastas = corrida.trabalha ?? corrida.pastas;
  const certas = pastas.filter((uma) => uma !== null);
  // Not all of them known: what the others have does not say what will run.
  if (certas.length < pastas.length || certas.length === 0) {
    return { ...NADA, nomes, porVer: true, falta: true };
  }
  if (RECEITA.test(programa)) return daMake(corrida, certas);
  if (emCodigo !== undefined) {
    const codigo = certas.flatMap(
      (daqui) =>
        acimaDe(daqui)
          .map((pasta) => emCodigo.flatMap((um) => lerInteiro(`${pasta}/${um}`) ?? []))
          .find((lidos) => lidos.length > 0) ?? [],
    );
    return { ...NADA, codigo, nomes, falta: codigo.length === 0 };
  }

  const linhas: Array<Tarefas["linhas"][number]> = [];
  if (programa === "concurrently") {
    for (const { texto } of args) {
      if (/\s/u.test(texto)) linhas.push(...certas.map((pasta) => ({ texto, pasta })));
    }
  }
  const pedidos = gestor
    ? // Any word may be the name: `pnpm --silent x`, `yarn x`.
      [...palavras, ...(palavras.some((um) => INSTALA.test(um)) ? DA_INSTALACAO : [])]
    : emTodos
      ? nomes.map((um) => um.replace(/^.*[:#]/u, ""))
      : nomes.map((um) => (programa === "concurrently" ? um : (um.split(/\s/u)[0] ?? "")));
  const ficheiro = programa === "composer" ? "composer.json" : "package.json";
  const ondes = emTodos
    ? certas.flatMap((pasta) => pacotesEscolhidos(pasta, ["*"], true) ?? [pasta])
    : certas;
  const achados = new Set<string>();
  let porVer = false;
  for (const onde of new Set(ondes)) {
    const dele = dosScripts(onde, ficheiro, pedidos);
    porVer ||= dele.porVer;
    linhas.push(...dele.linhas);
    for (const nome of dele.achados) achados.add(nome);
  }
  // `pnpm --filter web x` names a script as `run x` does.
  const semRun = corrida.trabalha !== undefined && !DO_GESTOR.has(nomes[0] ?? "");
  const pedida = gestor ? (corre || semRun ? nomes[0] : undefined) : pedidos[0];
  return {
    ...NADA,
    linhas,
    nomes,
    porVer,
    falta: pedida !== undefined && !achados.has(pedida) && linhas.length === 0,
  };
};
