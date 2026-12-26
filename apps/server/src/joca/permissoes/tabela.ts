/**
 * Every program that goes ahead without asking, with each option in the exact form it may have and
 * the kind of each word. A form belongs here only when it runs nothing, takes no name of a file
 * from data, and writes no file but its `W`, `D` and `G` words. How a line is read: `formaDe`.
 */
import { desistir, type Termo } from "../comandos/portaBash.ts";

/** What each kind of word has to look like. A path that a wildcard became is never one of these. */
const TEXTOS: Readonly<Record<string, RegExp>> = {
  /** Any text: it is only searched for, printed or kept as a message. */
  T: /^/u,
  /** Text that no program takes for the name of a file with more of it. */
  J: /^(?![@-])/u,
  N: /^[-+]?\d{1,9}$/u,
  /** A plain word: a colour, a format, a list of fields. */
  P: /^[\w.,%+=][\w.,%+=:-]*$/u,
  S: new RegExp(sed(), "u"),
  F: new RegExp(jq(), "u"),
  M: /^(?:[ugoa]*[+=][rwxX]+(?:,[ugoa]*[+=][rwxX]+)*|[0-7]{3,4})$/u,
  /** A branch or a tag. */
  B: /^(?!.*(?:\.\.|\/\/))[A-Za-z0-9][\w.+/-]*$/u,
  /** What goes to which branch: the rule for GitHub reads it, and asks for what it changes there. */
  E: /^(?=.)(?!.*(?:\.\.|\/\/))\+?(?:[A-Za-z0-9][\w.+/-]*)?(?::[A-Za-z0-9][\w.+/-]*)?$/u,
  /** Any other name may be the path of a repository. */
  X: /^(?:origin|upstream)$/u,
  Q: /^[\w.-]+\/[\w.-]+$/u,
  K: /^(?:user\.(?:name|email)|color\.\w+|core\.(?:quotepath|autocrlf|bare)|init\.defaultbranch|pull\.(?:rebase|ff)|branch\.[\w/-]+\.(?:merge|remote))$/iu,
  /** No name or password in it, and none of the signs `curl` makes many addresses of. */
  U: /^https?:\/\/[a-z\d][\w.-]*(?::\d+)?(?:[/?#][\w./?#&=%+,:;~-]*)?$/iu,
  H: /^(?:https:\/\/[a-z\d][\w.-]*\/|git@[a-z\d][\w.-]*:)(?!.*\.\.)[\w./-]+$/iu,
  /** What `date` prints; without the `+` it sets the clock. */
  Y: /^\+/u,
  I: /^(?:[^%\\]|\\[nt]|%s|%%)*$/u,
};
/**
 * Paths. `L` is read, `A` with all below it, `V` only named, `W` written, `D` a folder made, `R` in
 * the repository, and `G` is for the rule of that program.
 */
const CAMINHOS = /^[LAVWDRG]$/u;

/** `s/a/b/g`, `5p`, `2,9p` and `$p`: `w`, `r` and `e` reach files and programs. */
function sed(): string {
  const escape = String.raw`\\[.*/()+?|{}$^[\]nsSwWbt\d&-]`;
  // Not every `sed` ends the pattern at a `/` inside `[…]`.
  const conjunto = String.raw`\[\^?[^\]/\\\n[^][^\]/\\\n[]*\]`;
  const onde = String.raw`(?:\d+|\$)`;
  return `^(?:s/(?:[^/\\\\\\n[]|${escape}|${conjunto})+/(?:[^/\\\\\\n]|${escape})*/[gpI\\d]*|${onde}(?:,${onde})?[pd])$`;
}
/** Fields and what is done with them. Nothing that reads the environment or another file. */
function jq(): string {
  const palavras =
    "keys|length|map|select|has|to_entries|from_entries|sort|sort_by|group_by|unique|unique_by|add|first|last|type|not|and|or|if|then|else|end|tostring|tonumber|join|split|test|contains|startswith|endswith|values|empty|null|true|false";
  return String.raw`^(?:"[^"\\]*"|\.[A-Za-z_]\w*|\b[a-z_]\w*(?=\s*:)|\b(?:${palavras})\b(?!\s*:)|[\s\d.[\]|,:()?*{}=<>!+/-])+$`;
}

const GREP =
  "-abcEFGhHiILlnoPqrRsvwx -# -A:N -B:N -C:N -A+N -B+N -C+N -m:N -m+N -e:T --include=T --exclude=T --exclude-dir=T --color=P --color --ignore-case --line-number --recursive --count --files-with-matches --only-matching --fixed-strings --extended-regexp --invert-match --word-regexp --max-count=N --context=N -- | T? L* | tubo";
const SOMA = "-b | L* | tubo";
const DE_HISTORICO =
  "-pwsz -# -n:N -n+N -S:T -G:T --oneline --stat --graph --all --decorate --name-only --name-status --shortstat --numstat --patch --no-patch --since=T --until=T --after=T --before=T --author=T --grep=T --format=T --pretty=T --pretty --no-merges --merges --reverse --follow --first-parent --max-count=N --date=P --abbrev-commit --no-color --cherry-pick --left-right -- | R*";
const DO_GITHUB = "-R:Q --repo:Q --json:P";
const DA_LISTA = `${DO_GITHUB} -L:N --limit:N -s:P --state:P --author:P --assignee:P --label:P --search:T`;

/** @public Read by `joca/scripts/testes`. */
export const LINHAS: Readonly<Record<string, string>> = {
  // They read, and show it.
  cat: "-AbeEnstTv | L* | tubo",
  head: "-q -# -n:N -n+N -c:N -c+N --lines=N --bytes=N | L* | tubo",
  tail: "-qr -# -n:N -n+N -c:N -c+N --lines=N --bytes=N | L* | tubo",
  sort: "-bdfghiMnrRsuVz -k:P -k+P -t:T -t+T --reverse --numeric-sort --unique --human-numeric-sort --key=P | L* | tubo",
  uniq: "-cdiu --count | L? | tubo",
  grep: GREP,
  egrep: GREP,
  fgrep: GREP,
  rg: "-bcFHiIlLnNopPsSuUvwx -# -A:N -B:N -C:N -A+N -B+N -C+N -m:N -e:T -g:T -t:P -T:P --glob=T --glob:T --type=P --type:P --files --hidden --no-ignore --files-with-matches --no-heading --ignore-case --line-number --count --max-count=N --max-depth=N --sort=P --json --stats --multiline --follow --color=P -- | T? L* | tubo",
  wc: "-clmwL --lines --words --bytes | L* | tubo",
  nl: "-b:P -w:N | L* | tubo",
  cut: "-s -d:T -d+T -f:P -f+P -c:P -c+P -b:P --delimiter=T --fields=P | L* | tubo",
  tr: "-cCds | T T? | tubo",
  rev: "| L* | tubo",
  tac: "| L* | tubo",
  column: "-t -s:T -s+T | L* | tubo",
  comm: "-123i | L L",
  cmp: "-ls | L L",
  diff: "-abBiNpqruwy -U:N -U+N --brief --recursive --unified --unified=N --side-by-side --color=P --color | A A",
  hexdump: "-C -n:N | L | tubo",
  xxd: "-l:N -s:N | L? | tubo",
  base64: "-d -D -w:N --decode | L? | tubo",
  md5: "-qr | L* | tubo",
  md5sum: SOMA,
  sha1sum: SOMA,
  sha256sum: SOMA,
  shasum: "-a:N | L* | tubo",
  cksum: "| L* | tubo",
  file: "-bI --brief --mime --mime-type | L+",
  sed: "-nEr -i! | S L* | tubo",
  jq: "-cCeMnrsS --raw-output --compact-output --null-input --slurp --sort-keys --exit-status --tab | F L* | tubo",
  tar: "{tf,-tf,tzf,-tzf,tvf,-tvf,tjf,-tjf,tJf,-tJf} L",
  // Without the `-l` it unpacks: over any file, and with links in it.
  unzip: "{-l} L",
  zipinfo: "-1 | L",
  pdfinfo: "| L",
  pdftotext: "-layout! -raw! -nopgbrk! -f:N -l:N | L W",
  // Names, dates and sizes.
  ls: "-1aAcdFghGiklLmnopqrRsStuUvx --color=P --color --all --almost-all --human-readable --group-directories-first --full-time --sort=P --time-style=P | V*",
  tree: "-aCdDfhpsu -L:N -I:T -P:T --dirsfirst --gitignore --noreport | V*",
  du: "-achkmsx -d:N -d+N --max-depth=N --human-readable --summarize | V*",
  df: "-hHkmPTil | V*",
  stat: "-Lx -c:T -f:T --format=T --printf=T | V+",
  readlink: "-femn | V+",
  realpath: "-esqz | V+",
  basename: "-a -s:P | T+",
  dirname: "| T+",
  find: "-name:T -iname:T -path:T -ipath:T -type:P -maxdepth:N -mindepth:N -size:P -mtime:N -mmin:N -newer:V -empty! -not! -o! -a! -print! -print0! -prune! | V*",
  mdls: "-name:P | V+",
  test: "-d:V -e:V -f:V -r:V -s:V -w:V -x:V",
  // The computer.
  pwd: "-LP",
  date: "-uRI | Y?",
  uptime: "",
  whoami: "",
  hostname: "",
  nproc: "",
  arch: "",
  sw_vers: "",
  uname: "-amnprsv",
  id: "-gGnu",
  which: "-a | P+",
  where: "| P+",
  type: "| P+",
  command: "-v:P",
  sleep: "| N",
  // Words.
  printf: "| I T*",
  true: "",
  false: "",
  // They change files.
  mkdir: "-pv --parents | D+",
  touch: "| W+",
  cp: "-afnpRrv --recursive | G+ G",
  mv: "-fnv | G+ G",
  rm: "-dfrRv --recursive --force -- | G+",
  rmdir: "-v | G+",
  chmod: "-v | M W+",
  // The network. Any text it is given goes with the request.
  curl: "-fgiIkLsSv -o:W --output:W --output=W -m:N --max-time:N --max-time=N --connect-timeout:N --compressed --silent --show-error --location --fail --head --include -H:T -A:T --header:T --user-agent:T | U+",

  "git status": "-bsuvz --short --branch --porcelain --ignored | R*",
  "git log": DE_HISTORICO,
  "git show": DE_HISTORICO,
  "git diff":
    "-bBpRwz -U:N -U+N --stat --cached --staged --name-only --name-status --numstat --shortstat --summary --word-diff --word-diff=P --color=P --no-color --ignore-all-space --unified=N --diff-filter=P --patch -- | R*",
  "git branch":
    "-arv -d:B --show-current --list --all --remotes --merged --no-merged --sort=P --format=T | B? B?",
  "git add": "-Anuv --all --update --verbose --dry-run -- | R*",
  "git commit":
    "-aqsv -m:T -am:T -qm:T --message=T --amend --no-edit --allow-empty --signoff --quiet --all -- | R*",
  "git fetch": "-pqtv --all --prune --tags --quiet | X? B*",
  "git pull": "-pqv --rebase --no-rebase --ff-only --autostash --prune --quiet | X? B?",
  "git push":
    "-dfquv --set-upstream --tags --force --force-with-lease --delete --dry-run --quiet | X? E*",
  "git ls-remote": "-q --heads --tags | X?",
  "git remote": "-v | {show,get-url}? X?",
  "git checkout": "-q -b:B --quiet | B? B?",
  "git switch": "-q -c:B --create:B --quiet | B? B?",
  // Without it the changes are lost, and that is asked about.
  "git restore": "-q --staged --quiet -- | R+",
  "git reset": "-q --soft --mixed --quiet | R*",
  "git stash":
    "-pqu -m:T --include-untracked --keep-index --stat --quiet | {push,list,show,pop,apply}?",
  "git merge": "-q --no-ff --ff-only --no-edit --squash --abort --continue --quiet -m:T | B?",
  "git rebase": "-q --abort --continue --skip --autostash --quiet | B? B?",
  "git cherry-pick": "-x --abort --continue --skip --no-edit | R*",
  "git revert": "--abort --continue --skip --no-edit | R*",
  "git tag": "-ln -a:B -m:T --list --sort=P | B? B?",
  "git describe": "--tags --always --dirty --abbrev=N | R?",
  "git rev-parse":
    "--show-toplevel --abbrev-ref --short --verify --git-dir --is-inside-work-tree | R*",
  "git rev-list": "-n:N --all --count --no-merges --left-right | R+",
  "git ls-files":
    "-cdmosz --cached --others --exclude-standard --modified --deleted --ignored -- | R*",
  "git ls-tree": "-lrt --name-only | R+",
  "git shortlog": "-ens --since=T | R*",
  "git blame": "-esw -L:P -- | R R?",
  "git reflog": "-# -n:N |",
  "git grep": "-ceEFhHiIlnopqvwW -e:T -- | T? R*",
  "git config": "--get:K --list --local | K? T?",
  "git mv": "-v | R+ R",
  "git rm": "-qr --cached --quiet -- | R+",
  "git init": "-q -b:B --quiet --initial-branch=B | D?",
  "git clone": "-q -b:B --branch:B --branch=B --depth:N --depth=N --single-branch --quiet | H D?",
  "git worktree": "-b:B | {list,add} D? B?",

  "gh issue list": DA_LISTA,
  "gh issue view": `${DO_GITHUB} --comments | N`,
  "gh issue status": DO_GITHUB,
  "gh pr list": `${DA_LISTA} --base:B --head:B --draft`,
  "gh pr view": `${DO_GITHUB} --comments | B?`,
  "gh pr status": DO_GITHUB,
  "gh pr diff": "-R:Q --repo:Q --name-only --patch | B?",
  "gh pr checks": `${DO_GITHUB} | B?`,
  "gh run list": `${DA_LISTA} -b:B --branch:B -w:P --workflow:P --status:P`,
  "gh run view": `${DO_GITHUB} --log --log-failed --job:N | N?`,
  "gh release list": DA_LISTA,
  "gh release view": `${DO_GITHUB} | B?`,
  "gh repo view": "--json:P | Q?",
  "gh repo list": "--json:P -L:N --limit:N | P?",
  "gh workflow list": DA_LISTA,
  "gh label list": DA_LISTA,
  "gh search issues": `${DA_LISTA} | T+`,
  "gh search prs": `${DA_LISTA} | T+`,
  "gh search repos": `${DA_LISTA} | T+`,
  "gh auth status": "",

  // The last word says that it only reads.
  gws: "--account:P --params:T --format:P --page-all --page-limit:N --api-version:P | {gmail,calendar,drive,docs,sheets,slides,tasks,people,chat,forms,keep,meet} P* {list,get,search,query,batchGet,+triage,+agenda,+read}",

  // Sent or published: the rules for that ask, and these are the words they say all of it for.
  "gws gmail +send": "--account:P --to:J --cc:J --bcc:J --subject:J --body:J",
  "npm publish": "--access:P --tag:P",
  "pnpm publish": "--access:P --tag:P",
  "vercel deploy": "--prod --force --yes",
  "netlify deploy": "--prod",
};
/** Lines that let nothing go ahead unless a rule has already asked. */
export const JA_PEDIDO = /^(?:gws gmail \+send|(?:npm|pnpm) publish|(?:vercel|netlify) deploy)$/u;

interface Posto {
  readonly tipo: string;
  readonly quantos: "" | "?" | "*" | "+";
}
interface Forma {
  readonly letras: string;
  /** By the whole word, or `-n` for a value that is the next word: null when it takes none. */
  readonly inteiras: ReadonlyMap<string, string | null>;
  readonly coladas: ReadonlyMap<string, string>;
  readonly numero: boolean;
  readonly postos: ReadonlyArray<Posto>;
  readonly tubo: boolean;
}

/**
 * Options: `-abc` letters, alone or together; `-print!` that whole word; `-#` is `-20`; `-n:N` takes
 * the next word, `-n+N` has it stuck and `--long=N` after `=`. Words: `L` one, `L?` one or none, `L*`
 * any number, `L+` at least one, `{a,b}` one of these.
 */
const formaDe = (linha: string): Forma => {
  // `tar` and `unzip` have no options of their own: the first word is one of the forms.
  const [opcoes = "", postos = "", tubo] = (linha.startsWith("{") ? `| ${linha}` : linha)
    .split(/(?:^|\s)\|(?:\s|$)/u)
    .map((parte) => parte.trim());
  let letras = "";
  let numero = false;
  const inteiras = new Map<string, string | null>();
  const coladas = new Map<string, string>();
  for (const opcao of opcoes.split(" ").filter((uma) => uma !== "")) {
    const [, nome = opcao, sinal, tipo = ""] = /^(--?[\w-]+)([:+=!])(\w?)$/u.exec(opcao) ?? [];
    if (opcao === "-#") numero = true;
    else if (sinal === ":") inteiras.set(nome, tipo);
    else if (sinal === "!") inteiras.set(nome, null);
    else if (sinal === "+") coladas.set(nome, tipo);
    else if (sinal === "=") coladas.set(`${nome}=`, tipo);
    else if (opcao.startsWith("--")) inteiras.set(opcao, null);
    else letras += opcao.slice(1);
  }
  return {
    letras,
    inteiras,
    coladas,
    numero,
    postos: postos
      .split(" ")
      .filter((um) => um !== "")
      .map((um) => {
        const [, tipo, quantos] = /^(\w|\{[^}]+\})([?*+]?)$/u.exec(um)!;
        return { tipo: tipo!, quantos: quantos as Posto["quantos"] };
      }),
    tubo: tubo === "tubo",
  };
};
const FORMAS = new Map(Object.entries(LINHAS).map(([nome, linha]) => [nome, formaDe(linha)]));
/** `echo` prints whatever it is given. */
const eTexto = (programa: string) => programa === "echo";

export interface Peca {
  readonly tipo: string;
  readonly alvo: Termo;
}
export interface Encaixe {
  /** `git log`, `gh pr list`, `ls`. */
  readonly nome: string;
  /** Every option given, with its value. */
  readonly opcoes: ReadonlyArray<readonly [string, Peca | null]>;
  readonly palavras: ReadonlyArray<Peca>;
  /** The value of the last of these options, or whether it was given at all. */
  readonly tem: (...nomes: ReadonlyArray<string>) => boolean;
}

const serve = (tipo: string, { texto, sob, glob }: Termo): boolean => {
  if (tipo.startsWith("{")) return tipo.slice(1, -1).split(",").includes(texto);
  if (CAMINHOS.test(tipo)) {
    return (
      texto !== "" &&
      texto.length < 1000 &&
      !/[\n\t]/u.test(texto) &&
      (tipo !== "R" || eRevisao(texto))
    );
  }
  return sob === undefined && glob !== true && TEXTOS[tipo]!.test(texto);
};
/** A path of the repository or one of Git's ways to name a commit; not `:(magic)`. */
const eRevisao = (texto: string) => /^[\w./@*?~][^:]*(?::[^:]*)?$/u.test(texto);

/** Which kind each word is; `null` when there are too few or too many. */
const repartir = (postos: ReadonlyArray<Posto>, quantas: number): ReadonlyArray<string> | null => {
  const certas = postos.filter(({ quantos }) => quantos === "" || quantos === "+").length;
  let sobra = quantas - certas;
  if (sobra < 0) return null;
  const tipos = postos.flatMap(({ tipo, quantos }) => {
    const mais = quantos === "" ? 0 : quantos === "?" ? Math.min(sobra, 1) : sobra;
    sobra -= mais;
    return Array.from({ length: mais + (quantos === "" || quantos === "+" ? 1 : 0) }, () => tipo);
  });
  return sobra === 0 ? tipos : null;
};

/** The table's name for what is being run, and how many words it takes. */
const nomeNaTabela = (programa: string, args: ReadonlyArray<Termo>): string | null => {
  const [a = "", b = ""] = args.map(({ texto }) => texto);
  return (
    [`${programa} ${a} ${b}`, `${programa} ${a}`, programa].find((nome) => FORMAS.has(nome)) ?? null
  );
};
export const temForma = (programa: string, args: ReadonlyArray<Termo> = []): boolean =>
  eTexto(programa) || /^(?:git|gh)$/u.test(programa) || nomeNaTabela(programa, args) !== null;

/** Fits the words of a command in its line of the table; gives up at the first that has no place. */
export const encaixar = (
  programa: string,
  args: ReadonlyArray<Termo>,
  noTubo: boolean,
): Encaixe => {
  if (eTexto(programa) && !noTubo) {
    return { nome: programa, opcoes: [], palavras: [], tem: () => false };
  }
  const nome = nomeNaTabela(programa, args) ?? desistir(programa);
  const forma = FORMAS.get(nome)!;
  if (noTubo && !forma.tubo) desistir(`| ${nome}`);
  const opcoes: Array<readonly [string, Peca | null]> = [];
  const soltas: Array<Termo> = [];
  const resto = args.slice(nome.split(" ").length - 1);
  for (let i = 0; i < resto.length; i += 1) {
    const arg = resto[i]!;
    const { texto } = arg;
    if (arg.sob !== undefined || !/^-./u.test(texto) || /^(?:tar|unzip)$/u.test(nome)) {
      soltas.push(arg);
      continue;
    }
    // A file whose name a program would take for an option.
    if (arg.glob === true) desistir(texto);
    const comValor = (qual: string, tipo: string, alvo: Termo | undefined) =>
      alvo !== undefined && serve(tipo, alvo)
        ? opcoes.push([qual, { tipo, alvo }])
        : desistir(texto);
    const inteira = forma.inteiras.get(texto);
    if (texto === "--" && inteira === null) {
      soltas.push(...resto.slice(i + 1));
      break;
    }
    if (inteira === null) opcoes.push([texto, null]);
    else if (inteira !== undefined) {
      comValor(texto, inteira, resto[(i += 1)]);
    } else if (forma.numero && /^-\d{1,9}$/u.test(texto)) {
      opcoes.push(["-#", { tipo: "N", alvo: { texto: texto.slice(1) } }]);
    } else {
      const [, longa, dado] = /^(--[a-z-]+=)([\s\S]*)$/u.exec(texto) ?? [];
      const [chave, valor] =
        longa === undefined ? [texto.slice(0, 2), texto.slice(2)] : [longa, dado!];
      const tipo = forma.coladas.get(chave);
      if (tipo !== undefined && valor !== "") {
        comValor(chave.replace(/=$/u, ""), tipo, { texto: valor });
      } else if (
        /^-\w+$/u.test(texto) &&
        texto
          .slice(1)
          .split("")
          .every((um) => forma.letras.includes(um))
      ) {
        for (const letra of texto.slice(1)) opcoes.push([`-${letra}`, null]);
      } else desistir(texto);
    }
  }
  // With `-e` the text is there, and every word is a file.
  const semTexto = opcoes.some(([qual]) => /^(?:-e|--files)$/u.test(qual));
  const postos = semTexto && forma.postos[0]?.tipo === "T" ? forma.postos.slice(1) : forma.postos;
  const tipos = repartir(postos, soltas.length) ?? desistir(nome);
  const palavras = soltas.map((alvo, onde) => ({ tipo: tipos[onde]!, alvo }));
  for (const { tipo, alvo } of palavras) if (!serve(tipo, alvo)) desistir(alvo.texto);
  return {
    nome,
    opcoes,
    palavras,
    tem: (...nomes) => opcoes.some(([qual]) => nomes.includes(qual)),
  };
};
