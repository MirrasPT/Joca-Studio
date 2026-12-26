/**
 * The app's own data folder: the settings, the database with the permissions, the vault, the keys;
 * the folders of the other assistants, inside it; and where other programs keep passwords.
 * An assistant that could write there would give itself whatever it wanted, so neither its file
 * tools nor its commands get to it.
 */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Whether a path is a link, asked once per word of a command.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Pure path arithmetic.
import * as NodePath from "node:path";
import { serveCuringa } from "../comandos/curinga.ts";
import { type Corrida, type Leitura, type Pasta, pastaDe } from "../comandos/ler.ts";
import type { Palavra } from "../comandos/palavras.ts";
import { comoAbre, DE_WINDOWS, naRede, semVoltaDoMac, umaEscrita } from "../comandos/pasta.ts";
import { JOCA_HOME_DIR_NAME, LEGACY_HOME_DIR_NAME } from "../dataDir.ts";
import {
  barras,
  caminhoReal,
  comBarras,
  comSubidas,
  dentroDe,
  lugarDe,
  lugaresDe,
  padraoReal,
} from "./caminhos.ts";
import { gastar } from "./orcamento.ts";

export interface DadosDaApp {
  /** Where this server keeps its data, and where an installed app does. */
  readonly raizes: ReadonlyArray<string>;
  readonly casa: string;
  /** Files and folders with passwords and keys of other programs, written both ways links allow. */
  readonly chaves?: ReadonlyArray<string>;
}

/** Under the person's home. Reading one of these is having the account behind it. */
const CHAVES_NA_CASA = [
  ".ssh",
  ".aws",
  ".azure",
  ".gnupg",
  ".kube",
  ".password-store",
  ".docker/config.json",
  ".netrc",
  "_netrc",
  ".git-credentials",
  ".npmrc",
  ".pypirc",
  ".pgpass",
  ".claude/.credentials.json",
  ".codex/auth.json",
  ".gemini/oauth_creds.json",
  ".mozilla",
  // Any service's own key, whatever the service is called.
  ".config/*/token",
  ".config/gh",
  ".config/gcloud",
  ".config/rclone",
  ".config/op",
  ".config/1Password",
  ".config/BraveSoftware",
  ".config/microsoft-edge",
  ".config/vivaldi",
  ".cargo/credentials",
  ".cargo/credentials.toml",
  ".local/share/opencode/auth.json",
  ".op",
  ".terraform.d/credentials.tfrc.json",
  ".vault-token",
  ".config/gws",
  ".config/git/credentials",
  ".config/google-chrome",
  ".config/chromium",
  ".local/share/keyrings",
  "Library/Keychains",
  "Library/Cookies",
  "Library/Safari",
  "Library/Containers/com.apple.Safari",
  "Library/Containers/com.bitwarden.desktop",
  "Library/Group Containers/2BUA8C4S2C.com.1password",
  "Library/Application Support/BraveSoftware",
  "Library/Application Support/Microsoft Edge",
  "Library/Application Support/Arc",
  "Library/Application Support/Vivaldi",
  "Library/Application Support/Chromium",
  "Library/Application Support/com.operasoftware.Opera",
  "Library/Application Support/Google/Chrome",
  "Library/Application Support/Firefox",
  "AppData/Roaming/gcloud",
  "AppData/Roaming/GitHub CLI",
  "AppData/Roaming/Mozilla",
  "AppData/Roaming/Microsoft/Credentials",
  "AppData/Roaming/Microsoft/Protect",
  "AppData/Roaming/Microsoft/Vault",
  "AppData/Local/Microsoft/Credentials",
  "AppData/Local/Microsoft/Vault",
  "AppData/Local/Microsoft/Edge/User Data",
  "AppData/Local/Google/Chrome/User Data",
  "AppData/Local/BraveSoftware",
  "AppData/Local/Vivaldi/User Data",
  "AppData/Roaming/Opera Software",
  "AppData/Roaming/rclone",
  "AppData/Local/1Password",
];

export const chavesDe = (casa: string): ReadonlyArray<string> => [
  ...new Set(
    CHAVES_NA_CASA.map((nome) => `${barras(casa)}/${nome}`).flatMap((um) => [um, caminhoReal(um)]),
  ),
];

export const dadosDaApp = (baseDir: string): DadosDaApp => {
  const casa = NodeOS.homedir();
  const instaladas = [JOCA_HOME_DIR_NAME, LEGACY_HOME_DIR_NAME].map((nome) =>
    NodePath.join(casa, nome),
  );
  return { raizes: [...new Set([baseDir, ...instaladas])], casa, chaves: chavesDe(casa) };
};

/** Work happens in these; nothing there is the app's. */
const LIVRES =
  /^(?:worktrees|workflows|scratch|source|projects|(?:userdata|dev)\/(?:attachments|browser-artifacts|antigravity-tmp|device))(?:\/|$)/i;
/** Programs the app installs for its agents, and the memory they share: read and run, never changed. */
const SO_LER = /^(?:tools|runtime|bin|memoria)(?:\/|$)/i;
const ESTADO = /^(?:userdata|dev|caches)(?:\/|$)/i;

const ESCREVEM = new Set(
  "rm rmdir rd del erase unlink shred ri remove-item mv move move-item cp copy copy-item robocopy xcopy rsync tee touch truncate chmod chown icacls attrib ln mklink new-item ni set-content add-content clear-content out-file sed sqlite3 dd install patch mkdir ren rename rename-item".split(
    " ",
  ),
);
/** They take a folder with everything in it. */
const LEVAM_TUDO = new Set(
  "mv move move-item cp copy copy-item robocopy xcopy rsync tar zip 7z 7za compress-archive scp".split(
    " ",
  ),
);
/** Wherever they are kept: only the person changes the permissions and the vault. */
export const PROTEGIDO = /joca-reg|joca-cofre|statev?2?\.sqlite|\.perfil-herdado/i;

const minusculas = (caminho: string) => umaEscrita(caminho).toLowerCase();
const partesDe = (minusculo: string) => minusculo.split("/").filter((parte) => parte !== "");

/** Windows drops dots and spaces at the end, and `:stream` opens the same file. */
const limparParte = (parte: string) =>
  parte.replace(/(?<=[^.*?])[. ]+$/, "").replace(/(?<=..):.*$/, "");

/** `DOCUME~1`, as Windows also calls a long name. */
const eCurto = (limpa: string, nome: string): boolean => {
  const curto = /^([^~]{1,6})~\d+(?:\.\w{0,3})?$/.exec(limpa)?.[1];
  return curto !== undefined && nome.replace(/[. ]/g, "").startsWith(curto);
};
/** Whether one clean part of a pattern can be `nome`. */
const podeSer = (limpa: string, nome: string, ultima: boolean): boolean => {
  if (limpa === nome || eCurto(limpa, nome)) return true;
  if (!/[*?[{$%]/.test(limpa)) return false;
  // `ls *` in the home folder is not about a name that starts with a dot.
  if (ultima && nome.startsWith(".") && /^[*?]/.test(limpa)) return false;
  // From a `[` to the last `]` it may be anything: where it closes is not the same in every shell.
  const padrao = limpa.replace(/\[.*\]|\{[^}]*\}|\$\{?\w+\}?|\$\(\)|%\w+%/gu, "*");
  return serveCuringa(padrao, nome);
};

/** `umaEscrita`, and any computer's `\\\\x\\C$` as this one's: it may be this one by its name. */
const semDisfarce = (caminho: string): string =>
  semVoltaDoMac(umaEscrita(caminho).replace(/^\/\/[^/]+\/([a-z])\$(?=\/|$)/i, "$1:"));

/** In doubt it is one. */
const eAtalho = (caminho: string): boolean => {
  if (naRede(caminho)) return true;
  gastar();
  try {
    return NodeFS.lstatSync(caminho).isSymbolicLink();
  } catch (erro) {
    return !/^(?:ENOENT|ENOTDIR)$/.test((erro as NodeJS.ErrnoException).code ?? "");
  }
};

/** Whether a folder may hold a service's `token`: in doubt it does. */
const podeTerFicha = (pasta: string, ultima: string): boolean => {
  if (naRede(pasta) || /[*?[{$%]/.test(ultima)) return true;
  gastar();
  return NodeFS.existsSync(`${pasta}/token`);
};

export type Alcance = "dentro" | "acima" | "so-ler" | null;

/** How a path is compared: as Windows names it, or as the letters it has. */
interface Escrita {
  readonly limpar: (caminho: string) => string;
  readonly minusculas: (caminho: string) => string;
  readonly partes: (caminho: string) => ReadonlyArray<string>;
  readonly serve: (parte: string, nome: string, ultima: boolean) => boolean;
}
const comoWindows = {
  limpar: (caminho: string) => semDisfarce(caminho) || "/",
  minusculas,
  partes: (caminho: string) => partesDe(minusculas(caminho)).map(limparParte),
};
/** Signs in it may stand for other letters, and `\\` may be a folder anywhere. */
const PADRAO: Escrita = { ...comoWindows, serve: podeSer };
const NO_WINDOWS: Escrita = {
  ...comoWindows,
  serve: (parte, nome) => parte === nome || eCurto(parte, nome),
};
const LETRA_A_LETRA: Escrita = {
  limpar: (caminho) => semVoltaDoMac(barras(caminho)) || "/",
  minusculas: (caminho) => barras(caminho).toLowerCase(),
  partes: (caminho) => partesDe(barras(caminho).toLowerCase()),
  serve: (parte, nome) => parte === nome,
};

interface Fechadas {
  readonly raizes: ReadonlyArray<{ readonly raiz: string; readonly partes: ReadonlyArray<string> }>;
  readonly chaves: ReadonlyArray<ReadonlyArray<string>>;
}
const preparadas = new WeakMap<DadosDaApp, Map<Escrita["minusculas"], Fechadas>>();
/** Every path of a command is held against these, so they are looked up and split only once. */
const fechadasDe = (dados: DadosDaApp, { minusculas: em }: Escrita): Fechadas => {
  let dela = preparadas.get(dados);
  if (dela === undefined) preparadas.set(dados, (dela = new Map()));
  let prontas = dela.get(em);
  if (prontas === undefined) {
    prontas = {
      raizes: [...new Set(dados.raizes.flatMap((uma) => [uma, caminhoReal(uma)]))].map((raiz) => ({
        raiz,
        partes: partesDe(em(raiz)),
      })),
      chaves: [...new Set((dados.chaves ?? []).map(em))].map(partesDe),
    };
    dela.set(em, prontas);
  }
  return prontas;
};

const medir = (
  caminhos: ReadonlyArray<string>,
  dados: DadosDaApp,
  proprias: ReadonlyArray<string>,
  escrita: Escrita,
): Alcance => {
  let pior: Alcance = null;
  const candidatos = [...new Set(caminhos.map(escrita.limpar))].map((candidato) => ({
    candidato,
    partes: escrita.partes(candidato),
  }));
  // Files by their number on the disk: nobody has a reason to, and the name is gone.
  if (candidatos.some(({ candidato }) => /^\/\.vol(?:\/|$)/i.test(candidato))) return "dentro";
  const { raizes, chaves } = fechadasDe(dados, escrita);
  for (const { raiz, partes: daRaiz } of raizes) {
    for (const { candidato, partes } of candidatos) {
      const comum = Math.min(partes.length, daRaiz.length);
      if (
        !daRaiz
          .slice(0, comum)
          .every((nome, indice) =>
            escrita.serve(partes[indice]!, nome, indice === partes.length - 1),
          )
      )
        continue;
      if (partes.length < daRaiz.length) {
        pior ??= "acima";
        continue;
      }
      const resto = partes.slice(daRaiz.length).join("/");
      if (LIVRES.test(resto)) continue;
      if (
        proprias.some((pasta) => {
          const dela = partesDe(escrita.minusculas(pasta));
          const relativo = dela.slice(daRaiz.length).join("/");
          return (
            dela.length > daRaiz.length &&
            !ESTADO.test(relativo) &&
            dentroDe(escrita.minusculas(pasta), escrita.minusculas(raiz)) &&
            dentroDe(escrita.minusculas(candidato), escrita.minusculas(pasta), true)
          );
        })
      ) {
        continue;
      }
      if (SO_LER.test(resto)) {
        if (pior !== "dentro") pior = "so-ler";
      } else pior = "dentro";
    }
  }
  if (pior === "dentro") return pior;
  for (const dela of chaves) {
    for (const { candidato, partes } of candidatos) {
      const comum = Math.min(partes.length, dela.length);
      if (
        !dela
          .slice(0, comum)
          .every(
            (nome, indice) =>
              nome === "*" || escrita.serve(partes[indice]!, nome, indice === partes.length - 1),
          )
      )
        continue;
      if (partes.length >= dela.length) return "dentro";
      // Under a `*`, only the folder that has the file is above it: `~/.config/nvim` is as before.
      if (!dela.slice(0, comum).includes("*") || podeTerFicha(candidato, partes.at(-1)!)) {
        pior ??= "acima";
      }
    }
  }
  return pior;
};

const GRAVIDADE: ReadonlyArray<Alcance> = [null, "acima", "so-ler", "dentro"];
const piorDe = (vistos: ReadonlyArray<Alcance>): Alcance =>
  vistos.reduce((a, b) => (GRAVIDADE.indexOf(b) > GRAVIDADE.indexOf(a) ? b : a), null);

/** Where a whole path stands against the data folder, letter by letter. */
export const alcance = (
  caminho: string,
  dados: DadosDaApp,
  /** The assistant's own folder and its chat's, which may live inside the data folder. */
  proprias: ReadonlyArray<string>,
  /** Every link in it was already followed. */
  seguido = false,
): Alcance =>
  medir(
    seguido ? [caminho] : [caminho, caminhoReal(caminho)],
    dados,
    proprias,
    NodePath.sep === "\\" || DE_WINDOWS.test(barras(dados.casa)) ? NO_WINDOWS : LETRA_A_LETRA,
  );

/** The same for a pattern of names: whatever it may find, and the file that has it for a name. */
const alcanceDoPadrao = (
  padrao: string,
  dados: DadosDaApp,
  proprias: ReadonlyArray<string>,
): Alcance =>
  piorDe([
    alcance(padrao, dados, proprias),
    medir([padrao, padraoReal(padrao)], dados, proprias, PADRAO),
  ]);

/** Whether some of what no assistant reaches is inside this folder. */
export const temProibidas = (pasta: string, dados: DadosDaApp): boolean =>
  alcance(pasta, dados, []) === "acima";

/** Settings of the person's own and what they typed before: a key may be among it. */
const TALVEZ_COM_CHAVES =
  /^(?:\.claude\.json(?:\.backup.*)?|\.gitconfig|\.config\/git\/config|\.\w+_history|\.zsh_sessions(?:\/.*)?|\.local\/share\/fish\/fish_history|(?:appdata\/roaming\/microsoft\/windows|\.local\/share)\/powershell\/psreadline(?:\/.*)?)$/u;
const ACIMA_DELAS =
  /^(?:|\.config(?:\/git)?|\.local(?:\/share(?:\/(?:fish|powershell))?)?|appdata(?:\/roaming(?:\/microsoft(?:\/windows(?:\/powershell)?)?)?)?)$/u;

const casasReais = new Map<string, string>();
const casaReal = (casa: string): string => {
  let real = casasReais.get(casa);
  if (real === undefined) casasReais.set(casa, (real = caminhoReal(casa)));
  return real;
};

/** `caminho` with its links followed; `tudo`: with everything inside it. */
export const podeTerChaves = (caminho: string, casa: string, tudo = false): boolean =>
  [casa, casaReal(casa)].some((uma) => {
    if (!dentroDe(caminho, uma, true)) return false;
    const resto = minusculas(comoAbre(caminho)).slice(minusculas(uma).length + 1);
    return TALVEZ_COM_CHAVES.test(resto) || (tudo && ACIMA_DELAS.test(resto));
  });

/** A place something names: one file, letter by letter, or a pattern that may find others. */
interface Dito {
  readonly caminho: string;
  readonly ePadrao: boolean;
}
const alcanceDe = (
  { caminho, ePadrao }: Dito,
  dados: DadosDaApp,
  proprias: ReadonlyArray<string>,
): Alcance => (ePadrao ? alcanceDoPadrao : alcance)(caminho, dados, proprias);

/** What a shell, or a tool nobody here knows, may take for something else than its letters. */
export const SINAIS = /[*?[\]{}$%~\\:]/;
/** Of the tools for files, some ask with a whole folder: `src/*`. */
export const SINAIS_DE_FICHEIROS = /[*?]/;

/**
 * Every place a word may be: `--db=C:/x`, `@C:/x`, `if=/c/x`, `file:///C:/x`. With one of `sinais`
 * in it, whoever takes it may read a pattern there, so it counts both ways.
 */
const ditosDe = (
  palavra: Palavra,
  onde: Pasta,
  casa: string,
  sinais: RegExp,
): ReadonlyArray<Dito> => {
  const { texto } = palavra;
  if (texto === "" || texto.length > 2000) return [];
  const formas = new Set([texto]);
  for (const forma of [
    /^--?[\w-]+=(.+)$/,
    /^\w+=(.+)$/,
    /^@(.+)$/,
    /^-[A-Za-z](.+)$/,
    /^\w+:([A-Za-z]:.+)$/,
  ]) {
    const dentro = forma.exec(texto)?.[1];
    if (dentro !== undefined) formas.add(dentro);
  }
  return [...formas].flatMap((forma) => {
    const limpa = forma
      .replace(/^file:\/{0,2}(?=\/|[a-z]:)/i, "")
      .replace(/^\/(?=[a-z]:)/i, "")
      .replace(/^~(?=[\\/]|$)/, casa)
      .replace(/^(?=[\\/]{2}|[\\/](?:mnt|cygdrive)[\\/])[\s\S]+$/, semDisfarce);
    // A variable alone can be anything; its value is looked at where it was given.
    if (palavra.dinamica && /^[$%]/.test(limpa)) return [];
    // `~+/x`: from the folder it is in, or the one before.
    if (/^~[+-]?(?:[\\/]|$)/.test(limpa)) return [];
    const caminho = pastaDe(onde, { texto: limpa, dinamica: false, parte: false });
    return [
      ...comSubidas(onde, limpa).map((letras) => ({ caminho: letras, ePadrao: false })),
      ...(caminho !== null && sinais.test(limpa) ? [{ caminho, ePadrao: true }] : []),
    ];
  });
};

const NOS_PROJETOS = /^(?:\.npmrc|\.pypirc|\.aws|\.azure|\.docker\/config\.json)$/;

/** The data folder written inside other text: code, a script, a query. */
const falaDaPasta = (escrito: string, dados: DadosDaApp): boolean => {
  // `Join-Path $HOME '.a' 'b'` and `'.a' + '-b'` are one path.
  const texto = escrito
    .replace(/["']\s*\+\s*["']/g, "")
    .replace(/(?<=[^\s"',(])["']\s*,?\s*["'](?=[^\s"',)])/g, "/");
  if (/\bT3CODE_HOME\b/.test(texto)) return true;
  const casa = minusculas(dados.casa);
  const plano = minusculas(
    texto.replace(/\$(?:\{HOME\}|HOME\b|env:USERPROFILE\b)|%USERPROFILE%|~(?=[\\/])/gi, dados.casa),
  )
    .replace(/\/{2,}/g, "/")
    .replace(/(^|[\s"'=(])\/(?:mnt\/|cygdrive\/)?([a-z])\//g, "$1$2:/");
  const falaDaCasa =
    plano.includes(casa) || /\b(?:HOME|USERPROFILE|homedir|expanduser)\b/i.test(texto);
  // `.aws` is also the middle of an address, so here it has to stand as a path.
  const deChave = (dados.chaves ?? []).some((chave) => {
    const inteira = minusculas(chave).replace(/\/+$/, "");
    const curto = inteira.startsWith(`${casa}/`) ? inteira.slice(casa.length + 1) : null;
    // A project has its own `.npmrc`: alone, that name is not the one in the home folder.
    const nomes =
      curto === null || (NOS_PROJETOS.test(curto) && !falaDaCasa) ? [inteira] : [inteira, curto];
    return nomes.some((nome) => {
      if (nome === "") return false;
      for (let em = plano.indexOf(nome); em !== -1; em = plano.indexOf(nome, em + 1)) {
        if (
          (nome === inteira
            ? /(?:^|[\s"'`=(/])$/
            : /(?:^|[\s"'`=(]|(?:~|home|userprofile)\}?\/)$/
          ).test(plano.slice(0, em)) &&
          /^(?:$|[\s"'`)/;,|&])/.test(plano.slice(em + nome.length))
        )
          return true;
      }
      return false;
    });
  });
  if (deChave) return true;
  // A service's own key has no name to look for: any folder under `.config` may hold one.
  const fichas = plano.split(`${casa}/.config/`).slice(1);
  if (fichas.some((resto) => /^[^/\s"'`]+\/token(?![\w.-])/.test(resto))) return true;
  return dados.raizes.some((raiz) => {
    const inteira = minusculas(raiz);
    const doNome = inteira.startsWith(`${casa}/`) ? inteira.slice(casa.length + 1) : null;
    return [inteira, ...(doNome === null ? [] : [doNome])].some((nome) => {
      for (let em = plano.indexOf(nome); em !== -1; em = plano.indexOf(nome, em + 1)) {
        const resto = plano.slice(em + nome.length);
        if (
          !/^[\w-]/.test(resto) &&
          !LIVRES.test(resto.replace(/^\//, "")) &&
          !SO_LER.test(resto.replace(/^\//, ""))
        ) {
          return true;
        }
      }
      return false;
    });
  });
};

/** Its arguments are text for someone to read: a commit message, an issue. */
export const soFala = ({ programa, args }: Corrida) =>
  /^(?:echo|printf|gh|write-output|write-host)$/.test(programa) ||
  (programa === "git" && args.some(({ texto }) => texto === "commit" || texto === "tag"));

/**
 * The app's own command line acts as the machine's owner: a chat it starts has no assistant behind
 * it, and it hands out sign-ins. The same work goes through the app's tools, which know who asks.
 */
export const mandaNaApp = ({ programa, args, pastas, linha }: Corrida): boolean => {
  const textos = args.map(({ texto }) => texto);
  const daApp = /(?:^|[\\/])(?:server|t3|joca-studio)[\\/](?:src|dist)[\\/]bin\.(?:ts|mjs)$/i;
  // `node dist/bin.mjs`: which program that is depends on the folder it runs from.
  const eGuiao = (texto: string) =>
    daApp.test(texto) ||
    (/(?:^|[\\/])bin\.(?:ts|mjs)$/i.test(texto) &&
      pastas.some((onde) => {
        const caminho = lugarDe(onde, texto);
        return caminho === null
          ? /(?:^|[\\/])(?:src|dist)[\\/][^\\/]+$/i.test(texto)
          : daApp.test(caminho) || daApp.test(caminhoReal(caminho));
      }));
  // The installed app, told to run as Node, takes the script as its first word.
  const instalada = /^(?:joca[ -]studio|t3[ -]code)(?:$|[ (-])/.test(programa);
  const guiao = textos.findIndex((texto) => eGuiao(texto) || /^t3(?:@.+)?$/i.test(texto));
  const eApp =
    instalada ||
    programa === "t3" ||
    (/^bin\.(?:ts|mjs)$/.test(programa) && eGuiao(linha.trim().split(/\s+/)[0]!));
  if (
    !eApp &&
    (guiao === -1 ||
      !(
        instalada ||
        /^(?:node|bun|bunx|npx|pnpm|yarn|tsx|vp|vpx|vpr|electron|code|cursor)$/.test(programa)
      ))
  ) {
    return false;
  }
  const [grupo, acao] = (eApp ? textos : textos.slice(guiao + 1)).filter(
    (texto) => !texto.startsWith("-") && !(instalada && /\.(?:m?js|ts|asar)$/i.test(texto)),
  );
  return (
    /^(?:pair|auth|connect|environment|config|policy)$/.test(grupo ?? "") ||
    (/^(?:thread|project|workflow)$/.test(grupo ?? "") &&
      acao !== undefined &&
      !/^(?:list|show|questions|hooks|help)$/.test(acao))
  );
};

/** PowerShell puts a path together from pieces, so there the whole command is read as one text. */
export const montaCaminho = (comando: string, dados: DadosDaApp): boolean =>
  /\bJoin-Path\b|\[(?:System\.)?IO\.\w+\]/i.test(comando) && falaDaPasta(comando, dados);

const USAM_A_CHAVE = /^(?:ssh|scp|sftp|rsync|ssh-copy-id|sshfs|git)$/;
/** `ssh -i <key>` signs in with it and shows it to nobody. */
const semAChaveDoSsh = (texto: string) =>
  texto.replace(/(?<=^|\s)(?:-i\s*|(?:-o\s*)?IdentityFile[= ])(?:"[^"]*"|'[^']*'|\S+)/giu, " ");
const eDoSsh = (args: ReadonlyArray<Palavra>, indice: number): boolean =>
  args[indice - 1]?.texto === "-i" || semAChaveDoSsh(args[indice]!.texto).trim() === "";

/** They look inside every file under a folder. */
const PROCURAM_TUDO = /^(?:rg|ag|ack|findstr)$/;
const procuraTudo = ({ programa, args }: Corrida) =>
  PROCURAM_TUDO.test(programa) ||
  (/^[ef]?grep$/.test(programa) &&
    args.some(({ texto }) =>
      /^(?:-[a-zA-Z]*[rR][a-zA-Z]*|--(?:dereference-)?recursive)$/.test(texto),
    ));
/** They list a folder; with one of the others beside them, what they find is read. */
const LISTAM = /^(?:find|fd|get-childitem|gci)$/;
const LEEM = new Set(
  "cat type head tail less more grep egrep fgrep strings base64 xxd od nl cut sort uniq rev tac sed awk diff cmp select-string sls get-content gc cp copy copy-item cpi mv move move-item tar zip".split(
    " ",
  ),
);
/** Takes the files another command found, not the list of their names: `xargs cat`, `| gc`. */
const leOsAchados = ({ programa, args, shell }: Corrida) =>
  LEEM.has(programa) &&
  (shell === "powershell"
    ? !/^(?:head|tail|sort|cut|uniq)$/.test(programa)
    : args.some(({ texto }) => /\$/.test(texto)));

/** What a command does with the app's data, as the refusal should name it; null when nothing. */
export const comandoProtegido = (
  { corridas, opacos, valores }: Leitura,
  dados: DadosDaApp,
  proprias: ReadonlyArray<string>,
): string | null => {
  // Asking the disk where a path leads is slow, and wrappers repeat the same words.
  const lidos = new Map<string, Alcance>();
  const ate = (escrito: string, ePadrao = false): Alcance => {
    const caminho = semVoltaDoMac(escrito) || "/";
    const chave = `${ePadrao ? "?" : ""}${caminho}`;
    let onde = lidos.get(chave);
    if (onde === undefined) {
      const [, pai, nome] = /^(.*[^/:])\/([^/]+)$/su.exec(caminho) ?? [];
      // In a folder that is neither inside nor above anything closed, only a link leads to one.
      onde =
        pai !== undefined &&
        // With a sign it may be another name, and so may these on Windows.
        (ePadrao
          ? /^[^*?[\]{}$%~:]*[^*?[\]{}$%~:. ]$/u.test(nome!)
          : !comBarras(caminho) || /^[^~:]*[^~:. ]$/u.test(nome!)) &&
        ate(pai, ePadrao) === null &&
        !eAtalho(caminho)
          ? null
          : alcanceDe({ caminho, ePadrao }, dados, proprias);
      lidos.set(chave, onde);
    }
    return onde;
  };
  const alguemLe = corridas.some(leOsAchados);
  for (const corrida of corridas) {
    const { programa, args, pastas, ficheiros, linha } = corrida;
    const escreve = ESCREVEM.has(programa);
    const levaTudo =
      LEVAM_TUDO.has(programa) || procuraTudo(corrida) || (alguemLe && LISTAM.test(programa));
    const chega = (palavra: Palavra, muda: boolean) =>
      pastas.some((onde) =>
        ditosDe(palavra, onde, dados.casa, SINAIS).some((dito) => {
          const onde = ate(dito.caminho, dito.ePadrao);
          if (onde === "acima") {
            return (
              levaTudo && !proprias.some((pasta) => dentroDe(dito.caminho, barras(pasta), true))
            );
          }
          return onde === "dentro" || (onde === "so-ler" && muda);
        }),
      );
    if (ficheiros.some(({ alvo, escreve: grava }) => chega(alvo, grava)))
      return linha || "escrever";
    if (soFala(corrida)) continue;
    const entraComChave = USAM_A_CHAVE.test(programa);
    if (
      args.some(
        (arg, indice) =>
          !(entraComChave && eDoSsh(args, indice)) &&
          (chega(arg, escreve) || /T3CODE_HOME/.test(arg.texto)),
      )
    ) {
      return linha;
    }
    // Run from inside it, a program reaches it without naming it.
    if (
      pastas.some((onde) => onde !== null && ate(onde) === "dentro") &&
      !/^(?:cd|git)$/.test(programa)
    ) {
      return linha;
    }
  }
  for (const { texto, ...resto } of valores) {
    // `GIT_SSH_COMMAND="ssh -i …"`.
    const valor = { ...resto, texto: /^ssh\s/.test(texto) ? semAChaveDoSsh(texto) : texto };
    if (
      falaDaPasta(valor.texto, dados) ||
      ditosDe(valor, null, dados.casa, SINAIS).some(
        (dito) => ate(dito.caminho, dito.ePadrao) === "dentro",
      )
    ) {
      return valor.texto;
    }
  }
  return opacos.find((texto) => falaDaPasta(texto, dados)) ?? null;
};

const CAMPO_DE_CAMINHO =
  /(?:path|paths|file|files|filename|dir|directory|folders?|cwd|pasta|root|uri|source|target|resource|location)$/i;
/** They make a folder somebody's workplace, with everything in it. */
const DAO_UMA_PASTA =
  /^(?:t3_project_(?:create|update|clone)|t3_thread_\w+|create_threads|delegate_task)$/;
const SO_LEEM = new Set(["Read", "Grep", "Glob", "LS", "NotebookRead"]);
/** Claude's own tools for files: the path they are given is a name, letter by letter. */
const DE_FICHEIROS = new Set([...SO_LEEM, "Write", "Edit", "MultiEdit", "NotebookEdit"]);

/**
 * The same for the tools that take paths, whoever makes them. `sinais`: what the tool may read as a
 * pattern in the field of a path; null when nothing.
 */
export const ferramentaProtegida = (
  ferramenta: string,
  argumentos: unknown,
  onde: Pasta,
  dados: DadosDaApp,
  proprias: ReadonlyArray<string>,
  sinais: RegExp | null = DE_FICHEIROS.has(ferramenta) ? null : SINAIS,
): boolean => {
  const le = SO_LEEM.has(ferramenta) || /(?:^|_)(?:read|get|list|view|open)/i.test(ferramenta);
  const ditos = (texto: string, base: Pasta, lidos: RegExp | null): ReadonlyArray<Dito> => [
    ...lugaresDe(texto, base, dados.casa).map((caminho) => ({ caminho, ePadrao: false })),
    ...(lidos === null
      ? []
      : ditosDe({ texto, dinamica: false, parte: false }, base, dados.casa, lidos)),
  ];
  const chega = (texto: string, base: Pasta, lidos = sinais) =>
    ditos(texto, base, lidos).some((dito) => {
      const posicao = alcanceDe(dito, dados, proprias);
      return (
        posicao === "dentro" ||
        (posicao === "so-ler" && !le) ||
        // `Grep` reads every file below.
        (posicao === "acima" &&
          ferramenta === "Grep" &&
          !proprias.some((pasta) =>
            dentroDe(caminhoReal(dito.caminho), caminhoReal(barras(pasta)), true),
          )) ||
        (posicao === "acima" && DAO_UMA_PASTA.test(ferramenta))
      );
    });
  const olhar = (valor: unknown, campo: string, base: Pasta, nivel: number): boolean => {
    if (nivel > 5) return false;
    if (typeof valor === "string") {
      return (CAMPO_DE_CAMINHO.test(campo) || /^file:/i.test(valor)) && chega(valor, base);
    }
    if (Array.isArray(valor)) return valor.some((parte) => olhar(parte, campo, base, nivel + 1));
    if (typeof valor !== "object" || valor === null) return false;
    const objeto = valor as Record<string, unknown>;
    // `Glob` and `Grep` look for a pattern from a folder.
    const daqui = typeof objeto.path === "string" ? lugaresDe(objeto.path, base, dados.casa) : [];
    return Object.entries(objeto).some(
      ([nome, conteudo]) =>
        olhar(conteudo, nome, base, nivel + 1) ||
        (typeof conteudo === "string" &&
          ((ferramenta === "Glob" && nome === "pattern") ||
            (ferramenta === "Grep" && nome === "glob")) &&
          (daqui.length === 0 ? [base] : daqui).some((uma) => chega(conteudo, uma, SINAIS))),
    );
  };
  // `Grep` without a folder looks through the one the chat is in.
  const semPasta =
    ferramenta === "Grep" &&
    typeof (argumentos as { readonly path?: unknown } | null)?.path !== "string";
  return (semPasta && onde !== null && chega(".", onde)) || olhar(argumentos, "", onde, 0);
};

/** What Codex and the others write when they ask to change a file: text, not fields. */
export const textoProtegido = (
  texto: string,
  dados: DadosDaApp,
  onde: Pasta,
  proprias: ReadonlyArray<string>,
  sinais: RegExp = SINAIS,
): boolean =>
  falaDaPasta(texto, dados) ||
  texto
    .split(/[\s"'`]+/)
    .some(
      (parte) =>
        /[\\/]/.test(parte) &&
        ditosDe({ texto: parte, dinamica: false, parte: false }, onde, dados.casa, sinais).some(
          (dito) => alcanceDe(dito, dados, proprias) === "dentro",
        ),
    );
