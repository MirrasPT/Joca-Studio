/**
 * The disk is looked at when a command arrives, and each step runs when the ones before it have
 * ended. Another request may change the disk in between: with `sleep 25; git merge x`, there are 25
 * seconds to make `x` another branch. So what is decided by the disk goes ahead only after steps
 * that are known to end at once. This says which: never the other way, a list of the slow ones.
 */
import type { Termo } from "../comandos/portaBash.ts";
import type { Encaixe } from "./tabela.ts";

/** Inside the shell: any number of them is nothing. */
const DA_SHELL = /^(?:echo|printf|pwd|true|false|test)$/u;
/** They do one small thing to each word. */
const UMA_COISA =
  /^(?:mkdir|rmdir|touch|chmod|date|whoami|hostname|uname|arch|nproc|id|which|where|type|command|basename|dirname|realpath|readlink|stat)$/u;
/** Once through what they are given, that has to be small. */
const DE_UMA_VEZ = /^(?:cat|head|tail|wc|nl|sort|uniq|cut|tr|sed|grep|egrep|fgrep|rg)$/u;
/** To say its version, `npm` first starts Node, and `docker` looks for its add-ons. */
export const VERSAO_LOGO = /^(?:git|node|python|bash|sh|zsh)$/u;

/**
 * What Git does here with little to go through, whatever the repository has: the names of branches,
 * its list of files, one tree. With another option it may go back through all that history has, as
 * `branch -v` and `describe` do.
 */
const DO_GIT: Readonly<Record<string, RegExp>> = {
  branch: /^(?:-[ar]|--(?:show-current|list|all|remotes))$/u,
  config: /^--(?:get|list|local)$/u,
  "ls-files": /^(?:-[csz]|--(?:cached|exclude-standard))$/u,
  "ls-tree": /^(?:-[rt]|--name-only)$/u,
  reflog: /^-[#n]$/u,
  remote: /^-v$/u,
  "rev-parse": /^--(?:show-toplevel|abbrev-ref|short|verify|git-dir|is-inside-work-tree)$/u,
  stash: /^$/u,
  tag: /^(?:-[ln]|--list)$/u,
  worktree: /^$/u,
};
/** With these it only says what changed, and Git itself is asked how long that takes. */
const DO_QUE_MUDOU: Readonly<Record<string, RegExp>> = {
  status: /^(?:-[bsuz]|--(?:short|branch|porcelain))$/u,
  diff: /^(?:-[bBpRwzU]|--(?:stat|cached|staged|name-only|name-status|numstat|shortstat|summary|color|no-color|ignore-all-space|unified|diff-filter|patch))$/u,
};
/** What `log` and `show` do with the names of the commits alone, up to a number of them. */
const SO_NOMES =
  /^(?:-[n#sz]|--(?:max-count|oneline|all|decorate|format|pretty|reverse|first-parent|date|abbrev-commit|no-color|no-patch))$/u;
const COM_FICHEIROS = /^(?:-[pw]|--(?:stat|name-only|name-status|shortstat|numstat|patch))$/u;
/** More than this is a walk through history. */
const MAX_COMMITS = 100;
/** Fields that are in the commit itself: `%(describe)` looks for a tag through all that is behind. */
const CAMPOS =
  /^(?:[^%]|%(?:[HhTtPpsbBfndD%]|[ac][nNeEdDrtiIsSh]|C(?:red|green|blue|reset|\([\w ,#]+\))))*$/u;
/** `main`, `HEAD~2`: one commit, and not one to be looked for, as `a..b` and `HEAD^{/text}` are. */
const UM_COMMIT = /^(?!.*\.\.)\w[\w./-]*(?:[~^]\d{0,2}){0,3}$/u;

/**
 * What a step may take: nothing at all, null; a moment, and the bytes it goes through; or nobody
 * knows, `Infinity`. `longo`: a small commit, or a search through a few files, takes up to a second or
 * two when the computer is busy, and that is enough for another request to go by.
 */
export type Demora = number | { readonly longo: number } | null;
/** The steps before one: whether they may take long, and all the bytes they go through. */
export interface Antes {
  /** Whether any of them takes a moment, or more. */
  readonly algum: () => boolean;
  readonly tarde: () => boolean;
  /** The same, when what others may change matters: never, while they are held back. */
  readonly podemMudar: () => boolean;
  /** The same, when nothing that is made in the time of a `longo` matters. */
  readonly muitoTarde: () => boolean;
  readonly bytes: () => number;
}

/** What Git goes through in this repository. Only asked when something later depends on it. */
export interface MedidasDoGit {
  /** The words, before a `--`, that are no file here: Git takes each for a commit. */
  readonly commits: () => ReadonlyArray<string>;
  /** Whether there are paths among them. */
  readonly caminhos: () => boolean;
  /** The bytes of what changed or is new. */
  readonly mexidos: () => number;
  /** Whether Git says what changed in the time a decision has. */
  readonly dizLogo: () => boolean;
  /** Whether Git compares the files this step shows in the time a decision has. */
  readonly comparaLogo: () => boolean;
  /** Whether nothing else starts after a commit. */
  readonly soGuarda: () => boolean;
}
export interface Medidas {
  /** The bytes of a plain file; `Infinity` when that is not known. */
  readonly de: (alvo: Termo) => number;
  /** The bytes of all there is below a folder, looked at only when it matters. */
  readonly deTudo: (alvo: Termo) => () => number;
  /** Null: a program of the settings may run, or nothing is known. */
  readonly git: MedidasDoGit | null;
}
const MAX_BYTES = 5_000_000;
const MAX_PROCURA = 1_000_000;
/** What a pattern that repeats goes through in a moment, were it all one line. */
const MAX_REPETIDO = 20_000;

/** Whether it ends at once, or the bytes it goes through; as a function, when that takes looking. */
type Acaba = boolean | number | (() => boolean | number);

const doGit = (sub: string, { opcoes, palavras, tem }: Encaixe, git: MedidasDoGit): boolean => {
  const [primeira = ""] = palavras.map(({ alvo }) => alvo.texto);
  const so = (certas: RegExp | undefined) =>
    certas !== undefined && opcoes.every(([qual]) => certas.test(qual));
  const umCommit = (texto: string) => UM_COMMIT.test(texto);
  switch (sub) {
    case "add":
      return git.mexidos() <= MAX_BYTES;
    case "commit":
      return (
        // With no message, it waits for the person to write one.
        tem("-m", "-am", "-qm", "--message", "--no-edit") &&
        git.soGuarda() &&
        git.mexidos() <= MAX_BYTES &&
        git.comparaLogo()
      );
    case "status":
      return so(DO_QUE_MUDOU[sub]) && git.dizLogo();
    case "diff":
      return (
        so(DO_QUE_MUDOU[sub]) && !git.commits().some((um) => /[{@]/u.test(um)) && git.comparaLogo()
      );
    case "log":
    case "show": {
      const quantos = opcoes.flatMap(([qual, valor]) =>
        /^(?:-n|-#|--max-count)$/u.test(qual) ? [Number(valor?.alvo.texto)] : [],
      );
      // With a number `show` goes from one commit to the next as well.
      const anda = sub === "log" || quantos.length > 0;
      const mostra = sub === "show" || opcoes.some(([qual]) => COM_FICHEIROS.test(qual));
      return (
        opcoes.every(
          ([qual, valor]) =>
            (SO_NOMES.test(qual) || COM_FICHEIROS.test(qual)) &&
            (!/^--(?:format|pretty)$/u.test(qual) || CAMPOS.test(valor?.alvo.texto ?? "")),
        ) &&
        (anda
          ? quantos.length > 0 && quantos.every((um) => um >= 0 && um <= MAX_COMMITS)
          : !tem("--all")) &&
        git.commits().every((um) => umCommit(anda ? um : um.replace(/:.*$/su, ""))) &&
        // With a path, it goes back until it has found that many.
        ((!mostra && !(anda && git.caminhos())) || git.comparaLogo())
      );
    }
    case "remote":
      return so(DO_GIT[sub]) && primeira !== "show";
    case "stash":
    case "worktree":
      return so(DO_GIT[sub]) && primeira === "list";
    case "tag":
      return so(DO_GIT[sub]) && (palavras.length === 0 || tem("-l", "--list"));
    case "ls-tree":
      return so(DO_GIT[sub]) && umCommit(primeira);
    case "rev-parse":
      return so(DO_GIT[sub]) && git.commits().every(umCommit);
    default:
      return so(DO_GIT[sub]);
  }
};

export const demoraDe = (encaixe: Encaixe, noTubo: boolean, medidas: Medidas): (() => Demora) => {
  const { nome, opcoes, palavras, tem } = encaixe;
  if (DA_SHELL.test(nome)) return () => null;
  const alvos = palavras.map(({ alvo }) => alvo);
  const quanto = (ficheiros: ReadonlyArray<Termo>) =>
    ficheiros.reduce((total, um) => total + medidas.de(um), 0);
  let longo =
    nome === "git commit" ||
    // To compare what each commit changed; the names alone are nothing.
    (/^git (?:log|show)$/u.test(nome) &&
      (nome === "git show" || opcoes.some(([qual]) => COM_FICHEIROS.test(qual))));
  const emTudo = (onde: ReadonlyArray<Termo>) => {
    const tudo = onde.map(medidas.deTudo);
    longo = true;
    return () => tudo.reduce((total, um) => total + um(), 0);
  };
  const acaba = (): Acaba => {
    if (UMA_COISA.test(nome)) return true;
    if (nome.startsWith("git ")) {
      const { git } = medidas;
      return git !== null && (() => doGit(nome.slice("git ".length), encaixe, git));
    }
    if (DE_UMA_VEZ.test(nome)) {
      const ficheiros = palavras.filter(({ tipo }) => tipo === "L").map(({ alvo }) => alvo);
      const padroes = [...palavras, ...opcoes.flatMap(([, valor]) => valor ?? [])].filter(
        ({ tipo }) => /^[ST]$/u.test(tipo),
      );
      // With groups, or read by Perl's rules, a few letters may be tried in endless ways. So may a
      // number of times; `a*c` goes through a long line once for each letter.
      if (tem("-P") || (nome !== "rg" && padroes.some(({ alvo }) => /[({]/u.test(alvo.texto)))) {
        return false;
      }
      const repete = padroes.some(({ alvo }) => /[*+{]/u.test(alvo.texto));
      if (repete && (noTubo || quanto(ficheiros) > MAX_REPETIDO)) return false;
      // Until someone writes, or sends the end, it waits.
      if (!noTubo && ficheiros.some(({ texto }) => texto === "-")) return false;
      if (nome === "rg" || (nome.endsWith("grep") && tem("-r", "--recursive"))) {
        if (tem("-L", "--follow", "-R")) return false;
        // Only `rg` looks at what comes by the pipe before it goes to the folder.
        const doTubo = noTubo && nome === "rg";
        return emTudo(ficheiros.length > 0 || doTubo ? ficheiros : [{ texto: "." }]);
      }
      return (ficheiros.length > 0 || noTubo) && !tem("-R") && quanto(ficheiros);
    }
    switch (nome) {
      case "ls":
        return !tem("-R");
      case "find":
        // Few files as well as few folders.
        return () =>
          (alvos.length > 0 ? alvos : [{ texto: "." }]).every(
            (um) => medidas.deTudo(um)() < Infinity,
          );
      case "cp":
      case "mv":
        return quanto(alvos.slice(0, -1));
      case "rm":
        // To take away many files is slower than to read them.
        if (!tem("-r", "-R", "--recursive")) return true;
        const tudo = emTudo(alvos);
        return () => {
          const bytes = tudo();
          longo = bytes > 0;
          return bytes;
        };
      default:
        return false;
    }
  };
  const logo = acaba();
  return () => {
    const visto = typeof logo === "function" ? logo() : logo;
    const bytes = typeof visto === "number" ? visto : visto ? 0 : Infinity;
    if (bytes > (longo ? MAX_PROCURA : MAX_BYTES)) return Infinity;
    return longo ? { longo: bytes } : bytes;
  };
};

/** Many moments are a long time as well. */
const MAX_POUCOS = 8;

/**
 * Goes along a command, step by step. What a step takes is only looked at when something after it
 * depends on that, as looking takes time too.
 */
export const contarDemora = (presos = false) => {
  let ate = () => ({ passos: 0, bytes: 0, longos: false });
  return {
    antes: (): Antes => {
      const la = ate;
      const muitoTarde = () => la().passos > MAX_POUCOS;
      const tarde = () => muitoTarde() || la().longos;
      return {
        algum: () => la().passos > 0,
        tarde,
        podemMudar: () => !presos && tarde(),
        muitoTarde,
        bytes: () => la().bytes,
      };
    },
    passou: (demora: () => Demora) => {
      const la = ate;
      let soma: ReturnType<typeof ate> | undefined;
      ate = () => {
        if (soma === undefined) {
          soma = la();
          const quanto = soma.passos > MAX_POUCOS ? null : demora();
          if (quanto !== null) {
            const longo = typeof quanto === "object";
            const bytes = longo ? quanto.longo : quanto;
            soma = {
              passos: soma.passos + (bytes === Infinity ? Infinity : 1),
              bytes: soma.bytes + bytes,
              longos: soma.longos || longo,
            };
          }
        }
        return soma;
      };
    },
  };
};

/** Until someone writes, or sends the end, it waits: and only then goes to its other files. */
export const ESPERA_ENTRADA = /^(?:-|\/dev\/(?:stdin|tty))$/u;
