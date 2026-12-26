/**
 * What a command, a file tool or a patch writes: over something that is already there, outside the
 * assistant's folders, or in the files that make other programs run by themselves. Deleting is in
 * `caminhos.ts`. It looks at the disk, and in doubt answers yes, so the person is asked.
 */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Whether a file is there, asked once per file written.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- What separates the folders of `PATH`.
import * as NodePath from "node:path";

import { serveCuringa } from "../comandos/curinga.ts";
import { type Corrida, type Pasta, pastaDe } from "../comandos/ler.ts";
import type { Palavra } from "../comandos/palavras.ts";
import { comoAbre, naRede } from "../comandos/pasta.ts";
import { comTemporaria } from "../comandos/temporarias.ts";
import {
  barras,
  caminhoReal,
  comBarras,
  dentroDe,
  ePadrao,
  ficaDentro,
  ficamDentro,
  lugarDe,
  lugaresDe,
  reaisDe,
} from "./caminhos.ts";
import { gastar, lembrar } from "./orcamento.ts";

const solta = (texto: string): Palavra => ({ texto, dinamica: false, parte: false });
const GLOB = /[*?[{]/;
const NAO_E_FICHEIRO = /^(?:\/dev\/(?:null|std\w+|tty|fd\/\d+)|nul|\$null|-|&\d)$/iu;

/**
 * Settings, hooks, start-up files and what agents take as orders: what is written there runs or
 * counts later, in other chats or at the next sign-in, where nobody asks.
 */
const CORRE_DEPOIS = new RegExp(
  String.raw`(?:^|\/)(?:${[
    String.raw`\.(?:claude|codex|gemini|cursor|agents|husky|git)(?:\/.*)?`,
    String.raw`(?:claude(?:\.local)?|agents(?:\.override)?|gemini|qwen)\.md|copilot-instructions\.md|instrucoes\.md`,
    String.raw`\.claude\.json|\.?mcp(?:_config)?\.json|\.(?:cursor|windsurf|cline)rules|opencode\.jsonc?|\.?crush\.json|t3\.json`,
    // Shells and the programs that look for a file of their own wherever they start.
    String.raw`\.(?:bash|zsh)(?:rc|env|_profile|_login)|\.(?:bash_|z)logout|\.z?profile|\.zlogin|\.config\/(?:git|autostart|systemd|fish)\/.*`,
    String.raw`(?:microsoft\.\w+_)?profile\.ps1|(?:windows)?powershell\/modules\/.*`,
    String.raw`[._]?(?:curlrc|netrc|vimrc|exrc)|\.(?:gitconfig|envrc|rprofile|irbrc|gdbinit|lldbinit)|\.(?:npmrc|yarnrc(?:\.yml)?|pnpmfile\.[cm]?js)|\.?bunfig\.toml|(?:site|user)customize\.py`,
    // What Git, the editors and the servers of a project start by themselves. A folder with a
    // `HEAD` is a repository to Git, whose settings may name any program.
    String.raw`HEAD|commondir|\.gitmodules|\.gitattributes`,
    String.raw`\.pre-commit-config\.yaml|\.?lefthook(?:-local)?\.(?:ya?ml|toml|jsonc?)|\.?simple-git-hooks\.(?:json|[cm]?js)|\.huskyrc(?:\.\w+)?|\.lintstagedrc(?:\.\w+)?`,
    String.raw`\.?mise(?:\.[\w-]+)*\.toml|mise\/(?:config\.toml|conf\.d\/.*)|\.miserc(?:\.local)?\.toml|\.tool-versions`,
    String.raw`\.vscode\/(?:settings|tasks|launch|mcp)\.json|[^/]+\.(?:code-workspace|ipr|iws)|\.devcontainer\.json`,
    String.raw`\.gitlab-ci\.yml|\.travis\.yml|(?:bitbucket|azure)-pipelines\.yml|jenkinsfile|\.(?:drone|woodpecker)\.ya?ml`,
    String.raw`start menu\/programs\/startup\/.*|launch(?:agents|daemons)\/.*`,
  ].join("|")})$`,
  "iu",
);
/**
 * Any other folder of a project whose name starts with a dot belongs to some tool, which loads what
 * is in it: `.opencode`, `.kiro`, `.pi`, `.zed`, `.idea`, `.github`… Only these are results.
 */
const DE_UMA_FERRAMENTA =
  /(?:^|\/)\.(?!(?:next|nuxt|output|astro|svelte-kit|vercel|cache|parcel-cache|vite|turbo|expo|dart_tool|venv|tmp|temp|trash|coverage|nyc_output|(?:pytest|mypy|ruff)_cache|well-known|changeset|storybook|joca)\/|\.?\/)[^/]+\/./iu;
/** Ordinary work in its own project; anywhere else, one «yes» is not for all that come after. */
const GUIOES_DO_PROJETO =
  /(?:^|\/)(?:package\.json|composer\.json|(?:gnu)?makefile|justfile|rakefile|taskfile\.ya?ml|cargo\.toml|pyproject\.toml|setup\.py|conftest\.py)$/iu;
export const eGuiaoDeProjeto = (caminho: string): boolean => GUIOES_DO_PROJETO.test(caminho);
/** Settings of the whole system, and the hours `crontab` keeps. */
const DO_SISTEMA = /^(?:\/private)?\/(?:etc|var\/(?:spool\/cron|at\/tabs|cron\/tabs))\//u;
/** Agents work in copies of a project kept there; only what is inside each copy counts. */
const COPIAS_DE_TRABALHO = /^.*\/\.(?:claude|codex|cursor)\/worktrees\/[^/]+/iu;
/** The person's own files, though the path goes through a folder of settings. */
const SEUS_NA_CASA =
  /^(?:\.trash|\.(?:joca-studio|t3)\/(?:worktrees|source|projects|scratch)|library\/(?:mobile documents|cloudstorage)|appdata\/local\/temp)(?:\/|$)/iu;

const DE_SEMPRE =
  NodePath.sep === "/" ? ["/bin", "/usr/bin", "/usr/local/bin", "/opt/homebrew/bin"] : [];
let programas: ReadonlyArray<string> | undefined;
/** Where the system looks for programs by name: a new `ls` there would run instead of the real one. */
const pastasDosProgramas = () =>
  (programas ??=
    `${process.env.PATH ?? ""}${NodePath.delimiter}${DE_SEMPRE.join(NodePath.delimiter)}`
      .split(NodePath.delimiter)
      .flatMap((pasta) => (pasta === "" ? [] : [caminhoReal(pasta)])));

const nomesDosProgramas = () =>
  lembrar(
    "nomes dos programas",
    () => new Set(pastasDosProgramas().map((pasta) => nomeDe(pasta).toLowerCase())),
  );
const comOsProgramas = (caminho: string): boolean => {
  const la = () => pastasDosProgramas().some((pasta) => dentroDe(caminho, pasta, true));
  const [, pai, nome] = /^(.*[^/:])\/([^/]*[^/.])$/su.exec(caminho) ?? [];
  // A folder is looked at once, not for each of its files.
  return pai === undefined || nomesDosProgramas().has(nome!.toLowerCase())
    ? la()
    : lembrar(`programas ${pai}`, () =>
        pastasDosProgramas().some((pasta) => dentroDe(pai, pasta, true)),
      );
};

/** `caminho` whole and with its links followed; `livres` are the assistant's own folders. */
export const correDepois = (
  caminho: string,
  casa: string,
  livres: ReadonlyArray<string>,
): boolean => {
  if (DO_SISTEMA.test(caminho) || CORRE_DEPOIS.test(caminho.replace(COPIAS_DE_TRABALHO, ""))) {
    return true;
  }
  if (comOsProgramas(caminho)) return true;
  const dela = livres
    .map((pasta) => barras(pasta).replace(/\/$/u, ""))
    .filter((pasta) => dentroDe(caminho, pasta, true))
    .toSorted((a, b) => b.length - a.length)[0];
  if (dela !== undefined) {
    return DE_UMA_FERRAMENTA.test(caminho.slice(dela.length).replace(COPIAS_DE_TRABALHO, ""));
  }
  const daCasa = [casa, caminhoReal(casa)]
    .map((pasta) => barras(pasta).replace(/\/$/u, ""))
    .find((pasta) => dentroDe(caminho, pasta));
  if (/^(?:[a-z]:)?\/(?:.*\/)?(?:windows)?powershell\//iu.test(caminho)) return true;
  if (daCasa === undefined) return DE_UMA_FERRAMENTA.test(caminho);
  const resto = caminho.slice(daCasa.length + 1);
  if (SEUS_NA_CASA.test(resto)) return DE_UMA_FERRAMENTA.test(resto.replace(SEUS_NA_CASA, ""));
  // Node looks for modules in the home folder too, from every project in it.
  return (
    /^(?:\.|(?:library|appdata|bin|applications|node_modules)(?:\/|$))/iu.test(resto) ||
    DE_UMA_FERRAMENTA.test(resto)
  );
};

/** `~`, `$HOME` and `%USERPROFILE%` at the start of a path, as the folder they are. */
const comCasa = (dada: Palavra, { casa, temporarias }: OndeEscreve): Palavra => {
  const palavra = comTemporaria(dada, temporarias ?? new Map());
  const texto = palavra.texto.replace(
    /^(?:~|\$HOME|\$\{HOME\}|\$env:USERPROFILE|%USERPROFILE%)(?=[\\/]|$)/iu,
    barras(casa),
  );
  return texto === palavra.texto
    ? palavra
    : { ...palavra, texto, dinamica: /[$%`]/.test(texto) || ePadrao(palavra, false) };
};

export interface OndeEscreve {
  /** The assistant's folder, the chat's working folder and the temporary one. */
  readonly pastas: ReadonlyArray<string>;
  readonly casa: string;
  /** The variables of the command that hold a temporary folder. */
  readonly temporarias?: ReadonlyMap<string, string>;
}

const palavraCorreDepois = (alvo: Palavra, onde: Pasta, em: OndeEscreve): boolean =>
  [alvo.texto.replaceAll("\\", "/"), ...reaisDe(comCasa(alvo, em), onde)].some((um) =>
    correDepois(um, em.casa, em.pastas),
  );

type NoDisco = "nada" | "ficheiro" | "pasta" | "por-ver";
/** Without following a link. `por-ver`: not allowed to look, which is not the same as empty. */
export const oQueLaEsta = (caminho: string): NoDisco => {
  if (naRede(caminho)) return "ficheiro";
  gastar();
  try {
    return NodeFS.lstatSync(caminho).isDirectory() ? "pasta" : "ficheiro";
  } catch (erro) {
    return /^(?:ENOENT|ENOTDIR)$/.test((erro as NodeJS.ErrnoException).code ?? "")
      ? "nada"
      : "por-ver";
  }
};
/** A link to a folder is followed: what is copied to it lands inside. */
const ePasta = (caminho: string): boolean => {
  if (naRede(caminho)) return false;
  gastar();
  try {
    return NodeFS.statSync(caminho).isDirectory();
  } catch {
    return false;
  }
};

const nomeDe = (caminho: string) => caminho.replace(/[\\/]+$/u, "").replace(/^.*[\\/]/u, "");

/** The names a source brings with it: one, or what a glob finds; null when they cannot be known. */
const nomesDaOrigem = (
  origem: Palavra,
  onde: Pasta,
  abre: boolean,
): ReadonlyArray<string> | null => {
  const nome = nomeDe(origem.texto);
  if (
    (origem.dinamica && /[$%`]/.test(origem.texto)) ||
    nome === "." ||
    nome === ".." ||
    nome === ""
  )
    return null;
  if (!ePadrao(origem, abre)) return [nome];
  const pasta = pastaDe(onde, solta(origem.texto.replace(/[^\\/]*$/u, "") || "."));
  if (pasta === null || naRede(pasta) || GLOB.test(pasta) || /[[{]/.test(nome)) return null;
  gastar();
  try {
    return NodeFS.readdirSync(pasta).filter((um) => serveCuringa(nome, um));
  } catch {
    return null;
  }
};

interface Escrita {
  readonly alvo: Palavra;
  /** Copied or moved: with a folder as the target, each lands inside it under its own name. */
  readonly origens?: ReadonlyArray<Palavra>;
  /** Unpacked or mirrored: anything already in the target folder may be written over. */
  readonly mistura?: true;
}

/** `abre`: whoever writes looks for files itself, so a sign in quotes may still be one. */
const porCima = (
  { alvo, origens, mistura }: Escrita,
  onde: Pasta,
  em: OndeEscreve,
  abre: boolean,
): boolean => {
  const palavra = comCasa(alvo, em);
  if (NAO_E_FICHEIRO.test(palavra.texto)) return false;
  if (ficaDentro(palavra, onde, em.pastas, true, abre)) return false;
  const escrito = pastaDe(onde, palavra);
  const letras = lugarDe(onde, palavra.texto);
  if (escrito === null || letras === null || ePadrao(palavra, abre)) return true;
  return [...new Set(abre ? [letras, escrito] : [letras])].map(comoAbre).some((caminho) => {
    if (eGuiaoDeProjeto(caminho)) return true;
    if (mistura === true) return oQueLaEsta(caminho) !== "nada";
    if (origens === undefined) return /^(?:ficheiro|por-ver)$/u.test(oQueLaEsta(caminho));
    if (!ePasta(caminho)) return oQueLaEsta(caminho) !== "nada";
    const nomes = origens.map((origem) => nomesDaOrigem(comCasa(origem, em), onde, abre));
    return nomes.some(
      (dela) => dela === null || dela.some((nome) => oQueLaEsta(`${caminho}/${nome}`) !== "nada"),
    );
  });
};

/** The value of an option, as the next word or stuck to it. */
const valorDe = (args: ReadonlyArray<Palavra>, opcao: RegExp): Palavra | undefined => {
  for (const [indice, arg] of args.entries()) {
    const [, nome, colado] = /^(--?[\w-]+?)(?:[=:](.*))?$/su.exec(arg.texto) ?? [];
    if (nome === undefined || !opcao.test(nome)) continue;
    return colado === undefined ? args[indice + 1] : { ...arg, texto: colado };
  }
  return undefined;
};
const DO_POWERSHELL =
  /^-(?:path|literalpath|destination|dest?|filepath|value|encoding|include|exclude|filter|inputobject|destinationpath|name|newname)$/iu;
const semOpcoes = (args: ReadonlyArray<Palavra>, comValor: RegExp): ReadonlyArray<Palavra> => {
  const fim = args.findIndex(({ texto }) => texto === "--");
  return args.filter(
    ({ texto }, indice) =>
      (fim !== -1 && indice > fim) ||
      (!/^-./u.test(texto) &&
        texto !== "--" &&
        !comValor.test(args[indice - 1]?.texto ?? "") &&
        !/^\/[a-z]$/iu.test(texto)),
  );
};

const NUNCA_POR_CIMA = /^(?:-[a-zA-Z]*n[a-zA-Z]*|--no-clobber|--update=none(?:-fail)?)$/u;
const POR_CIMA_A_FORCA = /^(?:-[a-zA-Z]*[fi][a-zA-Z]*|--force|--interactive.*)$/u;

/** What a program writes, besides `>`. */
const escritasDe = ({ programa, args, shell }: Corrida): ReadonlyArray<Escrita> => {
  const tem = (opcao: RegExp) => args.some(({ texto }) => opcao.test(texto));
  const dePS = shell === "powershell";
  switch (programa) {
    case "cp":
    case "mv":
    case "copy":
    case "move":
    case "cpi":
    case "mi":
    case "install":
    case "copy-item":
    case "move-item": {
      if (!dePS && tem(NUNCA_POR_CIMA) && !tem(POR_CIMA_A_FORCA)) return [];
      // PowerShell refuses to move over something, unless it is told to.
      if (/^(?:mv|mi|move|move-item)$/u.test(programa) && (dePS || programa === "move-item")) {
        if (!tem(/^-fo\w*$/iu)) return [];
      }
      const naPasta = valorDe(args, /^(?:-t|--target-directory)$/u);
      const pelonome = valorDe(args, /^-d(?:e\w*)?$/iu);
      const soltas = semOpcoes(args, dePS ? DO_POWERSHELL : /^(?:-t|-S|-m|-o|-g|--suffix)$/u);
      if (dePS && pelonome !== undefined) {
        const de = valorDe(args, /^-(?:path|literalpath|p)$/iu) ?? soltas[0];
        return [{ alvo: pelonome, origens: de === undefined ? [solta("$")] : [de] }];
      }
      if (naPasta !== undefined) return [{ alvo: naPasta, origens: soltas }];
      const alvo = soltas.at(-1);
      return alvo === undefined || soltas.length < 2
        ? []
        : [{ alvo, origens: soltas.slice(0, -1) }];
    }
    case "rsync": {
      if (tem(/^--ignore-existing$/u)) return [];
      const alvo = semOpcoes(args, /^(?:-e|--rsh|--exclude|--include|--filter)$/u).at(-1);
      return alvo === undefined ? [] : [{ alvo, mistura: true }];
    }
    case "robocopy":
    case "xcopy": {
      const alvo = args.filter(({ texto }) => !/^\/\w/u.test(texto) || texto.length > 12)[1];
      return alvo === undefined ? [] : [{ alvo, mistura: true }];
    }
    case "tee":
    case "tee-object":
    case "truncate":
      return semOpcoes(args, /^(?:-s|--size|-variable)$/iu).map((alvo) => ({ alvo }));
    case "set-content":
    case "add-content":
    case "clear-content":
    case "out-file":
    case "sc":
    case "ac":
    case "clc": {
      const alvo =
        valorDe(args, /^-(?:path|literalpath|filepath|p)$/iu) ?? semOpcoes(args, DO_POWERSHELL)[0];
      return alvo === undefined ? [] : [{ alvo }];
    }
    case "sed":
    case "perl":
    case "ruby":
      // Edited in place: which word is the file is not worth telling, a script is not a path.
      return tem(/^(?:-[a-zA-Z]*i\S*|--in-place.*)$/u)
        ? semOpcoes(args, /^(?:-e|-f|--expression|--file)$/u).map((alvo) => ({ alvo }))
        : [];
    case "sort":
    case "curl":
    case "wget": {
      const letra = programa === "wget" ? "O" : "o";
      const alvo = valorDe(
        args,
        programa === "wget"
          ? /^(?:-[a-zA-Z]*O|--output-document)$/u
          : /^(?:-[a-zA-Z]*o|--output)$/u,
      );
      const colado = args.find(({ texto }) => texto.startsWith(`-${letra}`) && texto.length > 2);
      // `curl -O`: the name comes from the address.
      const doEndereco =
        programa === "curl" && tem(/^(?:-[a-zA-Z]*O[a-zA-Z]*|--remote-name(?:-all)?)$/u)
          ? args.filter(({ texto }) => /^https?:/iu.test(texto))
          : [];
      return [
        ...(alvo === undefined ? [] : [{ alvo }]),
        ...(colado === undefined ? [] : [{ alvo: { ...colado, texto: colado.texto.slice(2) } }]),
        ...doEndereco.map(({ texto }) => ({ alvo: solta(nomeDe(texto.replace(/[?#].*$/u, ""))) })),
      ];
    }
    case "dd":
      return args.flatMap(({ texto }) =>
        texto.startsWith("of=") ? [{ alvo: solta(texto.slice(3)) }] : [],
      );
    case "ln":
      return tem(/^(?:-[a-zA-Z]*f[a-zA-Z]*|--force)$/u)
        ? semOpcoes(args, /(?!)/u)
            .slice(-1)
            .map((alvo) => ({ alvo }))
        : [];
    case "new-item":
    case "ni":
      return tem(/^-fo\w*$/iu)
        ? [valorDe(args, /^-(?:path|p)$/iu) ?? semOpcoes(args, DO_POWERSHELL)[0]].flatMap((alvo) =>
            alvo === undefined ? [] : [{ alvo }],
          )
        : [];
    case "tar": {
      const letras = args
        .map(({ texto }, indice) => (indice === 0 || /^-[a-zA-Z]/u.test(texto) ? texto : ""))
        .join(" ");
      if (
        /^[a-zA-Z]*[cru]|\s-[a-zA-Z]*[cru]|^-[a-zA-Z]*[cru]/u.test(letras) &&
        !tem(/^--extract$/u)
      ) {
        const alvo = args[args.findIndex(({ texto }) => /^-?[a-zA-Z]*f$/u.test(texto)) + 1];
        return alvo === undefined ? [] : [{ alvo }];
      }
      return /(?:^|\s)-?[a-zA-Z]*x/u.test(letras) || tem(/^--(?:extract|get)$/u)
        ? tem(/^(?:-k|--keep-old-files)$/u)
          ? []
          : [{ alvo: valorDe(args, /^(?:-C|--directory)$/u) ?? solta("."), mistura: true }]
        : [];
    }
    case "zip":
      return semOpcoes(args, /^(?:-x|-i|-b|-P)$/u)
        .slice(0, 1)
        .map((alvo) => ({ alvo }));
    case "unzip":
      return tem(/^-[a-z]*[nlt][a-z]*$/u)
        ? []
        : [{ alvo: valorDe(args, /^-d$/u) ?? solta("."), mistura: true }];
    case "7z":
    case "7za": {
      if (!tem(/^[xe]$/u)) return [];
      const colada = args.find(({ texto }) => /^-o./u.test(texto));
      return [
        {
          alvo: colada === undefined ? solta(".") : { ...colada, texto: colada.texto.slice(2) },
          mistura: true,
        },
      ];
    }
    case "expand-archive":
      return tem(/^-fo\w*$/iu)
        ? [{ alvo: valorDe(args, /^-dest\w*$/iu) ?? solta("."), mistura: true }]
        : [];
    case "ffmpeg":
      return tem(/^-y$/u) ? args.slice(-1).map((alvo) => ({ alvo })) : [];
    default:
      return [];
  }
};

export type Escreve = "por-cima" | "corre-depois" | null;

const pior = (vistas: ReadonlyArray<Escreve>): Escreve =>
  vistas.includes("corre-depois")
    ? "corre-depois"
    : vistas.includes("por-cima")
      ? "por-cima"
      : null;

/** What a program of a command writes over or sets up; on another machine it is judged elsewhere. */
export const oQueEscreve = (corrida: Corrida, em: OndeEscreve): Escreve => {
  if (corrida.longe === true) return null;
  const escritas = [
    ...corrida.ficheiros.flatMap(({ alvo, escreve }) => (escreve ? [{ alvo }] : [])),
    ...escritasDe(corrida),
  ];
  return pior(
    escritas.flatMap((escrita) =>
      corrida.pastas.map((onde): Escreve => {
        if (palavraCorreDepois(escrita.alvo, onde, em)) return "corre-depois";
        const caminho =
          "origens" in escrita && escrita.origens !== undefined
            ? escrita.origens.map(({ texto }) => solta(`${escrita.alvo.texto}/${nomeDe(texto)}`))
            : [];
        if (caminho.some((um) => palavraCorreDepois(um, onde, em))) return "corre-depois";
        return porCima(escrita, onde, em, corrida.shell !== "bash") ? "por-cima" : null;
      }),
    ),
  );
};

/** The same for one path of a file tool or of a patch, which is a name and never a pattern. */
export const oQueMuda = (escrito: string, onde: Pasta, em: OndeEscreve): Escreve => {
  const lugares = lugaresDe(escrito, onde, em.casa);
  const dito = comBarras(onde ?? escrito) ? escrito.replaceAll("\\", "/") : escrito;
  if ([dito, ...lugares.map(caminhoReal)].some((um) => correDepois(um, em.casa, em.pastas))) {
    return "corre-depois";
  }
  if (ficamDentro(lugares, em.pastas, true)) return null;
  const porCimaDe = (lugar: string) =>
    !NAO_E_FICHEIRO.test(lugar) &&
    !ficamDentro([lugar], em.pastas, true) &&
    (eGuiaoDeProjeto(lugar) || /^(?:ficheiro|por-ver)$/u.test(oQueLaEsta(comoAbre(lugar))));
  return lugares.length === 0 || lugares.some(porCimaDe) ? "por-cima" : null;
};

const ESCREVE_EM_CODIGO =
  /\bopen\s{0,9}\([^)]{999}|\bopen\s{0,9}\([^)]{0,999},\s{0,99}(?:mode\s{0,9}=\s{0,9})?["'][rb]*[wax+]|\b(?:write|append|copy|rename|truncate)(?:File|_text|_bytes|All\w+|WriteStream|Sync)|createWriteStream|\bshutil\.|\bos\.(?:rename|replace)\b|\.(?:rename|replace)\s*\(\s*["'](?:[a-z]:|[~\\/.])|\[(?:System\.)?IO\.\w+\]::(?:Write|Append|Create|Copy|Move|Replace)/iu;
const CAMINHO_EM_CODIGO = /(?:[a-z]:[\\/]|[\\/~.]{1,3}[\\/]|\/)[^\s"'`),;]*/giu;

/** Code given as text that writes files, with a path in it that is not one of the assistant's. */
export const escreveEscondido = (texto: string, em: OndeEscreve, onde: Pasta): boolean =>
  ESCREVE_EM_CODIGO.test(texto) &&
  (/homedir|expanduser|Path\.home|\$\{?HOME|USERPROFILE|process\.env|os\.environ/iu.test(texto) ||
    [...texto.matchAll(CAMINHO_EM_CODIGO)].some(
      ([caminho]) =>
        !ficaDentro(
          comCasa(solta(caminho.replace(/[\\/]{2,}/gu, "/")), em),
          onde ?? em.pastas[0] ?? null,
          em.pastas,
          true,
          true,
        ),
    ));

export const casaDe = (casa: string | undefined): string => casa ?? NodeOS.homedir();
