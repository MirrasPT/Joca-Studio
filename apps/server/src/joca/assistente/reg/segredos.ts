// JOCA: REG — limpa segredos do registo, da base, dos avisos e do cartão. Puro. Na dúvida, esconde a mais: quem
// aprova pede o texto inteiro (`avisos/inteiros.ts`), por isso o que aqui se tapa nunca se aprova às cegas. Recebe
// sempre o texto original e limpa-se antes de cortar: num pedaço já não se vê onde acaba um segredo. Um comando
// que esteja dentro ou logo a seguir ao segredo corre, por isso nunca se tapa com ele.
import { taparSegredos } from "@t3tools/shared/jocaSegredos";

const SEGREDO = "[segredo]";
const MAX_ARGUMENTOS = 200;

const NOMES =
  "password|passwd|passphrase|pass|mysql_pwd|palavra-passe|senha|secret|token|api[_-]?key|authorization|cookie|private[_-]?key|client_secret|cvc|cvv|csc";

/** Secrets known by their own shape, with no name beside them. */
const FORMAS: ReadonlyArray<RegExp> = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bsk-[A-Za-z0-9_-]{8,}/g,
  /\b[rs]k_(?:live|test)_[A-Za-z0-9]{8,}/g,
  /\bAIza[0-9A-Za-z_-]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_\w+/g,
  /\bxox[abpr]-[\w-]+/g,
  /\bya29\.[\w.-]+/g,
];

// `\beyJ…`, with what comes before it in the same run kept: looked for from each `eyJ` in a run,
// a long one was walked once for each.
const JWT = /(?<![\w-])(?=[\w-]+\.[\w-]+\.[\w-])((?:[\w-]*?-)??)eyJ[\w-]+\.[\w-]+\.[\w-]+/g;

// 12–19 digits with at most 3 separators (spaces, hyphens or dots) between them.
const CANDIDATO_A_CARTAO = /(?<!\d)\d(?:[ .-]?\d){11,18}(?!\d)/g;

const taparNumerosDeCartao = (texto: string): string =>
  texto.replace(CANDIDATO_A_CARTAO, (numero) =>
    numero.replace(/\d/g, "").length <= 3 ? "[cartão]" : numero,
  );

/** What comes right before a secret. Each run of name characters is entered once, at its start. */
const ANTES = new RegExp(
  [
    // `https://user:` — not `localhost:3000/`.
    "(?<url>(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*://[^\\s:@/\"'`]*:)(?!\\d{1,5}(?:[/?#\\s\"'`)]|$))",
    "(?<query>[?&][\\w.-]*(?:token|key|password|sig|signature|code|otp|session)=)",
    // Whole lines: "Basic <base64>", a jar of cookies and an app password have spaces inside.
    "(?<linha>(?<![a-z0-9_-])[a-z0-9_-]*?(?:authorization|cookie|app[_-]?password)\\\\?[\"']?\\s*[:=][^\\S\\r\\n]*)",
    // The name ends in a secret word, or has one before a last `_…` or `-…`. In two arms, so that a
    // long name is walked once: the second only tries the last secret word there is.
    `(?<nome>(?<![a-z0-9_-])(?:[a-z0-9_-]*(?:${NOMES})|(?=(?<raiz>[a-z0-9_-]*(?:${NOMES})[_-]))\\k<raiz>[a-z0-9_]*)\\\\?["']?\\s*[:=][^\\S\\r\\n]*)`,
    `(?<opcao>(?<=^|[\\s"'\`])--(?:[a-z0-9]+-)*(?:${NOMES})\\s+(?!-))`,
    // `-u 1000:1000` is a user and a group.
    "(?<conta>(?<=^|\\s)(?:-u|--user|--proxy-user)(?:\\s*|=)\\\\?[\"']?(?!\\d+:\\d+(?:\\s|$))[^\\s:\"'\\\\]+:)",
    "(?<ssh>(?<=\\bsshpass\\s+)-p\\s*)",
    // PowerShell's own: only quoted, and `"$name"` is a variable.
    '(?<ps>(?:(?<=^|\\s)-password|\\bConvertTo-SecureString(?:\\s+-(?:String|AsPlainText|Force))*)\\s+(?=\\\\*["\'])(?!\\\\*"\\$(?:env:)?\\w+\\\\*"))',
    // MySQL's password glued to `-p`: taken only in its own commands (`noMysql`).
    "(?<sql>(?<=\\s)-p(?![\\s]|[\\d.:]+:\\d+(?:/\\w+)?(?:\\s|$)))",
    "(?<portador>\\bBearer\\s+)",
    "(?<cvc>\\b(?:cvc|cvv|csc)\\s+(?=\\d{3,4}\\b))",
  ].join("|"),
  "gi",
);

/** What stands where the value would: `$TOKEN`, `$(gh auth token)`, `true`, the type of a field. */
const NAO_E_VALOR =
  /^\\?"?(?:(?:[Bb]asic|[Bb]earer|[Tt]oken|[Aa]pi[Kk]ey|[Bb]ot|[Dd]igest)\s+)?(?:\$(?:env:)?(?:[A-Z_][A-Z0-9_]*|\{[A-Z_][A-Z0-9_]*\})|\$\((?:[^()]|\([^()]*\))*\)|(?:true|false|null|undefined|string|number|boolean))(?=$|[\s"'\\;,&|)}\]@])/;

interface Aspas {
  readonly de: number;
  /** Where the closing quote is, or the end of the text when nothing closes it. */
  readonly ate: number;
}

/** How many backslashes are right before `i`. */
const barrasAntes = (texto: string, i: number): number => {
  let n = 0;
  while (texto[i - 1 - n] === "\\") n += 1;
  return n;
};

/** The quote that closes the one at `i`, itself written after `barras` backslashes (`\"` in JSON). */
const fechaAspas = (texto: string, i: number, barras: number, limite: number): number => {
  const aspas = texto[i]!;
  for (let j = texto.indexOf(aspas, i + 1); j !== -1 && j < limite;) {
    const antes = barrasAntes(texto, j);
    // The way a shell writes an apostrophe inside single quotes.
    if (aspas === "'" && barras === 0 && texto.startsWith("'\\''", j)) {
      j = texto.indexOf(aspas, j + 4);
      continue;
    }
    if (
      (aspas === "'" && barras === 0) ||
      (antes >= barras && (antes - barras) % (2 * barras + 2) === 0)
    ) {
      return j;
    }
    j = texto.indexOf(aspas, j + 1);
  }
  return limite;
};

const eAspas = (letra: string | undefined) => letra === '"' || letra === "'";

/** The quoted stretches of a text, as a shell and JSON read it. The apostrophe of `d'Ávila` is none. */
function* aspasDe(texto: string): Generator<Aspas> {
  for (let i = 0; i < texto.length; i += 1) {
    if (texto[i] === "\\") i += 1;
    else if (
      texto[i] === '"' ||
      (texto[i] === "'" &&
        !(/[\p{L}\d]/u.test(texto[i - 1] ?? "") && /\p{L}/u.test(texto[i + 1] ?? "")))
    ) {
      const ate = fechaAspas(texto, i, 0, texto.length);
      yield { de: i, ate };
      i = ate;
    }
  }
}

/**
 * Where the word at `i` ends: quoted parts whole, whatever is in them, up to a blank outside them or
 * to what ends a command. An address goes on past that: there it is part of the password.
 * `sabidos` keeps the end for one place in each stretch of 64 walked, so many secrets in one word
 * walk it once.
 */
const fimDaPalavra = (
  texto: string,
  i: number,
  limite: number,
  sabidos: Map<number, number>,
  naMorada: boolean,
): number => {
  const andados: Array<number> = [];
  let j = i;
  let troco = -1;
  while (
    j < limite &&
    !/\s/.test(texto[j]!) &&
    (naMorada || !(/[;|&]/.test(texto[j]!) || (/[<>]/.test(texto[j]!) && texto[j + 1] !== "(")))
  ) {
    // From a place walked before, the walk goes the same way.
    const sabido = sabidos.get(j);
    if (sabido !== undefined) {
      j = sabido;
      break;
    }
    if (j >> 6 !== troco) {
      troco = j >> 6;
      andados.push(j);
    }
    let barras = 0;
    while (texto[j + barras] === "\\") barras += 1;
    if (eAspas(texto[j + barras])) {
      j = fechaAspas(texto, j + barras, barras, limite) + 1;
      // What follows the quote here ends the word in a shell, and the value in JSON.
      if (/[,;}\]):&|<>]/.test(texto[j] ?? "")) break;
    } else j += barras > 0 ? barras + 1 : 1;
  }
  const fim = Math.min(j, limite);
  for (const andado of andados) sabidos.set(andado, fim);
  return fim;
};

/** Without the punctuation that ends a value; the `]` of a `[segredo]` already there stays. */
const aparar = (texto: string, de: number, ate: number): number => {
  let fim = ate;
  while (fim > de && ",;}]".includes(texto[fim - 1]!)) fim -= 1;
  return fim < ate && fim - 8 >= de && texto.startsWith("[segredo", fim - 8) ? fim + 1 : fim;
};

const QUEBRA = /[\r\n]/g;
// In a value with blanks, what starts another command. `; name=value` goes on: a jar of cookies.
const SEPARADOR = /&&|\|\||\|\s|(?<=\s)&\s|;\s(?!\s*[\w.-]+=[^\s;]*\s*(?:[;"'\r\n]|$))/g;
/** Where a command starts that runs wherever it is written, and what closes it. */
const SUBSTITUICAO = /[$<>]\((?=\s*[^)\s])|`(?=[^`])/g;

/** Where `padrao` next is, from places that only go forward: the text is read once. */
const proximo = (texto: string, padrao: RegExp) => {
  let em = -1;
  return (de: number): number => {
    if (em < de) {
      const procura = new RegExp(padrao);
      procura.lastIndex = de;
      em = procura.exec(texto)?.index ?? texto.length;
    }
    return em;
  };
};

/** Programs that take a file or a folder called `mysql`, whose own flags start with `-p`. */
const SO_LHE_MEXE = /^(?:sudo\s+)?(?:find|ls|cp|mv|rm|tar|rsync|du|chown|chmod|mkdir|cat|grep)\s/;

/** Asked in order: whether the command at a place runs one of MySQL's programs. */
const noMysql = (texto: string) => {
  // A program's name, or what ends a command: a line that does not go on, `;`, `|` or `&`.
  const marcas =
    /(?<![\w-])(?:mysql|mysqldump|mariadb|mysqladmin)(?![\w/:-])|[;|]|(?<!>)&|(?<![\\`]\r?)\n/g;
  const aspas = aspasDe(texto);
  let dentro = aspas.next();
  let marca = marcas.exec(texto);
  let mysql = false;
  /** Where the command being read starts, and what in it may run another: any bracket does. */
  let inicio = 0;
  const corre = proximo(texto, /-exec|-ok|[(`{]/g);
  return (ate: number): boolean => {
    for (; marca !== null && marca.index < ate; marca = marcas.exec(texto)) {
      while (!dentro.done && dentro.value.ate < marca.index) dentro = aspas.next();
      const solto = dentro.done || dentro.value.de > marca.index;
      if (marca[0].length === 1) {
        if (solto) {
          mysql = false;
          inicio = marca.index + 1;
        }
      } else if (!mysql) {
        // Unless it is plainly only an argument: quoted, or run from inside, it may be the program.
        const antes = texto.slice(inicio, marca.index).trimStart();
        mysql = !solto || !SO_LHE_MEXE.test(antes) || corre(inicio) < marca.index;
      }
    }
    return mysql;
  };
};

/** The stretches of `texto` that may be a secret, in order. */
function* segredosDe(texto: string): Generator<readonly [de: number, ate: number]> {
  const aspas = aspasDe(texto);
  let dentro = aspas.next();
  let semArroba = 0;
  let arroba = -1;
  const mysql = noMysql(texto);
  // The next line break and the words already walked: looked for again from each secret, a long
  // line took seconds.
  let quebra = -1;
  const palavras = new Map<number, Map<number, number>>();
  const separador = proximo(texto, SEPARADOR);
  const substituicao = proximo(texto, SUBSTITUICAO);
  const parenteses = proximo(texto, /\)/g);
  const plica = proximo(texto, /`/g);
  /** Where a command inside the value starts, when it is closed before `fim`; `ate` without one. */
  const antesDoComando = (de: number, ate: number, fim: number): number => {
    const inicio = substituicao(de);
    if (inicio >= ate) return ate;
    const fecho = texto[inicio] === "`" ? plica(inicio + 1) : parenteses(inicio);
    return fecho < fim ? inicio : ate;
  };
  ANTES.lastIndex = 0;
  for (let achado = ANTES.exec(texto); achado !== null; achado = ANTES.exec(texto)) {
    const { url, query, linha, sql, cvc } = achado.groups!;
    const de = ANTES.lastIndex;
    // `-P` is the port.
    if (sql !== undefined && (texto[de - 1] !== "p" || !mysql(de))) continue;
    while (!dentro.done && dentro.value.ate < de) dentro = aspas.next();
    const citado = !dentro.done && dentro.value.de < de;
    // Inside quotes that opened before it, a value may have blanks: it goes on to where they close.
    const limite = citado ? dentro.value!.ate : texto.length;
    if (quebra < de) {
      QUEBRA.lastIndex = de;
      quebra = QUEBRA.exec(texto)?.index ?? texto.length;
    }
    const fimDaLinha = Math.min(quebra, limite);
    const comAspas = /^\\*["']/.test(texto.slice(de, limite));
    // Before looking for where it ends. `$TOKEN@` is only a name where the «@» ends the password of
    // an address: anywhere else what follows is part of it.
    const [nome] = NAO_E_VALOR.exec(texto.slice(de, Math.min(limite, de + 400))) ?? [];
    const naoEValor = nome !== undefined && (url !== undefined || texto[de + nome.length] !== "@");
    if (naoEValor && url === undefined) continue;
    const naMorada = url !== undefined;
    const quais = naMorada ? -1 - limite : limite;
    const sabidos = palavras.get(quais) ?? new Map<number, number>();
    palavras.set(quais, sabidos);
    const fimDaPalavraAqui = () => fimDaPalavra(texto, de, limite, sabidos, naMorada);
    let ate: number;
    if (url !== undefined) {
      if (de < semArroba) continue;
      const fim = citado ? fimDaLinha : fimDaPalavraAqui();
      // Asked even when what follows is no value. The next «@» is looked for again only once passed.
      if (arroba < de) {
        const achada = texto.indexOf("@", de);
        arroba = achada === -1 ? texto.length : achada;
      }
      if (arroba >= fim) semArroba = fim;
      if (naoEValor || arroba >= fim) continue;
      ate = de + /^[^@]*(?:@[^@/]*)*(?=@)/.exec(texto.slice(de, fim))![0].length;
    } else if (cvc !== undefined) {
      ate = fimDaPalavraAqui();
    } else if (query !== undefined) {
      const resto = texto.slice(de, citado ? fimDaLinha : fimDaPalavraAqui());
      ate = de + /^[^&#]*/.exec(resto)![0].length;
    } else if (!comAspas && sql === undefined && (citado || linha !== undefined)) {
      ate = Math.min(fimDaLinha, separador(de));
      while (ate < fimDaLinha && ate > de && /\s/.test(texto[ate - 1]!)) ate -= 1;
    } else {
      ate = fimDaPalavraAqui();
      if (!comAspas) ate = aparar(texto, de, ate);
    }
    // In quotes only what closes inside them counts: past them it is another command's.
    ate = antesDoComando(de, ate, comAspas ? ate : limite);
    if (ate <= de) continue;
    yield [de, ate];
    ANTES.lastIndex = ate;
  }
}

/** `'abc'` keeps its quotes, so what is left still reads as it was written. */
const semAsAspas = (valor: string): string => {
  const [aspas] = /^\\*["']/.exec(valor) ?? [""];
  return aspas !== "" && valor.length > aspas.length && valor.endsWith(aspas)
    ? `${aspas}${SEGREDO}${aspas}`
    : SEGREDO;
};

export const limparSegredos = (texto: string): string => {
  // First: a key has blanks inside, and a name before it would take only its first word.
  const semFormas = FORMAS.reduce((outro, forma) => outro.replace(forma, SEGREDO), texto).replace(
    JWT,
    `$1${SEGREDO}`,
  );
  let limpo = "";
  let i = 0;
  for (const [de, ate] of segredosDe(semFormas)) {
    limpo += semFormas.slice(i, de) + semAsAspas(semFormas.slice(de, ate));
    i = ate;
  }
  limpo += semFormas.slice(i);
  return taparNumerosDeCartao(limpo);
};

/**
 * For the log only: what the common detector still sees goes too, by whole sentences. A permission
 * request keeps `limparSegredos`, so that the person sees what they are saying yes to.
 */
export const limparParaRegisto = (texto: string): string =>
  taparSegredos(limparSegredos(texto), SEGREDO);

const NOME_DE_CHAVE =
  /(?:^|[_-])(?:password|passwd|passphrase|pass|mysql_pwd|palavra-passe|senha|secret|token|api[_-]?key|authorization|cookie|private[_-]?key|cvc|cvv|csc)(?:$|[_-])/;
// "appPassword" → "app_password", "secretRef" → "secret_ref": whole words only, so "maxTokens" stays.
const eChaveDeSegredo = (chave: string) =>
  NOME_DE_CHAVE.test(chave.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase());
const PROFUNDIDADE = 6;

type Tapar = (texto: string) => string;

/** `tapar` sees each text as written, before `JSON.stringify`, whose escapes would hide its end. */
const semChavesDeSegredo = (valor: unknown, profundidade: number, tapar: Tapar): unknown => {
  if (profundidade <= 0) return "…";
  if (typeof valor === "string") return tapar(valor);
  if (Array.isArray(valor)) {
    return valor.map((item) => semChavesDeSegredo(item, profundidade - 1, tapar));
  }
  if (valor === null || typeof valor !== "object") return valor;
  const limpo: Record<string, unknown> = {};
  for (const [chave, item] of Object.entries(valor)) {
    if (eChaveDeSegredo(chave)) continue;
    limpo[chave] = semChavesDeSegredo(item, profundidade - 1, tapar);
  }
  return limpo;
};

const tamanho = (valor: unknown) =>
  typeof valor === "string" ? valor.length : (JSON.stringify(valor) ?? "").length;

const apenas = (argumentos: Record<string, unknown>, chave: string) =>
  chave in argumentos ? { [chave]: argumentos[chave] } : {};

const comprimento = (valor: unknown) => `[texto: ${tamanho(valor)} caracteres]`;

// What is remembered or forgotten is never written down in words, only how long it is.
const semTextoDaMemoria = (operacoes: unknown) =>
  Array.isArray(operacoes)
    ? operacoes.map((operacao) => {
        const { action, content, oldText } = Object(operacao) as Record<string, unknown>;
        return {
          action,
          ...(content === undefined ? {} : { content: comprimento(content) }),
          ...(oldText === undefined ? {} : { oldText: comprimento(oldText) }),
        };
      })
    : comprimento(operacoes);

const especificos = (nome: string, argumentos: Record<string, unknown>, tapar: Tapar): unknown => {
  switch (nome) {
    case "request_secret":
      return apenas(argumentos, "label");
    case "preview_fill_login":
      return apenas(argumentos, "tabId");
    case "preview_act": {
      const resto = { ...argumentos };
      for (const chave of ["text", "values"]) {
        if (chave in resto) resto[chave] = comprimento(resto[chave]);
      }
      return resto;
    }
    case "preview_evaluate":
      return typeof argumentos.expression === "string"
        ? { ...argumentos, expression: tapar(argumentos.expression).slice(0, 80) }
        : argumentos;
    case "joca_memory":
      return { scope: argumentos.scope, operations: semTextoDaMemoria(argumentos.operations) };
    default:
      return argumentos;
  }
};

const semValoresDeSegredo = (valor: unknown, semRepetir: string | undefined): unknown => {
  // Before `JSON.stringify`, whose escapes would hide where a secret ends.
  if (typeof valor === "string") return limparSegredos(valor);
  if (Array.isArray(valor)) return valor.map((item) => semValoresDeSegredo(item, semRepetir));
  if (valor === null || typeof valor !== "object") return valor;
  return Object.fromEntries(
    Object.entries(valor)
      .filter(([, item]) => item !== semRepetir)
      .map(([chave, item]) => [
        chave,
        eChaveDeSegredo(chave) ? SEGREDO : semValoresDeSegredo(item, semRepetir),
      ]),
  );
};

/**
 * Every argument of a call, for its card: a secret is named and hidden, and nothing is left out in
 * silence. `semRepetir` is the sentence shown beside it.
 */
export const argumentosPorInteiro = (
  ferramenta: string,
  argumentos: unknown,
  semRepetir?: string,
): string => {
  const nome = nomeCurto(ferramenta);
  const base =
    nome === "preview_act" && argumentos !== null && typeof argumentos === "object"
      ? especificos(nome, argumentos as Record<string, unknown>, limparSegredos)
      : argumentos;
  return taparNumerosDeCartao(JSON.stringify(semValoresDeSegredo(base, semRepetir)) ?? "");
};

/** `mcp__<server>__<tool>` (Claude), `<server>.<tool>` (Codex) and bare names give the same name. */
const nomeCurto = (ferramenta: string) => ferramenta.split(/__|\./u).at(-1) ?? ferramenta;

const argumentosLimpos = (ferramenta: string, argumentos: unknown, tapar: Tapar): string => {
  if (argumentos === undefined || argumentos === null) return "";
  const nome = nomeCurto(ferramenta);
  if (typeof argumentos === "string") {
    const texto = nome === "joca_memory" ? comprimento(argumentos) : tapar(argumentos);
    return texto.slice(0, MAX_ARGUMENTOS);
  }
  const base =
    typeof argumentos === "object" && !Array.isArray(argumentos)
      ? especificos(nome, argumentos as Record<string, unknown>, tapar)
      : argumentos;
  const texto = JSON.stringify(semChavesDeSegredo(base, PROFUNDIDADE, tapar)) ?? "";
  return taparNumerosDeCartao(texto).slice(0, MAX_ARGUMENTOS);
};

export const limparArgumentos = (ferramenta: string, argumentos: unknown): string =>
  argumentosLimpos(ferramenta, argumentos, limparSegredos);

export const limparArgumentosParaRegisto = (ferramenta: string, argumentos: unknown): string =>
  argumentosLimpos(ferramenta, argumentos, limparParaRegisto);
