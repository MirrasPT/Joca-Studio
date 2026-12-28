/**
 * What a terminal command runs: every program, its arguments and its folder, through `bash -c`,
 * `sudo`, `xargs` and the like. Pure. No barrier against an agent that hides what it does: code in
 * another language is only searched for the words that matter (`opacos`).
 */
import { ondeTrabalha } from "./ondeTrabalha.ts";
import { type Item, type Palavra, separar, type Shell } from "./palavras.ts";
import { umaEscrita } from "./pasta.ts";
import { comTemporaria, deMktemp, temporariasDo } from "./temporarias.ts";

/** `null` when it cannot be told. */
export type Pasta = string | null;

export interface Corrida {
  /** Lower case, without folder or extension; "" when the shell fills it in. */
  readonly programa: string;
  readonly args: ReadonlyArray<Palavra>;
  /** Where it may run: the likely folder first, then where a `cd` that failed would leave it. */
  readonly pastas: ReadonlyArray<Pasta>;
  /** Where it works, when its own options say another place: `npm --prefix x`, `pnpm --filter x`. */
  readonly trabalha?: ReadonlyArray<Pasta>;
  readonly ficheiros: ReadonlyArray<{ readonly escreve: boolean; readonly alvo: Palavra }>;
  readonly entradas: ReadonlyArray<string>;
  /** Shared by commands joined by `&&`: the later one runs only if the earlier one worked. */
  readonly cadeia: number;
  /** As a person would read it. */
  readonly linha: string;
  readonly shell: Shell;
  /** On another machine, in a container, or with another environment than the agent's. */
  readonly longe?: true;
  /** PowerShell: a value, as in `$_.Name -match 'x\.ps1'`. Only `&` and `.` run what one names. */
  readonly expressao?: true;
}

export interface Leitura {
  readonly corridas: ReadonlyArray<Corrida>;
  /** Text handed to something this does not read: `node -e`, `awk`, a command with loose quotes. */
  readonly opacos: ReadonlyArray<string>;
  /** Values given to variables, which later words may hide behind. */
  readonly valores: ReadonlyArray<Palavra>;
  /** Some of it is left running with `&`. */
  readonly solta: boolean;
  /** Each text that PowerShell reads, as it is written. */
  readonly emPowerShell: ReadonlyArray<string>;
}

export interface OndeCorre {
  readonly pasta: Pasta;
  readonly shell: Shell;
  /** The person's home folder, for `~`. */
  readonly casa?: string | undefined;
  /** Whether a folder is there: a `cd` into it cannot fail. */
  readonly existe?: ((pasta: string) => boolean) | undefined;
  /** The folders of the packages a command picks; `null` when they cannot be told. */
  readonly pacotes?:
    | ((
        pasta: string,
        quais: ReadonlyArray<string>,
        naRaiz: boolean,
      ) => ReadonlyArray<string> | null)
    | undefined;
}

const MAX_ENCAIXES = 6;
const MAX_CORRIDAS = 2000;
const MAX_PASTAS = 4;
const MAX_PACOTES = 50;

const CHAVES = new Set(
  "if then elif else fi while until do done time ! { } esac coproc try".split(" "),
);
const CABECALHOS = new Set(["for", "case", "select", "function", "foreach"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "ash", "fish"]);
const POWERSHELLS = new Set(["powershell", "pwsh"]);
/** They look like a glob or a variable of `cmd`. */
const ATALHOS_DO_TUBO: ReadonlyMap<string, string> = new Map([
  ["%", "foreach-object"],
  ["?", "where-object"],
]);
/** They run what comes after them, here. */
const ENVOLVEM = new Set(
  "sudo doas env timeout gtimeout nice ionice nohup command builtin exec stdbuf setsid winpty start start-process saps npx bunx pnpx xargs parallel watch busybox dotenv doppler direnv caffeinate script chronic unbuffer rtk fvm".split(
    " ",
  ),
);
/** They run what comes after them somewhere else: another machine, a container. */
const LONGE = new Set(["ssh", "docker", "podman", "kubectl", "wsl", "adb", "docker-compose"]);
const COM_CODIGO: ReadonlyMap<string, RegExp> = new Map(
  (
    [
      ["node deno bun tsx", /^(?:-[a-z]*[ep]|--eval|--print|eval)$/u],
      ["python python3 python2 py", /^-[a-z]*c$/iu],
      ["perl ruby lua osascript", /^-[a-z]*[eE]$/u],
      ["php", /^-[a-z]*r$/u],
    ] as const
  ).flatMap(([nomes, opcao]) => nomes.split(" ").map((nome) => [nome, opcao] as const)),
);
/** They only print, search or edit text: a command written in their arguments is not run. */
const SO_TEXTO = new Set(
  "echo printf grep egrep fgrep rg ag ack cat bat less more head tail sed ls dir man which where type wc sort uniq diff jq test [ [[ true false : write-output write-host write-error select-string get-content get-command get-help sls gc".split(
    " ",
  ),
);
/** Worth finding after a program or an option this does not know. */
const PROCURADOS = new Set(
  "git gh rm rmdir unlink shred rimraf npm pnpm yarn bun npx vercel wrangler gws bash sh powershell pwsh cmd eval curl".split(
    " ",
  ),
);
/** What `pnpm` and `yarn` do themselves; any other word is a program of the project, as in `npx`. */
export const DO_GESTOR = new Set(
  "add approve-builds audit bin bugs cache cat-file cat-index ci completion config constraints create dedupe deploy dlx doctor env exec explain fetch find-hash get help i ignored-builds import info init install install-test it licenses link list ll login logout ls node npm open outdated owner pack patch patch-commit patch-remove pkg plugin ping prefix prune publish rb rebuild recursive remove restart rm root run search self-update server set setup start stage store t tag team test token tst un uninstall unlink unpublish unplug up update upgrade upgrade-interactive version versions view whoami why workspace workspaces x".split(
    " ",
  ),
);
export const OPCAO_COM_VALOR =
  /^(?:-w|--workspace|--filter|-F|--filter-prod|-C|--dir|--cwd|--prefix|--registry|--tag|--access|--otp|--userconfig|--loglevel)$/u;
/** Their own `rm`, `git` or `sh` is another thing. */
const TEM_COMANDOS_SEUS = new Set(
  "git gh npm pnpm yarn bun cargo uv pip brew apt apt-get winget choco scoop gws".split(" "),
);

/**
 * Where the options that start at `inicio` end: the first word that is neither an option nor the
 * value of one. `curtas` are the letters that take a value, `longas` the long names that do.
 */
export const depoisDasOpcoes = (
  args: ReadonlyArray<Palavra>,
  inicio: number,
  curtas: string,
  longas: RegExp,
): number => {
  let indice = inicio;
  for (; indice < args.length && args[indice]!.texto.startsWith("-"); indice += 1) {
    const { texto } = args[indice]!;
    if (texto === "--") return indice + 1;
    // `-itu root` takes the next word; in `-uroot` and `--user=root` the value is already there.
    const doValor = texto.startsWith("--")
      ? longas.test(texto)
      : [...texto].findIndex((letra, onde) => onde > 0 && curtas.includes(letra)) ===
        texto.length - 1;
    if (doValor) indice += 1;
  }
  return indice;
};

const SUDO_COM_VALOR =
  /^--(?:close-from|chdir|group|host|prompt|chroot|role|type|command-timeout|other-user|user)$/u;

/** The options of a wrapper that take the next word, by letter and by long name. */
const COM_OPCOES: ReadonlyMap<string, readonly [string, RegExp]> = new Map([
  ["sudo", ["CDghpRrtTuU", SUDO_COM_VALOR]],
  ["doas", ["aCu", /(?!)/u]],
  ["env", ["uC", /^--(?:unset|chdir)$/u]],
  ["timeout", ["sk", /^--(?:signal|kill-after)$/u]],
  ["gtimeout", ["sk", /^--(?:signal|kill-after)$/u]],
]);

const nomeDoPrograma = (texto: string): string =>
  texto
    .replace(/^@(?=[\w-]+(?:\.\w+)?$)/u, "")
    .replace(/^@changesets\/cli\b/u, "changeset")
    .replace(/^@(railway|shopify)\/cli\b/u, "$1")
    .replace(/^.*[\\/]/u, "")
    .replace(/(?<=\w)@[\w.^~-]+$/u, "")
    .replace(/\.(?:exe|cmd|bat|ps1|com)$/iu, "")
    .toLowerCase()
    // How a server with more than one version of it has it: `php8.4`, `ea-php84` on cPanel.
    .replace(/^(?:ea-|alt-|ls)?(php|ruby|perl|node)(?:-?\d[\d.]*|-cli|js)?$/u, "$1")
    // The names of the npm packages that install `firebase` and `eas`.
    .replace(/^(?:(firebase)-tools|(eas)-cli)$/u, "$1$2");

const solta = (texto: string): Palavra => ({ texto, dinamica: false, parte: false });
const PREENCHIDA: Palavra = { texto: "$()", dinamica: true, parte: true };
const juntas = (palavras: ReadonlyArray<Palavra>) => palavras.map(({ texto }) => texto).join(" ");
/** So a joined command splits again into the same words. */
const citadas = (palavras: ReadonlyArray<Palavra>) =>
  palavras.length === 1
    ? palavras[0]!.texto
    : palavras.map(({ texto }) => (/\s/u.test(texto) ? `"${texto}"` : texto)).join(" ");

/** Written for another shell: there `cd` finds nothing, and stays. */
const DO_GIT_BASH = /^[\\/](?:(?:mnt|cygdrive)[\\/])?[a-z](?:[\\/]|$)/iu;
const DE_OUTRO_BASH = /^\/(?:mnt|cygdrive)\/[a-z](?:\/|$)/iu;

/** One spelling per folder, with no `.` or `..`. */
export const pastaDe = (de: Pasta, para: Palavra | undefined): Pasta => {
  if (para === undefined || para.dinamica || para.texto === "" || /^[~-]/u.test(para.texto)) {
    return null;
  }
  const escrito = umaEscrita(para.texto);
  const absoluto = /^(?:[a-z]:|\/)/iu.test(escrito);
  if (!absoluto && de === null) return null;
  const inteiro = absoluto ? escrito : `${umaEscrita(de!).replace(/\/+$/u, "")}/${escrito}`;
  const prefixo = /^(?:\/\/|\/|[a-z]:\/?)/iu.exec(inteiro)?.[0] ?? "";
  const partes: Array<string> = [];
  for (const parte of inteiro.slice(prefixo.length).split("/")) {
    if (parte === "..") partes.pop();
    else if (parte !== "" && parte !== ".") partes.push(parte);
  }
  return `${prefixo}${prefixo.endsWith("/") || partes.length === 0 ? "" : prefixo === "" ? "" : "/"}${partes.join("/")}`;
};

const unicas = (pastas: ReadonlyArray<Pasta>): ReadonlyArray<Pasta> => {
  const todas = [...new Set(pastas)];
  return todas.length > MAX_PASTAS ? [todas[0]!, null] : todas;
};

/** The folders a program works in, when its own options send it elsewhere. */
const pastasDoTrabalho = (
  programa: string,
  args: ReadonlyArray<Palavra>,
  pastas: ReadonlyArray<Pasta>,
  pacotesEm: OndeCorre["pacotes"],
): ReadonlyArray<Pasta> => {
  const { vai, pacotes, naRaiz, talvezAqui } = ondeTrabalha(programa, args);
  const comPacotes = pacotes.length > 0 || naRaiz;
  if (vai.length === 0 && !comPacotes) return pastas;
  const la = pastas
    .map((pasta) => vai.reduce<Pasta>(pastaDe, pasta))
    .flatMap<Pasta>((pasta) =>
      !comPacotes || pasta === null ? [pasta] : (pacotesEm?.(pasta, pacotes, naRaiz) ?? [null]),
    );
  const todas = [...new Set([...la, ...(talvezAqui ? pastas : [])])];
  return todas.length > MAX_PACOTES ? [todas[0]!, null] : todas;
};

export const lerComando = (comando: string, onde: OndeCorre): Leitura => {
  const corridas: Array<Corrida> = [];
  const opacos: Array<string> = [];
  const valores: Array<Palavra> = [];
  const variaveis = new Map<string, string>();
  const temporarias = temporariasDo(comando);
  /** What this command writes into files, in case it then runs one. */
  const escritos: Array<string> = [];
  const emPowerShell: Array<string> = [];
  let cadeia = 0;
  let algumaSolta = false;

  interface Escopo {
    pastas: ReadonlyArray<Pasta>;
    /** Where it still is if a `cd` of this chain failed. */
    alternativas: ReadonlyArray<Pasta>;
    longe?: true;
  }

  const lerTexto = (texto: string, shell: Shell, escopo: Escopo, nivel: number) => {
    if (nivel > MAX_ENCAIXES || corridas.length > MAX_CORRIDAS) {
      opacos.push(texto);
      return;
    }
    if (shell === "powershell") emPowerShell.push(texto);
    const lido = separar(texto, shell, onde.casa);
    if (lido.ilegivel) opacos.push(texto);
    algumaSolta ||= lido.solta;
    andar(lido.itens, shell, escopo, nivel);
  };

  const andar = (itens: ReadonlyArray<Item>, shell: Shell, escopo: Escopo, nivel: number) => {
    let saida: string | null = null;
    for (const [indice, item] of itens.entries()) {
      if (item.ligacao !== "&&") {
        cadeia += 1;
        escopo.pastas = unicas([...escopo.pastas, ...escopo.alternativas]);
        escopo.alternativas = [];
      }
      const veio = item.ligacao === "|" ? saida : null;
      saida = null;
      if (item.tipo === "grupo") {
        andar(item.itens, shell, { ...escopo }, nivel);
        cadeia += 1;
        continue;
      }
      const entradas = veio === null ? item.entradas : [...item.entradas, veio];
      const noTubo = item.ligacao === "|" || itens[indice + 1]?.ligacao === "|";
      const palavras = [...item.palavras];
      let mudaCampo = false;
      while (CHAVES.has(palavras[0]?.texto ?? "")) palavras.shift();
      for (;;) {
        const atribui = /^([A-Za-z_]\w*)\+?=([\s\S]*)$/u.exec(palavras[0]?.texto ?? "");
        const dePS =
          shell === "powershell" &&
          /^\$/u.test(palavras[0]?.texto ?? "") &&
          palavras[1]?.texto === "=";
        if (atribui === null && !dePS) break;
        mudaCampo ||= dePS && palavras[0]!.texto.includes(".");
        const nome = atribui?.[1] ?? palavras[0]!.texto.slice(1).replace(/^env:/iu, "");
        // `$a = 'push','origin'`: a list, for `git @a`.
        const lista = dePS && palavras.length > 3 ? palavras.slice(2) : null;
        const valor: Palavra | undefined = dePS
          ? palavras[2]
          : { ...palavras[0]!, texto: atribui![2]! };
        if (valor !== undefined) {
          valores.push(valor);
          variaveis.set(nome, lista === null ? valor.texto : juntas(lista));
        }
        palavras.splice(0, dePS ? 2 : 1);
        if (dePS) break;
      }
      const corrida = {
        pastas: escopo.pastas,
        ficheiros: item.ficheiros,
        entradas,
        cadeia,
        shell,
        ...(escopo.longe === true ? { longe: true as const } : {}),
        ...(shell === "powershell" &&
        item.ligacao !== "&" &&
        !mudaCampo &&
        (palavras[0]?.aspas === true || /^[$[]/u.test(palavras[0]?.texto ?? ""))
          ? { expressao: true as const }
          : {}),
      };
      const cabecalho = palavras[0]?.texto.toLowerCase() ?? "";
      if (CABECALHOS.has(cabecalho)) {
        // `function envia { git push; }` and cmd's `for %b in (main) do git push`.
        const corpo =
          cabecalho === "function"
            ? palavras.findIndex(({ texto }) => texto === "{")
            : cabecalho === "for" && shell === "cmd"
              ? palavras.findIndex(({ texto }) => texto.toLowerCase() === "do")
              : -1;
        if (corpo === -1) continue;
        palavras.splice(0, corpo + 1);
      }
      saida = correr(palavras, corrida, escopo, noTubo, nivel);
      if (saida !== null && item.ficheiros.some(({ escreve }) => escreve)) escritos.push(saida);
    }
  };

  /** Returns the text it prints, when that is known: it may be piped into a shell. */
  const correr = (
    palavras: ReadonlyArray<Palavra>,
    base: Omit<Corrida, "programa" | "args" | "linha">,
    escopo: Escopo,
    noTubo: boolean,
    nivel: number,
  ): string | null => {
    const [primeira, ...dadas] = palavras;
    const args = dadas.flatMap((palavra) => {
      const lista = base.shell === "powershell" ? /^@(\w+)$/u.exec(palavra.texto)?.[1] : undefined;
      const valor = lista === undefined ? undefined : variaveis.get(lista);
      return valor === undefined ? [palavra] : valor.split(/\s+/u).map(solta);
    });
    if (primeira === undefined) {
      if (base.ficheiros.length > 0) corridas.push({ ...base, programa: ":", args: [], linha: "" });
      return base.entradas.length === 0 ? null : base.entradas.join("\n");
    }
    const linha = juntas(palavras);
    if (nivel > MAX_ENCAIXES || corridas.length > MAX_CORRIDAS) {
      opacos.push(linha);
      return null;
    }
    const atalho = base.shell === "powershell" ? ATALHOS_DO_TUBO.get(primeira.texto) : undefined;
    const programa = atalho ?? (primeira.dinamica ? "" : nomeDoPrograma(primeira.texto));
    const la = (quais: ReadonlyArray<Palavra> = args) =>
      pastasDoTrabalho(programa, quais, base.pastas, onde.pacotes);
    const juntar = () => {
      const trabalha = la();
      corridas.push({
        ...base,
        programa,
        args,
        linha,
        ...(trabalha === base.pastas ? {} : { trabalha }),
      });
    };
    const dentro = (texto: string, shell: Shell, pastas = escopo.pastas) =>
      lerTexto(
        texto,
        shell,
        {
          pastas,
          alternativas: [],
          ...(base.longe === true ? { longe: true } : {}),
        },
        nivel + 1,
      );
    const seguir = (
      outras: ReadonlyArray<Palavra>,
      longe = base.longe === true,
      pastas = base.pastas,
    ) => {
      const doOutro = longe ? { longe: true as const } : {};
      return correr(
        outras,
        { ...base, ficheiros: [], pastas, ...doOutro },
        { ...escopo, pastas, ...doOutro },
        noTubo,
        nivel + 1,
      );
    };
    const correrEscritos = () => {
      for (const texto of escritos.splice(0)) dentro(texto, base.shell);
    };

    if (programa === "") {
      juntar();
      const nome = /^\$\{?(?:env:)?(\w+)\}?$/iu.exec(primeira.texto)?.[1];
      const valor = nome === undefined ? undefined : variaveis.get(nome);
      if (valor !== undefined && valor !== "") {
        seguir([...valor.split(/\s+/u).map(solta), ...args]);
      }
      return null;
    }
    if (/^(?:cd|chdir|pushd|push-location|set-location|sl)$/u.test(programa)) {
      const escrita = args.find(({ texto }) => !/^-(?:literal)?path$|^\/d$|^--$/iu.test(texto));
      const ultima = corridas.at(-1);
      // `cd "$(mktemp -d)"`: the command inside was read just before.
      const nova =
        escrita?.texto === "$()" &&
        ultima?.programa === "mktemp" &&
        ultima.args.some(({ texto }) => /^-\w*d/u.test(texto));
      const para =
        escrita === undefined
          ? undefined
          : nova
            ? solta(deMktemp())
            : comTemporaria(escrita, temporarias);
      const novas = escopo.pastas.map((pasta) => pastaDe(pasta, para));
      const certa =
        para?.texto === deMktemp() ||
        (novas.length === 1 &&
          novas[0] !== null &&
          !(base.shell === "powershell" ? DO_GIT_BASH : DE_OUTRO_BASH).test(para?.texto ?? "") &&
          onde.existe?.(novas[0]!) === true);
      if (noTubo) escopo.pastas = unicas([...escopo.pastas, ...novas]);
      else {
        if (!certa) escopo.alternativas = [...escopo.alternativas, ...escopo.pastas];
        escopo.pastas = unicas(novas);
      }
      juntar();
      return null;
    }
    if (programa === "popd" || programa === "pop-location") {
      escopo.pastas = [null];
      return null;
    }
    if (SHELLS.has(programa)) {
      const opcao = args.findIndex(({ texto }) => /^-[a-z]*c$/u.test(texto));
      juntar();
      if (opcao !== -1) {
        const texto = args[opcao + 1];
        if (texto !== undefined) dentro(texto.texto, "bash");
      } else if (args.some(({ texto }) => !texto.startsWith("-"))) correrEscritos();
      else for (const texto of base.entradas) dentro(texto, "bash");
      return null;
    }
    if (POWERSHELLS.has(programa)) {
      juntar();
      const opcao = args.findIndex(({ texto }) =>
        /^-(?!nop|noni|nol|noe|ex|w|v|i|o|s|mta|cus|con)/iu.test(texto),
      );
      const qual = args[opcao]?.texto.toLowerCase() ?? "";
      const resto = args.slice(opcao + 1);
      if (/^-e/u.test(qual)) {
        const codificado = Buffer.from(resto[0]?.texto ?? "", "base64").toString("utf16le");
        dentro(codificado, "powershell", la());
      } else if (/^-f/u.test(qual)) correrEscritos();
      else if (qual.startsWith("-c") && resto[0]?.texto !== "-")
        dentro(citadas(resto), "powershell", la());
      else {
        for (const texto of base.entradas) dentro(texto, "powershell", la());
        const solto = args.findIndex(
          ({ texto }, indice) =>
            !texto.startsWith("-") && !/^-(?:ex|w|v|con|cus)/iu.test(args[indice - 1]?.texto ?? ""),
        );
        if (solto !== -1) dentro(citadas(args.slice(solto)), "powershell", la());
      }
      return null;
    }
    if (programa === "cmd") {
      juntar();
      const opcao = args.findIndex(({ texto }) => /^\/{1,2}[ck]$/iu.test(texto));
      if (opcao !== -1) dentro(citadas(args.slice(opcao + 1)), "cmd");
      return null;
    }
    if (/^(?:eval|iex|invoke-expression)$/u.test(programa)) {
      juntar();
      for (const texto of [juntas(args), ...base.entradas]) dentro(texto, base.shell);
      return null;
    }
    if (
      programa === "source" ||
      programa === "." ||
      /^\.{1,2}[\\/]|\.(?:sh|ps1|bat)$/iu.test(primeira.texto)
    ) {
      juntar();
      correrEscritos();
      return null;
    }
    const codigo = COM_CODIGO.get(programa);
    if (codigo !== undefined) {
      if (programa === "osascript") {
        // `osascript x.scpt`, with the script written by this very command.
        const entradas = [...base.entradas, ...escritos.splice(0)];
        corridas.push({ ...base, entradas, programa, args, linha });
      } else juntar();
      const modulo = args.findIndex(({ texto }) => texto === "-m");
      if (/^py(?:thon[23]?)?$/u.test(programa) && modulo !== -1) seguir(args.slice(modulo + 1));
      const opcao = args.findIndex(({ texto }) => codigo.test(texto));
      if (opcao !== -1) opacos.push(juntas(args.slice(opcao + 1)));
      else if (!args.some(({ texto }) => !texto.startsWith("-"))) opacos.push(...base.entradas);
      // `bun publish`, `bun x wrangler deploy`.
      if (programa === "bun" && args[0]?.texto === "x") seguir(args.slice(1));
      return null;
    }
    if (/^(?:g|m|n)?awk$/u.test(programa)) {
      juntar();
      if (/system|\||getline/u.test(juntas(args))) opacos.push(juntas(args));
      return null;
    }
    if (programa === "find" || programa === "fd") {
      juntar();
      for (let indice = 0; indice < args.length; indice += 1) {
        if (
          !/^(?:-(?:exec|execdir|ok|okdir)|-x|--exec|-X|--exec-batch)$/u.test(args[indice]!.texto)
        )
          continue;
        const fim = args.findIndex(({ texto }, onde) => onde > indice && /^[;+]$/u.test(texto));
        const corpo = args.slice(indice + 1, fim === -1 ? undefined : fim);
        seguir(
          corpo.map((palavra) => (palavra.texto.includes("{}") ? PREENCHIDA : palavra)),
          undefined,
          // In the folder of each one it finds.
          /^-(?:exec|ok)dir$/u.test(args[indice]!.texto) ? [null] : undefined,
        );
        if (fim !== -1) indice = fim;
      }
      return null;
    }
    if (programa === "git") {
      juntar();
      const foreach = args.findIndex(({ texto }) => texto === "foreach");
      if (foreach !== -1)
        dentro(
          juntas(args.slice(foreach + 1).filter(({ texto }) => texto !== "--recursive")),
          "bash",
          [null],
        );
      const bissecta = args.findIndex(({ texto }) => texto === "bisect");
      if (bissecta !== -1 && args[bissecta + 1]?.texto === "run") {
        seguir(args.slice(bissecta + 2), undefined, la());
      }
      for (const [indice, { texto }] of args.entries()) {
        if ((texto === "-x" || texto === "--exec") && args.some((arg) => arg.texto === "rebase")) {
          dentro(args[indice + 1]?.texto ?? "", "bash", la());
        } else if (texto.startsWith("--exec=")) dentro(texto.slice(7), "bash", la());
      }
      return null;
    }
    const executa = /^(?:pnpm|yarn|npm|uv|poetry|bundle|composer)$/u.test(programa)
      ? args.findIndex(({ texto }) => /^(?:dlx|exec|x|run)$/u.test(texto))
      : -1;
    if (executa !== -1 && args.length > executa + 1) {
      juntar();
      const depois = args.slice(executa + 1);
      const alvo = depois.findIndex(({ texto }) => !texto.startsWith("-"));
      // `npm run publish` runs a script with that name, not the program.
      if (alvo !== -1 && (args[executa]!.texto !== "run" || /^(?:uv|poetry)$/u.test(programa))) {
        seguir(depois.slice(alvo), undefined, la());
      }
      return null;
    }
    if (programa === "pnpm" || programa === "yarn") {
      const alvo = args.findIndex(
        ({ texto }, indice) =>
          !texto.startsWith("-") && !OPCAO_COM_VALOR.test(args[indice - 1]?.texto ?? ""),
      );
      // `yarn workspace loja wrangler deploy`.
      const inicio = args[alvo]?.texto === "workspace" ? alvo + 2 : alvo;
      if (args[inicio] !== undefined && !DO_GESTOR.has(args[inicio]!.texto)) {
        juntar();
        seguir(args.slice(inicio), undefined, la());
        return null;
      }
    }
    if (programa === "sshpass" || programa === "xcrun") {
      juntar();
      const comValor = programa === "sshpass" ? /^-[pfdP]$/u : /^--?(?:sdk|toolchain)$/u;
      const inicio = args.findIndex(
        ({ texto }, indice) =>
          !texto.startsWith("-") && !comValor.test(args[indice - 1]?.texto ?? ""),
      );
      if (inicio !== -1) seguir(args.slice(inicio));
      return null;
    }
    if (ENVOLVEM.has(programa)) {
      const deProcesso = /^(?:start-process|saps|start)$/u.test(programa);
      const uteis = deProcesso
        ? args
            .filter(
              ({ texto }, indice) =>
                !/^-(?:argumentlist|args|filepath|a|f|wo\w*)$/iu.test(texto) &&
                !/^-wo\w*$/iu.test(args[indice - 1]?.texto ?? ""),
            )
            .flatMap((palavra) =>
              palavra.dinamica ? [palavra] : palavra.texto.split(/\s+/u).map(solta),
            )
        : args;
      const comTudo =
        programa === "xargs" || programa === "parallel" ? [...uteis, PREENCHIDA] : uteis;
      juntar();
      // `sudo -u x dropdb`: `x` is who runs it, not what runs. So in `timeout -s KILL`.
      const valores = COM_OPCOES.get(programa);
      const opcoes = valores === undefined ? 0 : depoisDasOpcoes(comTudo, 0, ...valores);
      const primeiro = comTudo.findIndex(
        ({ texto }, indice) =>
          indice >= opcoes && !/^-|^\w+=|^\d+(?:\.\d+)?[smhd]?$|^\{\}$|^"?"?$/u.test(texto),
      );
      const conhecido = comTudo.findIndex(({ texto }) => PROCURADOS.has(nomeDoPrograma(texto)));
      // They start it without the environment this app gave the agent.
      const semAmbiente =
        base.longe === true ||
        /^(?:sudo|doas)$/u.test(programa) ||
        (programa === "env" &&
          args.some(({ texto }) =>
            /^(?:-|-[a-z]*[iu].*|--ignore-environment|--unset.*)$/u.test(texto),
          ));
      const pastas = la(valores === undefined ? args : args.slice(0, opcoes));
      for (const inicio of new Set([primeiro, conhecido])) {
        if (inicio !== -1) seguir(comTudo.slice(inicio), semAmbiente, pastas);
      }
      return null;
    }
    juntar();
    if (LONGE.has(programa)) {
      const inicio = args.findIndex(
        ({ texto }) => /\s/u.test(texto) || PROCURADOS.has(nomeDoPrograma(texto)),
      );
      if (inicio !== -1) {
        lerTexto(
          citadas(args.slice(inicio)),
          "bash",
          { pastas: [null], alternativas: [], longe: true },
          nivel + 1,
        );
      }
      return null;
    }
    if (SO_TEXTO.has(programa)) {
      if (/^(?:echo|printf|write-output)$/u.test(programa)) {
        return juntas(args).replaceAll("\\n", "\n");
      }
      return base.entradas.length === 0 ? null : base.entradas.join("\n");
    }
    if (
      programa === "tee" ||
      programa === "set-content" ||
      programa === "out-file" ||
      programa === "add-content"
    ) {
      const texto = [...base.entradas, juntas(args)].join("\n");
      escritos.push(texto);
      return base.entradas.join("\n");
    }
    if (!TEM_COMANDOS_SEUS.has(programa)) {
      const inicio = args.findIndex(
        ({ texto }) => !/[\\/]/u.test(texto) && PROCURADOS.has(nomeDoPrograma(texto)),
      );
      if (inicio !== -1) seguir(args.slice(inicio));
      else {
        // A runner that takes the command as one word: `concurrently "git push"`.
        for (const { texto } of args) {
          if (/^(?:git|gh|rm|npm|pnpm)\s/u.test(texto)) dentro(texto, "bash");
        }
      }
    }
    return null;
  };

  lerTexto(comando, onde.shell, { pastas: [onde.pasta], alternativas: [] }, 0);
  return { corridas, opacos, valores, solta: algumaSolta, emPowerShell };
};
