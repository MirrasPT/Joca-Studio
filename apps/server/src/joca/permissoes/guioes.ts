/**
 * What is inside the files a command names. A «yes» to `bash arruma.sh` is for that script as it
 * was: written again, it is asked again. What the script itself opens is not followed.
 */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous digest inside a pure helper.
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The files one command names, read once when it is asked about.
import * as NodeFS from "node:fs";

import type { Corrida, Leitura, OndeCorre, Pasta } from "../comandos/ler.ts";
import type { Palavra } from "../comandos/palavras.ts";
import { comoAbre, DE_WINDOWS, naRede, pastasDoAmbiente, semTmpDoGit } from "../comandos/pasta.ts";
import { lugarDe } from "./caminhos.ts";
import { podeEstar } from "./listagem.ts";
import { gastar } from "./orcamento.ts";

const MAX_FICHEIROS = 100;
const MAX_BYTES = 5_000_000;
const MAX_TEXTO = 100_000;
/** What the tools of a project run without its name being said. */
const DO_PROJETO = [
  "package.json",
  "Makefile",
  "makefile",
  "justfile",
  "composer.json",
  "Cargo.toml",
  "pyproject.toml",
];
/** A name may leave these out: Node, Python, Windows and PowerShell each put back their own. */
const ACABAM_EM =
  " .js .cjs .mjs .ts .mts .cts .tsx .jsx .json .node .py .pyw .pyz .sh .ps1 .psm1 .cmd .bat .com .exe .vbs .vbe .jse .wsf .wsh .hta /package.json /index.js /index.cjs /index.mjs /index.json /index.node /index.ts /__main__.py /__init__.py".split(
    " ",
  );
/** They run the file that is their first word. */
export const CORREM_FICHEIROS =
  /^(?:sh|bash|zsh|dash|ksh|ash|fish|source|\.|node|tsx|ts-node|python[\d.]*|pythonw|pyw?|perl|ruby|php|lua|pwsh|powershell|wscript|cscript|mshta|osascript|rscript)$/u;
/** Or code given right there, or a module that is installed. */
export const COM_CODIGO = /^(?:-[a-z]*[cepr]|-c\w+|-e\w+|--eval|--print|-m|\/{1,2}[ck])$/iu;
/** They run a file too, and `conteudosDe` does not know them. */
export const TAMBEM_CORREM =
  /^(?:bun|deno|nodemon|vite-node|ipython|go|cross-env|dotenv|pipenv|pm2|forever|docker|podman|docker-compose)$/u;
export const DE_CODIGO_NO_DISCO = /\.(?:[mc]?[jt]sx?|py|rb|php|pl|go|lua|sh|ps1)$/iu;
export const O_PROPRIO_INTERPRETADOR =
  /(?:^|[\\/])(?:python|pythonw|node|bun|deno|php|ruby|perl|pip|pytest)[\d.]*(?:\.exe)?$/iu;
/** Their words are what they say or look for, not what they do. */
export const SO_FALA =
  /^(?:git|echo|printf|grep|rg|ag|find|awk|sed|cat|write-output|write-host|select-string)$/u;
/** What a commit says is not done. */
export const soGrava = (corridas: ReadonlyArray<Corrida>): boolean =>
  corridas.every(
    ({ programa, args }) =>
      /^(?:cd|cat|echo)$/u.test(programa) ||
      (programa === "git" && /^(?:add|commit|status|diff|log)$/u.test(args[0]?.texto ?? "")),
  );
/** Which shell reads a script; `null` for code, which is only looked at for words. */
export const shellDoGuiao = (caminho: string, dentro: string): OndeCorre["shell"] | null =>
  /\.(?:sh|bash|zsh|ksh)$/iu.test(caminho) || /^#!.*\b(?:ba|z|da|k)?sh\b/u.test(dentro)
    ? "bash"
    : /\.(?:ps1|psm1)$/iu.test(caminho)
      ? "powershell"
      : null;
/** `node -r dotenv/config x.mjs` and `sh -e x.sh` still run that file: here the letter says other things. */
const SEM_ESSE_CODIGO: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [/^(?:node|tsx|ts-node)$/u, /^(?:-[a-z]*[ep]|--(?:eval|print)(?:=.*)?)$/u],
  [/^(?:sh|bash|zsh|dash|ksh|ash|fish)$/u, /^-[a-z]*c$/u],
  [/^ruby$/u, /^-[a-z]*e$/u],
  // `-File`, `-NoProfile`: only what begins as `-Command` or `-EncodedCommand` does has code.
  [/^(?:pwsh|powershell)$/u, /^(?:--?|\/)(?:c|co|com\w*|cwa|e|ec|en\w*)$/iu],
];
/** `[Diagnostics.Process]::Start('x.exe')`, `[scriptblock]::Create($a).Invoke()`. */
const CORRE_POR_METODO =
  /(?:(?:\.|::)(?:start|invoke\w*|run\w*|exec\w*|eval\w*|import\w*)|\[(?:scriptblock|powershell)\]::create|::load(?!withpartialname)\w*) ?\$\(\)/iu;
/** Folders of programs that only the system, or its administrator, changes. */
const DO_SISTEMA =
  /^\/(?:usr\/(?:local\/)?)?s?bin\/|^\/(?:opt\/homebrew|mingw64)\/bin\/|^["']?[a-z]:[\\/]+(?:program files(?: \(x86\))?[\\/]|windows[\\/]+system32[\\/]+(?:windowspowershell[\\/]+v1\.0[\\/]+)?[^\\/]+$)/iu;
const doSistema = (programa: string) =>
  DO_SISTEMA.test(programa) && !/[\\/]\.\.[\\/]/u.test(programa);

const estado = (caminho: string): string | null => {
  if (!podeEstar(caminho)) return null;
  gastar();
  let visto: NodeFS.Stats;
  try {
    visto = NodeFS.statSync(caminho);
  } catch {
    return null;
  }
  if (!visto.isFile()) return null;
  if (visto.size <= MAX_BYTES) gastar(visto.size / 50_000);
  try {
    return visto.size > MAX_BYTES
      ? `${visto.size}:${visto.mtimeMs}:${visto.ino}`
      : NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(caminho)).digest("hex");
  } catch {
    return null;
  }
};

/** The text of a script, or nothing for one too long to be only that. */
export const textoDoGuiao = (caminho: string): string => {
  try {
    return NodeFS.statSync(caminho).size > MAX_TEXTO ? "" : NodeFS.readFileSync(caminho, "utf8");
  } catch {
    return "";
  }
};

/** What `main` in a `package.json` names, which is what `node .` runs. */
const principalDe = (caminho: string): string | null => {
  if (!podeEstar(caminho)) return null;
  gastar();
  try {
    return (
      /"main"\s*:\s*"([^"\\]+)"/u.exec(NodeFS.readFileSync(caminho, "utf8").slice(0, 1e6))?.[1] ??
      null
    );
  } catch {
    return null;
  }
};

export interface Conteudos {
  readonly lidos: ReadonlyArray<string>;
  /** It runs a file that could not be found, so no «yes» can be kept for what is in it. */
  readonly porVer: boolean;
  /** It runs a file that was found. */
  readonly guiao: boolean;
  /** The files it may run. */
  readonly corre: ReadonlyArray<string>;
  /** For each of those, the folders it is run from, which need not be its own. */
  readonly de: ReadonlyMap<string, ReadonlySet<Pasta>>;
}

const ATRIBUI =
  /(?:^|[\s;&|({])\$?(?:env:)?([A-Za-z_]\w*)[ \t]*(\+?=)[ \t]*("[^"]*"|'[^']*'|[^\s;&|]*)/giu;
/** Read into a variable, or given by a loop: it has no one value. */
const OUTROS_VALORES =
  /\b(?:for|foreach|read|select|local|declare|typeset|export|printf\s+-v)\b[ \t(]+\$?([A-Za-z_]\w*)/giu;

/** The values the command itself gives, one for each name; `null` when it is not only one. */
const valoresDe = (comando: string): Map<string, string | null> => {
  const valores = new Map<string, string | null>();
  for (const [, nome, sinal, valor] of comando.matchAll(ATRIBUI)) {
    const texto = valor!.replace(/^(["'])([^]*)\1$/u, "$2");
    const fixo = sinal === "=" && !/[$`]/u.test(texto) && !valores.has(nome!.toUpperCase());
    valores.set(nome!.toUpperCase(), fixo ? texto : null);
  }
  for (const [, nome] of comando.matchAll(OUTROS_VALORES)) {
    if (!new RegExp(`\\bexport\\s+${nome}=`, "u").test(comando))
      valores.set(nome!.toUpperCase(), null);
  }
  return valores;
};

export const conteudosDe = (
  comando: string,
  { corridas }: Pick<Leitura, "corridas">,
  pasta: Pasta,
  casa: string,
): Conteudos => {
  const ambiente = pastasDoAmbiente(casa, "powershell");
  const valores = valoresDe(comando);
  const doWindows = DE_WINDOWS.test(casa.replaceAll("\\", "/"));
  /** With its variables filled in; `null` when one is not known. */
  const inteiro = (nome: string, onde: Pasta): string | null => {
    let certo = true;
    const texto = nome
      .replace(/^~(?=[\\/]|$)/u, () => casa)
      .replace(/\$(?:env:|\{(?:env:)?)?(\w+)\}?|%(\w+)%/giu, (_, um?: string, dois?: string) => {
        const qual = (um ?? dois)!.toUpperCase();
        const valor =
          qual === "PWD" && !valores.has(qual)
            ? onde
            : valores.has(qual)
              ? valores.get(qual)
              : ambiente.get(qual);
        certo &&= typeof valor === "string";
        return valor ?? "";
      });
    return certo && !/[$`]/u.test(texto) ? texto : null;
  };
  const caminhosDe = (nome: string, onde: Pasta): ReadonlyArray<string> => {
    if (nome === "" || nome.length > 1000) return [];
    const texto = inteiro(nome, onde);
    if (texto === null) return [];
    // Which shell it is for is not known here: `/tmp` and `\\` are read as either would.
    const formas = new Set([texto, texto.replaceAll("\\", "/")]);
    if (doWindows) formas.add(semTmpDoGit(texto));
    return [...formas].flatMap((um) => {
      // An option, or a home folder no value is known for.
      const caminho = /^[~-]/u.test(um) ? null : lugarDe(onde, um);
      return caminho === null || naRede(caminho) ? [] : [comoAbre(caminho)];
    });
  };

  const lidos = new Map<string, string>();
  const de = new Map<string, Set<Pasta>>();
  const ver = (caminho: string): boolean => {
    if (lidos.has(caminho)) return true;
    const dentro = estado(caminho);
    if (dentro !== null) lidos.set(caminho, dentro);
    return dentro !== null;
  };
  /** Every file a program could take that name for. */
  const achar = (nome: string, pastas: ReadonlyArray<Pasta>): boolean =>
    pastas
      .map((onde) => {
        const achados = caminhosDe(nome, onde).map((caminho) => {
          const base = caminho.replace(/\/$/u, "");
          const veCorrer = (um: string) => {
            const la = ver(um);
            if (la) de.set(um, (de.get(um) ?? new Set<Pasta>()).add(onde));
            return la;
          };
          const la = ACABAM_EM.map((fim) => veCorrer(`${base}${fim}`)).includes(true);
          const principal = principalDe(`${base}/package.json`);
          const dele = principal === null ? null : lugarDe(base, principal);
          if (dele !== null) for (const fim of ACABAM_EM) veCorrer(`${dele}${fim}`);
          return la;
        });
        return achados.includes(true);
      })
      .every(Boolean);

  let porVer = false;
  let guiao = false;
  for (const corrida of corridas) {
    const { programa, args, linha, longe, expressao } = corrida;
    const pastas = corrida.trabalha ?? corrida.pastas;
    if (longe === true) continue;
    // A value that is looked at, whatever it names, unless it asks for that to be run.
    if (expressao === true) {
      if (CORRE_POR_METODO.test(linha)) porVer = true;
      continue;
    }
    const cauda = args.map(({ texto }) => texto).join(" ");
    const escrito =
      cauda !== "" && linha.endsWith(` ${cauda}`)
        ? linha.slice(0, -cauda.length - 1)
        : (linha.split(/\s+/u)[0] ?? "");
    // By a path it is a file; by a variable it may be one.
    if (/[\\/$]/u.test(escrito) && !doSistema(escrito)) {
      if (achar(escrito, pastas)) guiao = true;
      else porVer = true;
    } else if (programa !== "") achar(escrito, pastas);
    if (!CORREM_FICHEIROS.test(programa)) continue;
    // `node --import=./x.mjs`, which runs before the one it is asked for.
    for (const { texto } of args) {
      const outro = /^--?[\w-]+=(.*\.\w+)$/u.exec(texto)?.[1];
      if (outro !== undefined) achar(outro, pastas);
    }
    const comCodigo = SEM_ESSE_CODIGO.find(([quais]) => quais.test(programa))?.[1] ?? COM_CODIGO;
    const codigo = args.findIndex(({ texto }) => comCodigo.test(texto));
    if (codigo !== -1) {
      const modulo = args[codigo]!.texto === "-m" ? args[codigo + 1] : undefined;
      if (modulo !== undefined) achar(modulo.texto.replaceAll(".", "/"), pastas);
      if (modulo?.dinamica === true && inteiro(modulo.texto, null) === null) porVer = true;
      continue;
    }
    const palavras: Array<Palavra> = [];
    for (const [onde, arg] of args.entries()) {
      if (/^-/u.test(arg.texto)) continue;
      palavras.push(arg);
      // After an option it may be the value of that one, and the file comes next.
      if (!/^-[^=]*$/u.test(args[onde - 1]?.texto ?? "")) break;
    }
    const achados = palavras.map(({ texto }) => achar(texto, pastas));
    if (achados.includes(true)) guiao = true;
    else if (palavras.length > 0) porVer = true;
  }

  const ondes = new Set([
    pasta,
    ...corridas.flatMap((corrida: Corrida) => [...corrida.pastas, ...(corrida.trabalha ?? [])]),
  ]);
  const nomes = new Set([
    ...DO_PROJETO,
    ...comando.split(/[\s"'`;|&<>()=,]+/u),
    ...corridas.flatMap(({ args }) => args.map(({ texto }) => texto)),
  ]);
  const outros = new Set(
    [...nomes].flatMap((nome) => [...ondes].flatMap((onde) => caminhosDe(nome, onde))),
  );
  const limite = lidos.size + MAX_FICHEIROS;
  for (const caminho of [...outros].toSorted()) if (lidos.size < limite) ver(caminho);
  return {
    lidos: [...lidos].map(([caminho, dentro]) => `${caminho}:${dentro}`).toSorted(),
    porVer,
    guiao,
    corre: [...de.keys()],
    de,
  };
};
