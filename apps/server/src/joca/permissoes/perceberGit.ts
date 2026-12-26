/**
 * Git runs programs of its own accord: hooks, aliases, filters, pagers and whatever the settings of
 * a repository name. So it is read by subcommand and option, as `tabela.ts` has them, and only in a
 * repository whose own settings start nothing. What it deletes or publishes is told by the rules of
 * `classificar.ts`.
 */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Which files Git has, asked while one command is read.
import * as NodeChildProcess from "node:child_process";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The settings of one repository, read while one command is.
import * as NodeFS from "node:fs";

import { DE_WINDOWS } from "../comandos/pasta.ts";
import { desistir, type Termo, termo } from "../comandos/portaBash.ts";
import type { MedidasDoGit } from "./demora.ts";
import type { Saidas } from "./disco.ts";
import { correDepois } from "./escrever.ts";
import { gastar, lembrar, podeEsperar } from "./orcamento.ts";
import { LER_CHAVES, type Mao, POR_LER } from "./perceber.ts";
import { type Encaixe, encaixar } from "./tabela.ts";

/** They leave a new commit, or other files in the folder, and hooks run before or after. */
const CORREM_GANCHOS =
  /^(?:commit|merge|rebase|pull|push|fetch|checkout|switch|restore|stash|cherry-pick|revert|worktree)$/u;
/** The hooks only those run, and what Husky keeps beside them. */
const GANCHO_DESSES =
  /^(?:(?:pre|post)-(?:commit|merge-commit|merge|rebase|checkout|push|rewrite)|(?:prepare-)?commit-msg|(?:pre-|post-)?applypatch(?:-msg)?|pre-auto-gc|h|husky\.sh|\.gitignore|.*\.sample)$/u;
/** Where a project says its hooks are; only a plain folder of its own is looked at. */
const PASTA_DOS_GANCHOS = /^\s*hookspath\s*=\s*([\w./-]+)\s*$/gimu;
/** Settings that name a program, or a file with more settings. */
const DEFINE_PROGRAMAS =
  /\[\s*(?:alias|include\w*|filter|credential|difftool|mergetool|gpg|pager|browser|man|guitool)\b|(?:^|[\s\]])(?:\w*command|cmd|hookspath|pager|editor|askpass|gitproxy|external|textconv|driver|difffilter|process|clean|smudge|helper|program|uploadpack|receivepack|packobjectshook|vcs|worktree)\s*=|(?:^|[\s\]])fsmonitor\s*=(?!\s*(?:true|false)\b)|=\s*"?\s*(?:ext::|!)/imu;

const existe = (caminho: string) => {
  gastar();
  try {
    NodeFS.lstatSync(caminho);
    return true;
  } catch {
    return false;
  }
};

/** What a file says, unless this command may have changed it. */
const lerDe = (mao: Mao, caminho: string): string | null => {
  const texto = mao.disco.texto(caminho);
  return texto === undefined ? desistir("git: mexido neste comando") : texto;
};

interface Repositorio {
  readonly pasta: string;
  /** What all its worktrees share. */
  readonly dentro: string;
  /** Its branches and tags, on the disk. */
  readonly refs: string;
  /** Some of what it has is only brought from the other computer when it is needed. */
  readonly incompleto: boolean;
  /**
   * Its settings name a program, or it has hooks of its own that this subcommand runs. `muda`: other
   * files come to the folder, and with them the hooks, when they are kept there.
   */
  readonly corre: (subcomando: string, muda: boolean) => boolean;
  /**
   * `status` and `commit` may show the files, or the names below a new folder, without being told,
   * and there is a link here for them to go by.
   */
  readonly dizMais: () => boolean;
  /** Whether what it fetches or sends goes only to other computers, by a name its settings have. */
  readonly saiPor: (remoto: string | undefined) => boolean;
  /** Besides `.gitignore`, the file its settings name for what is ignored. */
  readonly exclui: () => string | null;
}

/** With `https`, `ssh` or `x@y:`. A folder of this computer would run its own hooks and settings. */
const DE_LONGE = /^(?:(?:https?|ssh|git):\/\/|(?:[\w.-]+@)?[\w.-]{2,}:(?![:\\]|\/\/))[^\\]*$/iu;
const valoresDe = (definicoes: string, chave: string) =>
  [
    ...definicoes.matchAll(new RegExp(`(?:^|[\\s\\]])(?:${chave})[ \\t]*=[ \\t]*(.*)$`, "gimu")),
  ].map(([, valor]) => valor!.replace(/^"([^"]*)"\s*$/u, "$1").trim());

/** The one Git itself finds from here, when it is a plain one that this command did not make. */
const repositorioDe = (mao: Mao, daqui: string): Repositorio => {
  const { disco } = mao;
  for (let pasta = daqui; ; pasta = pasta.slice(0, pasta.lastIndexOf("/"))) {
    const git = `${pasta}/.git`;
    if (disco.mudou(pasta) || disco.mudou(git)) desistir("git: feito neste comando");
    if (existe(git)) {
      if (disco.eAtalho(git, "/")) desistir("git");
      let dentro = git;
      let dela = git;
      if (disco.tipo(git) === "ficheiro") {
        const [, para] = /^gitdir:\s*(.+?)\s*$/mu.exec(lerDe(mao, git) ?? "") ?? [];
        const seu = disco.onde(para ?? "", pasta) ?? desistir("git");
        // A worktree or a submodule keeps it inside another `.git`, and only the first shares it.
        const [, principal, qual] =
          /^(.*\/\.git)\/(worktrees\/[^/]+|modules\/.+)$/u.exec(seu) ?? desistir("git");
        const comum = lerDe(mao, `${seu}/commondir`)?.trim();
        const deTodas = qual!.startsWith("worktrees/") ? principal! : seu;
        if (disco.onde(comum ?? ".", seu) !== deTodas) desistir("git");
        if (!existe(`${seu}/HEAD`)) desistir("git");
        dentro = deTodas;
        dela = seu;
      } else if (existe(`${git}/commondir`)) desistir("git");
      // Git goes past a `.git` that is not whole, to the next one up.
      if (!["HEAD", "objects", "refs"].every((nome) => existe(`${dentro}/${nome}`))) {
        desistir("git");
      }
      const definicoes =
        (lerDe(mao, `${dentro}/config`) ?? desistir("git")) +
        [...new Set([dentro, dela])]
          .map((onde) => lerDe(mao, `${onde}/config.worktree`) ?? "")
          .join("\n");
      const ditas = [...definicoes.matchAll(PASTA_DOS_GANCHOS)];
      const deles = ditas.length === 1 ? disco.onde(ditas[0]![1]!, pasta) : null;
      const sabidas = deles === null ? definicoes : definicoes.replace(PASTA_DOS_GANCHOS, "");
      const vemComOsFicheiros =
        deles?.startsWith(`${pasta}/`) === true && !deles.startsWith(`${dentro}/`);
      const ganchos = disco.nomes(deles ?? `${dentro}/hooks`) ?? desistir("git: ganchos");
      const remotos = new Set(
        [...definicoes.matchAll(/\[\s*remote\s+"([^"\\]+)"\s*\]/giu)].map(([, nome]) => nome!),
      );
      /** Where a setting of the person's own leads; null when that cannot be told. */
      const lugarDito = (dito: string, daqui: string) =>
        /^(?:~[^/]|%)/u.test(dito)
          ? null
          : disco.onde(dito.replace(/^~(?=\/)/u, mao.quem.casa), daqui);
      /** More of the person's own may be in a file that anyone here writes, now or by then. */
      const incluiDaqui = () =>
        definicoesDe(pasta)?.some(({ chave, valor, em }) => {
          if (!INCLUI.test(chave)) return false;
          const la = lugarDito(valor, disco.onde(em, pasta) ?? pasta);
          return la === null || mao.nossa(la);
        }) !== false;
      /** By the time it runs someone may have put a hook there, and not been asked. */
      const podeTerOutros = (la: string) =>
        !correDepois(`${la}/x`, mao.quem.casa, mao.quem.pastas) && mao.o.antes.algum();
      /** The person's own may be in the project: then they are files that anyone here writes. */
      const ganchosDela = (corre: (nome: string) => boolean, muda: boolean): boolean => {
        if (ditas.length > 0) return false;
        const vistas = definicoesDe(pasta);
        if (vistas === null) return true;
        const dito = vistas.findLast(({ chave }) => chave === "core.hookspath")?.valor;
        if (dito === undefined) return false;
        const la = lugarDito(dito, pasta);
        if (la !== null && !`${la}/`.startsWith(`${pasta}/`)) return false;
        const seus = la === null || muda || podeTerOutros(la) ? null : disco.nomes(la);
        return seus?.some(corre) !== false;
      };
      return {
        pasta,
        dentro,
        refs: `${dentro}/refs`,
        incompleto: valoresDe(definicoes, "partialclone|promisor").length > 0,
        corre: (subcomando, muda) => {
          // Any other runs whenever Git writes its list of files, a branch or a tag: even in `status`.
          const corre = (nome: string) =>
            !GANCHO_DESSES.test(nome) ||
            (CORREM_GANCHOS.test(subcomando) && !nome.endsWith(".sample"));
          return (
            DEFINE_PROGRAMAS.test(sabidas) ||
            (vemComOsFicheiros && (muda || podeTerOutros(deles))) ||
            ganchos.some(corre) ||
            ganchosDela(corre, muda) ||
            incluiDaqui()
          );
        },
        exclui: () => {
          const dito = definicoesDe(pasta)?.findLast(({ chave }) => chave === "core.excludesfile");
          return dito === undefined ? null : lugarDito(dito.valor, pasta);
        },
        dizMais: () => {
          if (valoresDe(definicoes, "verbose|showuntrackedfiles").length > 0) return true;
          const { fora, tudo } = mao.saidas(pasta, { salta: ".git", ate: MUITAS_PASTAS });
          if (tudo && fora.length === 0) return false;
          return definicoesDe(pasta)?.some(({ chave }) => DIZEM_MAIS.test(chave)) !== false;
        },
        saiPor: (remoto) =>
          (remoto === undefined || remotos.has(remoto)) &&
          valoresDe(definicoes, "(?:push)?url").every((um) => DE_LONGE.test(um)) &&
          valoresDe(definicoes, "remote|pushremote|remote\\.pushdefault|pushdefault").every(
            (um) => um === "." || remotos.has(um),
          ) &&
          // Another address is used instead, or the old files that name one.
          !/\[\s*url\b/iu.test(definicoes) &&
          ["remotes", "branches"].every((um) => disco.nomes(`${dentro}/${um}`)?.length === 0) &&
          // The person's own may say another address, or another remote, for every project.
          definicoesDe(pasta)?.every(({ chave, valor }) =>
            chave.startsWith("url.")
              ? DE_LONGE.test(chave.slice("url.".length, chave.lastIndexOf(".")))
              : /^remote\..+\.(?:push)?url$/u.test(chave)
                ? DE_LONGE.test(valor)
                : !/^(?:remote\.pushdefault|branch\..+\.(?:push)?remote)$/u.test(chave) ||
                  valor === "." ||
                  remotos.has(valor),
          ) === true,
      };
    }
    // A folder laid out like the inside of `.git` is a repository too, settings and all.
    if (existe(`${pasta}/HEAD`)) desistir("git");
    if (pasta === "" || !pasta.includes("/")) return desistir("fora de um repositório");
  }
};

/** `a..b`: what is between two commits is all history. */
const ENTRE_COMMITS = /^\w[\w/~^-]*(?:\.[\w/~^-]+)*\.{2,3}(?:\w[\w/~^.-]*)?$/u;

/** What a subcommand was told, as `mexeNaPasta` looks at it. */
interface Dito {
  readonly opcoes: ReadonlyArray<string>;
  readonly tem: (...nomes: ReadonlyArray<string>) => boolean;
  readonly escritas: ReadonlyArray<string>;
  /** Of these, the ones before a `--`: after it there are only paths. */
  readonly antes: ReadonlyArray<string>;
  /** Whether there is, or may be, a file of that name. */
  readonly haFicheiro: (texto: string) => boolean;
  /** The settings make `status` and `commit` say more than they are asked to. */
  readonly dizMais: () => boolean;
}
interface SoHistoria {
  readonly opcoes: string;
  readonly quando?: (dito: Dito) => boolean;
}
const HISTORIA: SoHistoria = {
  opcoes:
    "-p -w -s -z -# -n -S -G --oneline --stat --graph --all --decorate --name-only --name-status --shortstat --numstat --patch --no-patch --since --until --after --before --author --grep --format --pretty --no-merges --merges --reverse --follow --first-parent --max-count --date --abbrev-commit --no-color --cherry-pick --left-right",
};
/**
 * The forms that for certain show nothing of the files in the folder and change none of them, with
 * every option they may have. Git goes into a Windows junction as into any folder, so with anything
 * else, an option new to `tabela.ts` included, the links are looked at first. `null`: always.
 *
 * @public Read by the tests: each line of Git in the table has to be here.
 */
export const SO_HISTORIA: Readonly<Record<string, SoHistoria | null>> = {
  log: HISTORIA,
  show: HISTORIA,
  // Names, and no more of a folder that is new than its own. With `-v` it is a `diff`.
  status: {
    opcoes: "-b -s -z --short --branch --porcelain",
    quando: ({ escritas, dizMais }) => escritas.length === 0 && !dizMais(),
  },
  diff: {
    opcoes:
      "-b -B -p -R -w -z -U --stat --cached --staged --name-only --name-status --numstat --shortstat --summary --word-diff --color --no-color --ignore-all-space --unified --diff-filter --patch",
    quando: ({ tem, antes, haFicheiro }) =>
      tem("--cached", "--staged") || antes.some((um) => ENTRE_COMMITS.test(um) && !haFicheiro(um)),
  },
  branch: {
    opcoes:
      "-a -r -v -d --show-current --list --all --remotes --merged --no-merged --sort --format",
  },
  // It keeps what `add` took.
  commit: {
    opcoes: "-q -s -m -qm --message --amend --no-edit --allow-empty --signoff --quiet",
    quando: ({ escritas, dizMais }) => escritas.length === 0 && !dizMais(),
  },
  fetch: { opcoes: "-p -q -t -v --all --prune --tags --quiet" },
  push: {
    opcoes:
      "-d -f -q -u -v --set-upstream --tags --force --force-with-lease --delete --dry-run --quiet",
  },
  "ls-remote": { opcoes: "-q --heads --tags" },
  remote: { opcoes: "-v" },
  // A new branch from here changes no file, unless it starts somewhere else.
  checkout: {
    opcoes: "-b -q --quiet",
    quando: ({ tem, escritas }) => tem("-b") && escritas.length === 0,
  },
  switch: {
    opcoes: "-c -q --create --quiet",
    quando: ({ tem, escritas }) => tem("-c", "--create") && escritas.length === 0,
  },
  stash: {
    opcoes: "-p -q -u --include-untracked --stat --quiet",
    quando: ({ escritas }) => /^(?:list|show)$/u.test(escritas[0] ?? ""),
  },
  tag: { opcoes: "-l -n -a -m --list --sort" },
  describe: { opcoes: "--tags --always --dirty --abbrev" },
  "rev-parse": {
    opcoes: "--show-toplevel --abbrev-ref --short --verify --git-dir --is-inside-work-tree",
  },
  "rev-list": { opcoes: "-n --all --count --no-merges --left-right" },
  "ls-files": {
    opcoes: "-c -d -m -s -z --cached --exclude-standard --modified --deleted",
  },
  "ls-tree": { opcoes: "-l -r -t --name-only" },
  shortlog: { opcoes: "-e -n -s --since" },
  // The one file it reads is looked at by its name, as every other word is.
  blame: { opcoes: "-e -s -w -L" },
  reflog: { opcoes: "-# -n" },
  config: { opcoes: "--get --list --local" },
  // Whoever moves a folder looks at its links.
  mv: { opcoes: "-v" },
  rm: { opcoes: "-q -r --cached --quiet", quando: ({ tem }) => tem("--cached") },
  worktree: { opcoes: "", quando: ({ escritas }) => escritas[0] === "list" },
  add: null,
  "cherry-pick": null,
  grep: null,
  merge: null,
  pull: null,
  rebase: null,
  reset: null,
  restore: null,
  revert: null,
  // They make a repository, and are answered before this is asked.
  clone: null,
  init: null,
};
const mexeNaPasta = (sub: string, dito: Dito): boolean => {
  const forma = SO_HISTORIA[sub];
  if (forma === undefined || forma === null) return true;
  const certas = forma.opcoes.split(" ");
  return !dito.opcoes.every((uma) => certas.includes(uma)) || !(forma.quando?.(dito) ?? true);
};

/** `main`, `v1.0~2`, `HEAD^`: the name of one commit, and how far back from it. */
const UM_COMMIT = /^(?!.*(?:\.\.|\/\/))(\w[\w.+/-]*)(?:[~^]\d*)*$/u;
const HEXADECIMAL = /^[\da-f]{4,64}$/iu;
/** The end of `v1.0-3-g1a2b3c4`, that is a commit as well. */
const ACABA_EM_COMMIT = /-g[\da-f]{4,}$/iu;
/** `FETCH_HEAD` and the like: files of Git's own, some with more than one commit in them. */
const DO_PROPRIO_GIT = /^[A-Z]+(?:_[A-Z]+)+$/u;

/**
 * What Git says when it is asked, line by line; null when it cannot, or takes too long. `claro`: a
 * warning, as for a name that is two things, is no answer either.
 */
const perguntarAoGit = (
  pasta: string,
  args: ReadonlyArray<string>,
  claro = false,
  semRelogio?: number,
  ate?: number,
): ReadonlyArray<string> | null =>
  lembrar(`git ${pasta} ${args.join(" ")}`, () => {
    gastar(50);
    // None of these runs a program of the settings, with the one that watches files left out.
    const { status, stdout, stderr } = NodeChildProcess.spawnSync(
      "git",
      ["-c", "core.fsmonitor=false", "-c", "core.warnAmbiguousRefs=true", ...args],
      {
        cwd: pasta,
        encoding: "utf8",
        env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_OPTIONAL_LOCKS: "0" },
        maxBuffer: 1 << 26,
        timeout: podeEsperar(semRelogio, ate),
        windowsHide: true,
      },
    );
    // It is how they say that nothing of that name is there.
    if (status === 1 && stderr === "" && (args[0] === "config" || args.includes("--quiet"))) {
      return [];
    }
    if (status !== 0 || (claro && stderr !== "")) return null;
    return stdout.split(args.includes("-z") ? "\0" : "\n").filter(Boolean);
  });

interface Definicao {
  /** `branch.main.merge`: small letters, but for what is between the first dot and the last. */
  readonly chave: string;
  readonly valor: string;
  /** The folder of the file that says it. */
  readonly em: string;
}
const INCLUI = /^include(?:if\..*)?\.path$/su;
const DIZEM_MAIS = /^(?:commit\.verbose|status\.showuntrackedfiles)$/u;
const AS_QUE_CONTAM =
  "^(commit\\.verbose|status\\.showuntrackedfiles|core\\.(hookspath|symlinks|excludesfile)|commit\\.gpgsign|(gc|maintenance)\\..*|submodule\\.recurse|pull\\.twohead|include(if\\..*)?\\.path|(branch|remote|url)\\..*)$";
/**
 * The settings as Git has them here: those of the project, of the person and of the computer, with
 * the files they include. They may have a password in them, so none goes into a card or a log.
 */
const definicoesDe = (pasta: string): ReadonlyArray<Definicao> | null =>
  perguntarAoGit(pasta, ["config", "-z", "--show-origin", "--get-regexp", AS_QUE_CONTAM])?.flatMap(
    (uma, i, todas) => {
      // Of each two, the first is the file: `file:C:/Users/dev/.gitconfig`.
      if (i % 2 === 0) return [];
      const em = todas[i - 1]!.replace(/^file:/u, "").replace(/[^/\\]*$/u, "");
      const fim = uma.indexOf("\n");
      return fim === -1
        ? [{ chave: uma, valor: "", em }]
        : [{ chave: uma.slice(0, fim), valor: uma.slice(fim + 1), em }];
    },
  ) ?? null;

/** Whether a setting that is a yes or a no may be a yes; one that is not there is a no. */
const podeSerSim = (pasta: string, qual: string): boolean =>
  definicoesDe(pasta)?.some(
    ({ chave, valor }) => chave === qual && !/^(?:false|no|off|0)$/iu.test(valor),
  ) !== false;
/**
 * Whether Git makes real links in a folder of Windows, where it does so only when it is told to; and
 * on their own the agents cannot tell it. Everywhere else it always does.
 */
export const podemVirLigacoes = (pasta: string): boolean =>
  /winsymlinks/iu.test(process.env.MSYS ?? "") ||
  (existe(pasta) && podeSerSim(pasta, "core.symlinks"));

/** The commit of a name; null when Git warns that it is two things. */
const umCommit = (pasta: string, qual: string): string | null => {
  const achado = perguntarAoGit(pasta, ["rev-parse", "--verify", `${qual}^{commit}`], true);
  return achado?.length === 1 ? achado[0]! : null;
};
/**
 * The whole name of what Git itself takes a name for; undefined for a commit by its number, or for
 * nothing at all. Git looks among the files of `.git` first, and there `worktrees/x/HEAD` and
 * `logs/HEAD` are names too, as `fetch_head` is on Windows.
 */
const refDoGit = (pasta: string, nome: string): string | null | undefined => {
  const dito = perguntarAoGit(
    pasta,
    ["rev-parse", "--symbolic-full-name", "--verify", "--quiet", nome],
    true,
  );
  return dito === null || dito.length > 1 ? null : dito[0];
};
const naoENada = (pasta: string, texto: string): boolean =>
  perguntarAoGit(pasta, ["rev-parse", "--verify", "--quiet", texto], true)?.length === 0;
/**
 * The commit Git uses for a name, when it is for certain `HEAD`, a commit by its number, or one branch,
 * here or of a remote, or one tag, and Git says so too. The subcommands do not agree on the rest: null.
 * `adivinha`: with nothing of that name, the subcommand makes a branch from the one of a remote.
 */
const commitDe = (pasta: string, texto: string, adivinha = false): string | null => {
  const nome = UM_COMMIT.exec(texto)?.[1];
  if (nome === undefined || DO_PROPRIO_GIT.test(nome)) return null;
  if (nome === "HEAD") {
    return /^(?:HEAD|refs\/heads\/.+)$/u.test(refDoGit(pasta, nome) ?? "")
      ? umCommit(pasta, texto)
      : null;
  }
  const definicoes = definicoesDe(pasta);
  if (definicoes === null) return null;
  const trazidos = definicoes.flatMap(({ chave, valor }) => {
    const [, remoto] = /^remote\.(.+)\.fetch$/u.exec(chave) ?? [];
    return remoto === undefined ? [] : [{ remoto, valor }];
  });
  const daqui = [
    ...(nome.startsWith("refs/") ? [nome] : []),
    ...["", "heads/", "tags/", "remotes/"].map((onde) => `refs/${onde}${nome}`),
    `refs/remotes/${nome}/HEAD`,
  ];
  const deLa = trazidos.map(({ remoto }) => `refs/remotes/${remoto}/${nome}`);
  const todos = perguntarAoGit(
    pasta,
    [
      "for-each-ref",
      "--ignore-case",
      "--format=%(refname) %(symref)",
      ...new Set([...daqui, ...deLa]),
    ],
    true,
  )?.map((linha) => linha.split(" ") as [string, string]);
  if (todos === undefined) return null;
  /** On some disks a name in other capitals is the same one, and on others it is not. */
  const entre = (nomes: ReadonlyArray<string>) => {
    const iguais = new Set(nomes.map((um) => um.toLowerCase()));
    return todos.filter(([um]) => iguais.has(um.toLowerCase()));
  };
  const [unico, ...mais] = entre(daqui);
  if (unico !== undefined) {
    const [ref, leva] = unico;
    return mais.length === 0 &&
      !HEXADECIMAL.test(nome) &&
      daqui.includes(ref) &&
      /^refs\/(?:heads|tags|remotes)\//u.test(ref) &&
      refDoGit(pasta, nome) === (leva || ref)
      ? umCommit(pasta, texto)
      : null;
  }
  const [trazido, ...outros] = entre(deLa);
  if (trazido === undefined) {
    return HEXADECIMAL.test(nome) && refDoGit(pasta, nome) === undefined
      ? umCommit(pasta, texto)
      : null;
  }
  // With no other thing of that name here, `switch` makes a branch from the only remote with it: the
  // one its settings say, that is the one of that name only when they are as Git makes them.
  return adivinha &&
    outros.length === 0 &&
    deLa.includes(trazido[0]) &&
    nome === texto &&
    !HEXADECIMAL.test(nome) &&
    !ACABA_EM_COMMIT.test(nome) &&
    trazidos.every(
      ({ remoto, valor }) => valor.replace(/^\+/u, "") === `refs/heads/*:refs/remotes/${remoto}/*`,
    ) &&
    naoENada(pasta, nome)
    ? umCommit(pasta, trazido[0])
    : null;
};
/** What `merge` brings with no name: one branch, unless the settings say two, or how to do it. */
const commitDeOrigem = (pasta: string): string | null => {
  const chaves = definicoesDe(pasta)?.map(({ chave }) => chave);
  const juntam = chaves?.filter((chave) => /^branch\..+\.merge$/u.test(chave));
  return juntam !== undefined && new Set(juntam).size === juntam.length
    ? umCommit(pasta, "@{upstream}")
    : null;
};
/** Another way to merge may put the files of one side below a folder of the other. */
const mudaOJuntar = (pasta: string): boolean =>
  definicoesDe(pasta)?.some(({ chave }) =>
    /^(?:pull\.twohead|branch\..+\.mergeoptions)$/u.test(chave),
  ) !== false;

const NOVOS_E_MEXIDOS = "status --porcelain -z -uall --no-renames --ignore-submodules=all".split(
  " ",
);

/**
 * The folders Git may go into, when there are too many in the project to look at each one: those of
 * the files it has, of the ones it would take and of the commit it goes to. Null when that is not
 * known before it runs.
 */
const pastasDoGit = (
  mao: Mao,
  { pasta, refs, corre }: Repositorio,
  sub: string,
  { escritas, antes, tem, haFicheiro }: Dito,
): ReadonlySet<string> | null => {
  // What this command did before may have made another commit, or another branch.
  if (/^(?:pull|rebase)$/u.test(sub) || mao.disco.mudouEm(refs)) return null;
  if (tem("--abort", "--continue", "--skip")) return null;
  // It goes into the repositories inside this one, and what those have is not looked at here.
  if (
    (MUDAM_A_PASTA.test(sub) || /^(?:grep|reset|restore)$/u.test(sub)) &&
    existe(`${pasta}/.gitmodules`) &&
    podeSerSim(pasta, "submodule.recurse")
  ) {
    return null;
  }
  // They say the names of what is ignored, and that is not looked at here.
  if (tem("-i", "--ignored") && /^(?:ls-files|status)$/u.test(sub)) return null;
  if (sub === "ls-files" && !tem("--exclude-standard")) return null;
  const git = (...args: ReadonlyArray<string>) => perguntarAoGit(pasta, args);
  const arvore = (commit: string) => git("ls-tree", "-r", "-d", "--name-only", "-z", commit);

  const levaOsNovos =
    sub === "ls-files" ||
    sub === "status" ||
    (sub === "add" && !tem("-u", "--update")) ||
    (sub === "stash" && tem("-u", "--include-untracked"));
  // To say which are new, `status` may have to pass one that changed by a filter of the settings.
  if (levaOsNovos && (corre("status", false) || mao.disco.mudouEm(pasta, ".gitignore")))
    return null;
  const ficheiros = git("ls-files", "-z");
  if (ficheiros === null) return null;
  // Twice as fast here as `ls-files --others`.
  const mexidos = levaOsNovos ? git(...NOVOS_E_MEXIDOS) : [];
  if (mexidos === null) return null;
  const pastas = new Set<string>();
  for (const um of [...ficheiros, ...mexidos.map((linha) => linha.slice(3))]) {
    for (let i = um.lastIndexOf("/"); i > 0; i = um.lastIndexOf("/", i - 1)) {
      const acima = um.slice(0, i);
      if (pastas.has(acima)) break;
      pastas.add(acima);
    }
  }

  const [qual] = escritas;
  let para: ReadonlyArray<string | null> = [];
  /** Where the two sides of a merge come from. */
  let base: string | undefined;
  switch (sub) {
    case "checkout":
    case "switch":
      if (qual !== undefined) para = [commitDe(pasta, qual, true)];
      break;
    case "worktree":
      // With no branch said, it takes the one with the name of the folder, if there is one.
      if (escritas[2] !== undefined) para = [commitDe(pasta, escritas[2])];
      else para = [tem("-b") ? "HEAD" : null];
      break;
    case "restore":
      para = ["HEAD"];
      break;
    case "reset": {
      // Its first word is a commit or, like the others, a path: then they are as in this one.
      const [primeira] = antes;
      const commit = primeira === undefined ? "HEAD" : commitDe(pasta, primeira);
      const caminho = commit === null && haFicheiro(primeira!) && naoENada(pasta, primeira!);
      para = ["HEAD", caminho ? "HEAD" : commit];
      break;
    }
    case "merge": {
      if (mudaOJuntar(pasta)) return null;
      const outro = qual === undefined ? commitDeOrigem(pasta) : commitDe(pasta, qual);
      const comuns = outro === null ? null : git("merge-base", "--all", "HEAD", outro);
      if (comuns?.length !== 1) return null;
      [para, base] = [[outro], comuns[0]!];
      break;
    }
    case "cherry-pick":
    case "revert": {
      const commit = escritas.length === 1 ? commitDe(pasta, qual!) : null;
      if (commit === null) return null;
      const anterior = `${commit}^1`;
      [para, base] = sub === "revert" ? [[anterior], commit] : [[commit], anterior];
      break;
    }
    case "stash":
      if (/^(?:pop|apply)$/u.test(qual ?? "")) {
        const guardado = umCommit(pasta, "refs/stash");
        if (guardado === null) return null;
        [para, base] = [[guardado], `${guardado}^1`];
        // The files that were new are a third commit, when there were any.
        const deQuem = git("rev-list", "--parents", "-n", "1", guardado)?.[0];
        if (deQuem === undefined) return null;
        const novos = deQuem.split(" ")[3];
        if (novos !== undefined) para = [guardado, novos];
      } else para = ["HEAD"];
  }
  const deLa = new Set<string>();
  for (const um of para) {
    const dele = um === null ? null : arvore(um);
    if (dele === null) return null;
    for (const la of dele) deLa.add(la);
  }
  if (base !== undefined) {
    // A folder only one side still has may have been renamed in the other: Git then puts the new
    // files of the first in the second's, in folders neither of them names.
    const daqui = new Set(ficheiros);
    const daBase = arvore(base);
    if (daBase?.every((um) => deLa.has(um) === (pastas.has(um) || daqui.has(um))) !== true) {
      return null;
    }
  }
  return new Set([...pastas, ...deLa]);
};

/** A quarter of what a decision may look at; past it, Git says which folders matter. */
const MUITAS_PASTAS = 1000;

const semLigacoesParaFora = (
  mao: Mao,
  repositorio: Repositorio,
  inicio: string,
  sub: string,
  dito: Dito,
) => {
  const { pasta } = repositorio;
  if (!`${inicio}/`.startsWith(`${pasta}/`)) desistir("git: fora do repositório");
  const ver = ({ fora, tudo }: Saidas): boolean => {
    // Only Windows has links that Git takes for what is at the other end. Elsewhere one to a file is
    // a file to it, as the `python` of every environment.
    if (fora.some((la) => DE_WINDOWS.test(pasta) || mao.disco.tipo(la) !== "ficheiro")) {
      desistir("git: ligação para fora");
    }
    return tudo;
  };
  if (ver(mao.saidas(inicio, { salta: ".git", ate: MUITAS_PASTAS }))) return;
  // The links were not all seen, and by then the branch, or what is ignored, may be another.
  if (mao.o.antes.podemMudar()) desistir("git: depois de uma espera");
  const pastas = pastasDoGit(mao, repositorio, sub, dito) ?? desistir("git: pasta grande demais");
  // Git may have kept the name with other capitals than the folder has now.
  const aqui = inicio.slice(pasta.length + 1).toLowerCase();
  const la = (um: string) => `${um.toLowerCase()}/`.startsWith(`${aqui}/`);
  ver(
    mao.saidas(pasta, {
      so: aqui === "" ? pastas : [...pastas].filter(la),
    }),
  );
};

/** The files in the folder are others afterwards, links among them. */
const MUDAM_A_PASTA = /^(?:checkout|switch|cherry-pick|merge|pull|rebase|revert|stash)$/u;
const FALAM_COM_OUTRO = /^(?:fetch|pull|push|ls-remote)$/u;
/** After any other, what a branch leads to may be another commit. */
const DEIXAM_OS_RAMOS =
  /^(?:add|blame|config|describe|diff|grep|log|ls-files|ls-remote|ls-tree|reflog|remote|rev-list|rev-parse|shortlog|show|status)$/u;

/** Of the files that changed or are new, the bytes `git add` may have to go through. */
const quantoJunta = (mao: Mao, { pasta }: Repositorio): number => {
  const mexidos = perguntarAoGit(pasta, NOVOS_E_MEXIDOS);
  if (mexidos === null || mexidos.length > 500) return Infinity;
  return mexidos.reduce((total, linha) => {
    // One that was deleted has nothing to be read.
    if (/^.?D/u.test(linha)) return total;
    return total + mao.disco.tamanho(`${pasta}/${linha.slice(3)}`, true);
  }, 0);
};

/** Git goes through all it has, and does not end before that, when there is this much by itself. */
const MUITO_SOLTO = 20;
const MUITOS_PACOTES = 45;
/** With no more than this, to look for a name in all its history takes less than a second. */
const MAX_PACOTES = 20_000_000;
/** Compared with a file of any size, this much takes less than a second. */
const ESCREVE_POUCO = 100_000;
/**
 * For what is asked only to know how long it takes. Another request takes more than half a second to
 * be decided and to run, so with a clock this waits for less.
 */
const LOGO_MS = 3000;
const LOGO_COM_RELOGIO = 400;

/**
 * What a step takes depends on what the files say: to compare two of 2 MB may take a minute. So Git
 * is asked to do the same, and has to end in the time a decision has. The steps before were quick,
 * and wrote no more than they went through.
 */
const medir = (
  mao: Mao,
  repositorio: Repositorio,
  sub: string,
  { opcoes }: Encaixe,
  pasta: string,
  { tem, escritas, antes, haFicheiro }: Dito,
): MedidasDoGit => {
  const { disco } = mao;
  const mudaramFicheiros = disco.mudouFicheiros(repositorio.pasta);
  const mudouRamos = disco.mudouEm(repositorio.refs);
  const incerto =
    // What was ignored may be new by then.
    disco.mudouEm(repositorio.pasta, ".gitignore") ||
    // It goes into the repositories inside this one.
    existe(`${repositorio.pasta}/.gitmodules`);
  const commits = () => antes.filter((um) => !haFicheiro(um));
  const logo = (args: ReadonlyArray<string>) =>
    perguntarAoGit(pasta, args, false, LOGO_MS, LOGO_COM_RELOGIO) !== null;
  const depois = escritas.slice(antes.length);
  const palavras = [...antes, ...(depois.length > 0 ? ["--", ...depois] : [])];
  // Ignoring blanks makes it slower.
  const comoCompara = opcoes.flatMap(([qual]) =>
    /^(?:-[wb]|--ignore-all-space)$/u.test(qual) ? [qual] : [],
  );
  // `--shortstat` takes less than half of what it takes to show the changes.
  const compara = (qual: string, ...args: ReadonlyArray<string>) =>
    logo([qual, "-p", "--no-ext-diff", "--no-textconv", ...comoCompara, ...args]);
  return {
    commits,
    caminhos: () => escritas.length > commits().length,
    mexidos: () => (incerto ? Infinity : quantoJunta(mao, repositorio)),
    dizLogo: () => !incerto && logo([...NOVOS_E_MEXIDOS, "-b"]),
    comparaLogo: () => {
      if (sub === "log" || sub === "show") {
        const quais = opcoes.flatMap(([qual, valor]) =>
          /^(?:-n|-#|--max-count)$/u.test(qual)
            ? [`-n${Number(valor?.alvo.texto)}`]
            : /^--(?:all|first-parent)$/u.test(qual)
              ? [qual]
              : [],
        );
        // Of a merge, `show` compares each side.
        const lados = sub === "show" ? ["-m"] : [];
        return !mudouRamos && compara(sub, "--format=", ...lados, ...quais, ...palavras);
      }
      if (incerto || (mudouRamos && commits().length > 0)) return false;
      if (mudaramFicheiros && mao.o.antes.bytes() > ESCREVE_POUCO) return false;
      if (sub === "diff" && !tem("--cached", "--staged")) return compara("diff", ...palavras);
      // An `add` of this command may have taken more by then.
      const de = sub === "diff" ? palavras : [];
      return (
        compara("diff", "--cached", ...de) &&
        compara("diff", ...(sub === "diff" && commits().length > 0 ? [] : ["HEAD"]), ...de)
      );
    },
    soGuarda: () =>
      // To sign it, a program may wait for the person's password.
      !podeSerSim(repositorio.pasta, "commit.gpgsign") &&
      definicoesDe(repositorio.pasta)?.some(({ chave }) => /^(?:gc|maintenance)\./u.test(chave)) ===
        false &&
      (disco.nomes(`${repositorio.dentro}/objects/17`)?.length ?? Infinity) <= MUITO_SOLTO &&
      (disco.nomes(`${repositorio.dentro}/objects/pack`)?.length ?? Infinity) <= MUITOS_PACOTES * 3,
  };
};

/**
 * Whether a folder laid out as a repository may come to be in this one; null when that takes long to
 * know. Nobody writes a `HEAD` unasked, nor moves a folder with one, so only a commit may have it.
 */
const podeVirUm = (mao: Mao, { pasta, dentro }: Repositorio): boolean | null => {
  const { disco } = mao;
  const pacotes = disco.nomes(`${dentro}/objects/pack`) ?? [];
  const bytes = pacotes.reduce((n, um) => n + disco.tamanho(`${dentro}/objects/pack/${um}`), 0);
  const soltos = disco.nomes(`${dentro}/objects/17`)?.length ?? 0;
  if (bytes > MAX_PACOTES || soltos > MUITO_SOLTO) return null;
  const buscados = existe(`${dentro}/FETCH_HEAD`) ? lerDe(mao, `${dentro}/FETCH_HEAD`) : "";
  const commits = buscados?.match(/^[\da-f]{40,64}/gmu) ?? [];
  if (buscados === null || commits.length > MUITO_SOLTO) return null;
  const historia = ["log", "--all", "--reflog", "--full-history", "-n1", "--format=%h", ...commits];
  const vieram = perguntarAoGit(pasta, [...historia, "--", ":(glob,icase)**/HEAD"], false, LOGO_MS);
  return vieram && vieram.length > 0;
};

/** `medidas`: null when what it takes is not known. */
export const gitEm = (
  mao: Mao,
): { readonly encaixe: Encaixe; readonly medidas: MedidasDoGit | null } => {
  let { args } = mao.o;
  let pasta = mao.onde(termo("."));
  for (;;) {
    const [opcao, valor] = args.map(({ texto }) => texto);
    if (opcao === "--no-pager") args = args.slice(1);
    else if (opcao === "-c" && valor === "core.pager=cat") args = args.slice(2);
    else if (opcao === "-C" && valor !== undefined) {
      pasta = noSitio(mao, args[1]!, pasta);
      if (mao.alcance(pasta) === "dentro") mao.recusar();
      args = args.slice(2);
    } else break;
  }
  const encaixe = encaixar("git", args, mao.o.noTubo);
  const { nome, opcoes, palavras, tem } = encaixe;
  const sub = nome.slice("git ".length);
  const escritas = palavras.map(({ alvo }) => alvo.texto);
  const daqui = (alvo: Termo) => termo(noSitio(mao, alvo, pasta));
  // After an option `list` and `show` are folders, and what is done is a `push`.
  if (sub === "stash" && escritas.length > 0 && args[1]!.texto !== escritas[0]) {
    desistir("git stash");
  }

  if (sub === "init") {
    // Even in a folder that is there, it makes a new one inside.
    const nova = daqui(palavras[0]?.alvo ?? termo(".")).texto;
    mao.destino(termo(`${nova}/x`));
    mao.disco.criar(`${nova}/.git`, "incerta");
    return { encaixe, medidas: null };
  }
  if (sub === "clone") {
    const [de, para] = palavras.map(({ alvo }) => alvo);
    const nova = daqui(para ?? termo(/([^/:]+?)(?:\.git)?\/*$/u.exec(de!.texto)![1]!));
    if (mao.disco.tipo(nova.texto) !== "nada") desistir("git clone");
    // Git looks for a folder of that name first: `https:/exemplo.pt/x`.
    const pastaIgual = `${pasta}/${de!.texto.split("/")[0]}`;
    if (existe(pastaIgual) || mao.disco.mudou(pastaIgual)) desistir("git clone");
    mao.disco.criar(mao.destino(nova, null), "incerta");
    return { encaixe, medidas: null };
  }

  const repositorio = repositorioDe(mao, pasta);
  if (mao.alcance(repositorio.pasta) !== null) desistir("git");
  // A branch may bring a folder laid out as a repository, whose settings name a program: Git takes it
  // for one when it starts in there.
  const { antes: feitos } = mao.o;
  if (pasta !== repositorio.pasta && feitos.algum()) {
    // With the others held back, only a step of this command may have brought it.
    const presos = mao.quem.emCurso?.presos === true;
    if (!presos || mao.disco.mudouFicheiros(repositorio.pasta)) {
      const vem = (!presos && feitos.muitoTarde()) || podeVirUm(mao, repositorio);
      if (vem ?? feitos.tarde()) desistir("git: depois de uma espera");
    }
  }
  const daLa = (real: string) =>
    real === repositorio.pasta || real.startsWith(`${repositorio.pasta}/`);
  // Outside the repository, `git diff` and the like read any file they are given.
  for (const { tipo, alvo } of palavras) {
    if (tipo !== "R" || alvo.texto.includes(":")) {
      if (/^[A-Za-z]:|^[~/]/u.test(alvo.texto) && tipo === "R") desistir(alvo.texto);
      continue;
    }
    const real = noSitio(mao, alvo, pasta);
    if (!daLa(real) && mao.disco.tipo(real) !== "nada") desistir("git: fora do repositório");
  }
  const fala = sub === "remote" ? escritas[0] === "show" : FALAM_COM_OUTRO.test(sub);
  if (fala && !repositorio.saiPor(palavras.find(({ tipo }) => tipo === "X")?.alvo.texto)) {
    desistir("git: destino");
  }
  const tracos = args.findIndex(({ texto }) => texto === "--");
  const dito: Dito = {
    opcoes: opcoes.map(([qual]) => qual),
    tem,
    escritas,
    antes:
      tracos === -1
        ? escritas
        : escritas.slice(0, Math.max(0, escritas.length - (args.length - tracos - 1))),
    haFicheiro: (texto) => mao.disco.tipo(noSitio(mao, termo(texto), pasta)) !== "nada",
    dizMais: repositorio.dizMais,
  };
  const medidas = repositorio.incompleto
    ? null
    : medir(mao, repositorio, sub, encaixe, pasta, dito);
  const mexe = mexeNaPasta(sub, dito);
  if (mexe || feitos.algum()) {
    for (const la of [repositorio.pasta, repositorio.dentro]) mao.quem.emCurso?.apoios.add(la);
    const exclui = mao.quem.emCurso?.excluiu && repositorio.exclui();
    if (exclui) mao.quem.emCurso?.excluiu?.(exclui);
  }
  if (mexe) {
    // These two go only where they are told, when that is one plain name of something that is
    // there. Git opens a wildcard itself, in the folders that are ignored and past the links.
    const soLa =
      /^(?:add|rm)$/u.test(sub) &&
      palavras.length > 0 &&
      palavras.every(
        ({ alvo }) =>
          alvo.sob === undefined &&
          !/[*?[\\:]/u.test(alvo.texto) &&
          /^(?:ficheiro|pasta)$/u.test(mao.disco.tipo(noSitio(mao, alvo, pasta))),
      );
    for (const inicio of soLa
      ? new Set(palavras.map(({ alvo }) => noSitio(mao, alvo, pasta)))
      : [repositorio.pasta]) {
      semLigacoesParaFora(mao, repositorio, inicio, sub, dito);
    }
  }
  switch (sub) {
    case "checkout":
      // A name that is a file too: its changes would be lost.
      if (escritas.some((um) => mao.disco.tipo(noSitio(mao, termo(um), pasta)) !== "nada")) {
        desistir("git checkout");
      }
      break;
    case "config": {
      const [qual, valor] = escritas;
      if (valor !== undefined && !/^user\.(?:name|email)$/iu.test(qual!)) desistir("git config");
      // Whole, it has the addresses and helpers of every project, with a key in some.
      if (tem("--list") && !tem("--local")) mao.pede("access", LER_CHAVES);
      return { encaixe, medidas };
    }
    case "restore":
      if (!tem("--staged")) desistir("git restore");
      break;
    case "mv":
      mao.mover(
        palavras.slice(0, -1).map(({ alvo }) => ({ ...alvo, ...daqui(alvo) })),
        { ...palavras.at(-1)!.alvo, ...daqui(palavras.at(-1)!.alvo) },
        false,
      );
      break;
    case "rm":
      if (!tem("--cached")) for (const { alvo } of palavras) mao.apagar(daqui(alvo));
      break;
    case "stash":
      // The changes leave the person's files; in its own project that is ordinary work.
      if (mao.quem.projeto === null && !/^(?:list|show)$/u.test(escritas[0] ?? "")) {
        mao.pede("access", "files");
      }
      break;
    case "worktree": {
      const [qual, nova] = palavras.map(({ alvo }) => alvo);
      if (qual!.texto === "list") return { encaixe, medidas };
      const onde = daqui(nova ?? desistir("git worktree"));
      if (mao.disco.tipo(onde.texto) !== "nada") desistir("git worktree");
      mao.disco.criar(mao.destino(onde, null), "incerta");
    }
  }
  const muda = mexe && MUDAM_A_PASTA.test(sub);
  const corre = repositorio.corre(sub, muda || (mexe && sub === "worktree"));
  if (corre) {
    const { projeto } = mao.quem;
    const la = projeto === null ? null : mao.disco.onde(projeto, "/");
    const seu = la !== null && (daLa(la) || `${repositorio.pasta}/`.startsWith(`${la}/`));
    mao.pede("access", seu ? `programs:git:${sub}@${projeto}` : POR_LER);
  }
  if (!DEIXAM_OS_RAMOS.test(sub)) mao.disco.criar(`${repositorio.refs}/x`, "ficheiro");
  if (muda) mao.disco.criar(repositorio.pasta, "mexida");
  return { encaixe, medidas: corre ? null : medidas };
};

const noSitio = (mao: Mao, { texto }: Termo, pasta: string): string =>
  mao.disco.onde(texto, pasta) ?? desistir("git");
