/**
 * Follows a PowerShell command to the last word, or gives up, for a short grammar: plain text, the
 * variables that are known, `if`, a filter, and commands with the parameters each one is known to
 * have. PowerShell reads far more than this, in ways that differ between versions, so everything
 * else is «not understood» and the person is asked. Widen it only with what can be read in one way.
 */
import { type Achados, desistir, type Termo } from "./portaBash.ts";

/**
 * `texto`: known. `sob`: files and folders below that one. `linhas`: text nobody has read here.
 * `processos`: the programs that are running. None: a number, a date, an object; fine to show and
 * compare, never a path.
 */
export interface Valor {
  readonly texto?: string;
  readonly sob?: string;
  readonly achados?: Achados | undefined;
  readonly linhas?: true;
  readonly processos?: true;
}

/** The parameters of one of PowerShell's own commands, by their whole names. */
export interface Assinatura {
  readonly nome: string;
  /** What the loose words are, in order. */
  readonly posicoes: ReadonlyArray<string>;
  /** The last of them takes every other loose word too. */
  readonly varias: boolean;
  readonly valores: ReadonlySet<string>;
  readonly interruptores: ReadonlySet<string>;
  /** It may come after `|`: it reads what comes as text or objects, never as the path of a file. */
  readonly tubo: boolean;
}
export type Dados = ReadonlyMap<string, ReadonlyArray<Valor>>;

export interface QuemPS {
  readonly casa: string;
  readonly pasta: string;
  /** The variables of `$env:` that are known, by their names in capitals. */
  readonly ambiente: ReadonlyMap<string, string>;
  readonly assinatura: (nome: string) => Assinatura | null;
  /** Runs one of its own commands; returns what it hands on. `entrada`: what came by the pipe. */
  readonly correr: (nome: string, dados: Dados, entrada: Valor | null, pasta: string) => Valor;
  /** Runs a program that is not PowerShell's own. */
  readonly programa: (nome: string, palavras: ReadonlyArray<Termo>, pasta: string) => void;
  readonly escrever: (alvo: Valor, pasta: string) => void;
  readonly entrar: (alvo: Valor, pasta: string) => string;
}

/**
 * PowerShell takes curly quotes, long dashes and other spaces for the plain ones, so any sign that
 * is not on this list is not read, wherever it is.
 */
const CARACTERES = /^[A-Za-z0-9À-ÖØ-öø-ÿªº \t\r\n!"#$%&'()*+,\-./:;<=>?@[\]\\^_{|}~]*$/u;
/** Types and providers, the rest of a line left raw, and a line that ends for PowerShell alone. */
const NUNCA = /::|--%|\r(?!\n)/u;
const MAX_PASSOS = 1000;
const DADOS: Valor = {};
const METODOS =
  /^(?:tostring|toupper|tolower|trim|trimstart|trimend|replace|substring|split|startswith|endswith|contains|indexof|padleft|padright|adddays|addmonths|addyears|addhours|addminutes)$/iu;
const OPERADOR =
  /^(?:-(?:[ci]?(?:eq|ne|gt|lt|ge|le|like|notlike|match|notmatch|in|notin|contains|notcontains|replace|split)|and|or|join|f)(?![\w-])|\.\.|[+*/%]|-(?=[\s\d$(]))/iu;
/** Of a running program: not its command line, which may have keys. */
export const DE_UM_PROCESSO =
  /^(?:name|processname|id|cpu|ws|pm|npm|vm|workingset(?:64)?|handles|path|company|description|productversion|responding|starttime|mainwindowtitle|count|length|sessionid|si)$/iu;
/** They change how everything after them works, or the shell fills them in itself. */
const DA_SHELL =
  /^(?:_|\d+|home|pwd|env|path|psitem|input|args|this|foreach|switch|matches|error|host|profile|ofs|pid|true|false|null|lastexitcode|outputencoding|executioncontext|shellid|is(?:windows|linux|macos|coreclr))$|preference$|^ps|^maximum/u;

/** `? FullName -notlike '*node_modules*'`, or its block: whatever comes after has none of it. */
const SEM_MODULOS =
  /^(?:\{\s*\$_\.FullName\s+|FullName\s+)(?:-notmatch\s+(['"])node_modules\1|-notlike\s+(['"])\*node_modules\*\2)\s*(?:\}|(?=[|;\r\n]|$))/iu;

export const seguirPowerShell = (texto: string, quem: QuemPS): void => {
  let i = 0;
  let passos = 0;
  let pasta = quem.pasta;
  let pilha: ReadonlyArray<string> = [];
  /** A block that may not have run changed the folder: from there on, where it is cannot be told. */
  let perdida = false;
  const aqui = () => (perdida ? desistir("cd num bloco") : pasta);
  /** `null`: it may have one of several values. */
  const vars = new Map<string, Valor | null>();
  /** What `$_` is, inside a filter. */
  let item: Valor | null = null;

  const resto = () => texto.slice(i);
  const come = (padrao: RegExp): string | null => {
    const lido = padrao.exec(resto());
    if (lido === null) return null;
    i += lido[0].length;
    return lido[0];
  };
  const exige = (padrao: RegExp) => come(padrao) ?? desistir(padrao.source);
  const espacos = (linhas = false) => {
    while (come(linhas ? /^(?:\s+|#[^\n]*)/u : /^(?:[ \t]+|#[^\n]*)/u) !== null);
  };

  const variavel = (nome: string): Valor => {
    const qual = nome.toLowerCase();
    if (qual.startsWith("env:")) {
      const valor = quem.ambiente.get(qual.slice(4).toUpperCase());
      return valor === undefined ? desistir(`$${nome}`) : { texto: valor };
    }
    if (qual === "home") return { texto: quem.casa };
    if (qual === "pwd") return { texto: aqui() };
    if (/^(?:true|false|null|lastexitcode)$/u.test(qual)) return DADOS;
    if (qual === "_") return item ?? desistir("$_");
    return vars.get(qual) ?? desistir(`$${nome}`);
  };
  /** At `$`: the whole name, or nothing. PowerShell also takes accents, `?` and `:` in one. */
  const lerVariavel = (): Valor => {
    if (come(/^\$\?(?![\w?:])/u) !== null) return DADOS;
    const lida =
      /^\$(?:\{((?:env:)?\w+)\}|((?:env:)?\w+)(?![\wÀ-ÿªº?:]))/iu.exec(resto()) ?? desistir("$…");
    i += lida![0].length;
    return variavel(lida![1] ?? lida![2]!);
  };

  const aspas = (): Valor => {
    // Nothing inside is filled in.
    const fixo = come(/^@'[ \t]*\r?\n(?:[^\n]*\n)*?'@/u);
    if (fixo !== null) {
      return { texto: fixo.replace(/^@'[ \t]*\r?\n/u, "").replace(/(?:^|\r?\n)'@$/u, "") };
    }
    if (come(/^'/u) !== null) {
      return {
        texto: exige(/^(?:[^']|'')*'/u)
          .slice(0, -1)
          .replaceAll("''", "'"),
      };
    }
    exige(/^"/u);
    let lido = "";
    let certo = true;
    for (;;) {
      const plano = come(/^(?:[^"$]|"")+/u);
      if (plano !== null) lido += plano.replaceAll('""', '"');
      else if (come(/^"/u) !== null) return certo ? { texto: lido } : DADOS;
      else if (come(/^\$(?=[\s".,)])/u) !== null) lido += "$";
      else {
        const valor = lerVariavel();
        // Followed by `[0]` or `.x` it is still the whole variable, and then that text.
        certo &&= valor.texto !== undefined;
        lido += valor.texto ?? "";
      }
    }
  };

  const primario = (): Valor => {
    // Inside so many others, counting each one that was closed too.
    if ((passos += 1) > MAX_PASSOS) desistir("comprido demais");
    espacos();
    let valor: Valor;
    if (/^(?:['"]|@')/u.test(resto())) valor = aspas();
    else if (/^\$/u.test(resto())) valor = lerVariavel();
    else if (come(/^\(/u) !== null) {
      espacos(true);
      valor = cadeia(/^[,)]/u);
      for (espacos(true); come(/^,/u) !== null; espacos(true)) {
        cadeia(/^[,)]/u);
        // Several values: which one is used is not followed.
        valor = DADOS;
      }
      exige(/^\)/u);
    } else if (come(/^-?\d+(?:\.\d+)?(?:[kmg]b)?(?!\w|\.\w)/iu) !== null) valor = DADOS;
    else return desistir("expressão");
    for (;;) {
      if (come(/^\[-?\d+\]/u) !== null) {
        valor = DADOS;
        continue;
      }
      const membro = come(/^\.[A-Za-z]\w*/u)?.slice(1);
      if (membro === undefined) return valor;
      if (come(/^\(/u) !== null) {
        if (!METODOS.test(membro)) desistir(`.${membro}()`);
        for (espacos(true); come(/^\)/u) === null; espacos(true)) {
          expressao();
          espacos(true);
          come(/^,/u);
        }
      } else if (valor.processos === true && !DE_UM_PROCESSO.test(membro)) desistir(membro);
      valor = DADOS;
    }
  };

  const expressao = (): Valor => {
    espacos();
    while (come(/^(?:-not\b|!)\s*/iu) !== null);
    let valor = primario();
    for (;;) {
      espacos();
      const operador = come(OPERADOR);
      if (operador === null) return valor;
      espacos(true);
      while (come(/^(?:-not\b|!)\s*/iu) !== null);
      const outro = primario();
      valor =
        operador === "+" && valor.texto !== undefined && outro.texto !== undefined
          ? { texto: valor.texto + outro.texto }
          : DADOS;
      // `-replace 'a', 'b'`.
      while (come(/^\s*,\s*/u) !== null) primario();
    }
  };

  /** One argument, which may be several with commas between them; `null` when there is none here. */
  const palavra = (): ReadonlyArray<Valor> | null => {
    const lidas: Array<Valor> = [];
    do {
      espacos(lidas.length > 0);
      if (/^(?:['"$(]|@')/u.test(resto())) {
        const eVariavel = /^\$/u.test(resto());
        const valor = primario();
        // `$HOME\Docs`: after anything else it would be another argument.
        const cauda = come(/^[^\s,;|&(){}<>"'$@]+/u);
        if (cauda === null) lidas.push(valor);
        else if (eVariavel && valor.texto !== undefined && /^[\\/]/u.test(cauda)) {
          lidas.push({ texto: valor.texto + cauda });
        } else desistir(cauda);
      } else {
        const solta = come(/^[^\s,;|&(){}<>"'$@#][^\s,;|&(){}<>"'$@]*/u);
        if (solta === null) return lidas.length > 0 ? desistir(",") : null;
        lidas.push({ texto: solta.replace(/^~(?=[\\/]|$)/u, () => quem.casa) });
      }
      if (/^["'$(@{]/u.test(resto())) desistir("palavra colada");
      espacos();
    } while (come(/^,/u) !== null);
    return lidas;
  };

  const desvio = (): boolean => {
    if (come(/^(?:2>&1(?!\d)|[12]?>>?[ \t]*\$null(?![\w?:]))/iu) !== null) return true;
    if (come(/^[12]?>>?(?!&)/u) === null) return false;
    const [alvo, ...mais] = palavra() ?? desistir(">");
    if (mais.length > 0) desistir(">");
    quem.escrever(alvo!, aqui());
    return true;
  };
  const acabou = () => /^(?:$|[;|)}\n\r]|&&)/u.test(resto());

  /** `Where-Object`: a comparison, written either way. What passes is some of what came. */
  const filtro = (entrada: Valor): Valor => {
    espacos();
    if (entrada.sob !== undefined && come(SEM_MODULOS) !== null) {
      return { ...entrada, achados: { ...entrada.achados, semModulos: true } };
    }
    if (come(/^\{/u) !== null) {
      const antes = item;
      const { texto: _, ...semTexto } = entrada;
      item = semTexto;
      expressao();
      item = antes;
      espacos();
      exige(/^\}/u);
      return entrada;
    }
    const campo = exige(/^[A-Za-z]\w*(?=\s)/u);
    if (entrada.processos === true && !DE_UM_PROCESSO.test(campo)) desistir(campo);
    espacos();
    if (come(OPERADOR) !== null) palavra();
    return entrada;
  };

  const comando = (entrada: Valor | null): Valor => {
    if ((passos += 1) > MAX_PASSOS) desistir("comprido demais");
    const nome = exige(/^(?:[A-Za-z][\w.-]*(?=[\s;|)}]|$)|\?(?=[\s{]))/u).toLowerCase();
    if (/^(?:\?|where|where-object)$/u.test(nome)) return filtro(entrada ?? desistir(nome));
    const conhecido = quem.assinatura(nome);
    if (conhecido === null) {
      if (entrada !== null) desistir(`| ${nome}`);
      const palavras: Array<Termo> = [];
      for (espacos(); !acabou(); espacos()) {
        if (desvio()) continue;
        // `-a.b` and `-a:b` get to the program in pieces, or not, by the version.
        const opcao = come(/^-[A-Za-z][\w=+/~-]*(?=[\s;|)}]|$)/u);
        if (opcao === null && /^-[A-Za-z]/u.test(resto())) desistir("-…");
        const [valor, ...mais] =
          opcao === null ? (palavra() ?? desistir(nome)) : [{ texto: opcao }];
        if (valor?.texto === undefined || mais.length > 0) return desistir(nome);
        palavras.push({ texto: valor.texto });
      }
      quem.programa(nome, palavras, aqui());
      return { linhas: true };
    }

    if (entrada !== null && !conhecido.tubo) desistir(`| ${nome}`);
    const dados = new Map<string, ReadonlyArray<Valor>>();
    const soltos: Array<ReadonlyArray<Valor>> = [];
    for (espacos(); !acabou(); espacos()) {
      if (desvio()) continue;
      const parametro = come(/^-[A-Za-z]+(?=[\s;|)}]|$)/u)
        ?.slice(1)
        .toLowerCase();
      if (parametro === undefined) {
        if (/^-(?!\d)/u.test(resto())) desistir("-…");
        soltos.push(palavra() ?? desistir(nome));
      } else if (dados.has(parametro)) desistir(`-${parametro}`);
      else if (conhecido.interruptores.has(parametro)) dados.set(parametro, []);
      else if (conhecido.valores.has(parametro)) {
        for (espacos(); desvio();) espacos();
        dados.set(parametro, palavra() ?? desistir(`-${parametro}`));
      } else if (/^(?:erroraction|ea)$/u.test(parametro)) {
        exige(/^\s+(?:silentlycontinue|continue|stop|ignore)(?=[\s;|)}]|$)/iu);
      } else desistir(`-${parametro}`);
    }
    const livres = conhecido.posicoes.filter(
      (qual) => !dados.has(qual) && !(qual === "path" && dados.has("literalpath")),
    );
    for (const valores of soltos) {
      const qual = livres.shift() ?? (conhecido.varias ? conhecido.posicoes.at(-1)! : null);
      if (qual === null) return desistir(nome);
      dados.set(qual, [...(dados.get(qual) ?? []), ...valores]);
    }

    if (/^(?:set|push)-location$/u.test(conhecido.nome)) {
      const [alvo, ...mais] = [...dados.values()].flat();
      if (alvo?.texto === undefined || mais.length > 0) return desistir("cd");
      const daqui = aqui();
      pasta = quem.entrar(alvo, daqui);
      if (conhecido.nome === "push-location") pilha = [...pilha, daqui];
      return DADOS;
    }
    if (conhecido.nome === "pop-location") {
      const daqui = aqui();
      pasta = quem.entrar({ texto: pilha.at(-1) ?? desistir(nome) }, daqui);
      pilha = pilha.slice(0, -1);
      return DADOS;
    }
    return quem.correr(conhecido.nome, dados, entrada, aqui());
  };

  /** One pipeline; `fim` is what may follow it. */
  const cadeia = (fim: RegExp): Valor => {
    espacos();
    let valor = /^(?:['"$(\d!]|@'|-\d|-not\b)/iu.test(resto()) ? expressao() : comando(null);
    for (espacos(); come(/^\|(?!\|)/u) !== null; espacos()) {
      espacos(true);
      valor = comando(valor);
    }
    if (desvio()) espacos();
    if (!fim.test(resto()) && !/^(?:$|[;\r\n]|&&)/u.test(resto())) desistir(resto().slice(0, 1));
    return valor;
  };

  /** It may run once, or not at all: what it gave a value to has none that is certain. */
  const blocoTalvez = () => {
    espacos(true);
    exige(/^\{/u);
    const antes = { pasta, pilha, conhecidas: new Set(vars.keys()) };
    corpo(/^\}/u);
    exige(/^\}/u);
    if (pasta !== antes.pasta || pilha !== antes.pilha) perdida = true;
    ({ pasta, pilha } = antes);
    for (const nome of vars.keys()) if (!antes.conhecidas.has(nome)) vars.set(nome, null);
    espacos(true);
  };

  const instrucao = (fim: RegExp) => {
    if (come(/^if(?=\s*\()/iu) !== null) {
      do {
        espacos(true);
        exige(/^\(/u);
        cadeia(/^\)/u);
        exige(/^\)/u);
        blocoTalvez();
      } while (come(/^elseif(?=\s*\()/iu) !== null);
      if (come(/^else(?=\s*\{)/iu) !== null) blocoTalvez();
      return;
    }
    const nome = /^\$(\w+)[ \t]*=(?!=)[ \t]*/u.exec(resto());
    if (nome === null) return void cadeia(fim);
    const qual = nome[1]!.toLowerCase();
    if (DA_SHELL.test(qual)) desistir(`$${qual} =`);
    i += nome[0].length;
    const antes = vars.get(qual);
    const valor = cadeia(fim);
    // Inside a block it may not happen: then it has one of two values.
    const igual = antes?.texto !== undefined && antes.texto === valor.texto;
    vars.set(qual, antes !== undefined && !igual ? null : valor);
  };

  const corpo = (fim: RegExp) => {
    for (;;) {
      while (come(/^(?:\s|;|&&|#[^\n]*)+/u) !== null);
      if (i >= texto.length || fim.test(resto())) return;
      instrucao(fim);
    }
  };

  if (texto.length > 20_000 || !CARACTERES.test(texto) || NUNCA.test(texto)) desistir("sinais");
  corpo(/^$/u);
  if (i < texto.length) desistir("fim");
};
