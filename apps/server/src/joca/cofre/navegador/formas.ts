// Joca Studio — COFRE-SRV: as formas em que um site normal mostra o mesmo dado, conforme o campo do cofre de
// onde ele vem. Cada uma é um pedaço de expressão regular para `redigir.ts`.
import type { JocaPersonalField } from "@t3tools/contracts";

export type TipoDeSegredo =
  | JocaPersonalField
  | "cvc"
  | "expiry"
  /** Personal data from a machine that does not say which field it is: every form that fits. */
  | "personal";

/**
 * `dentro`: the site it was entered on. Anywhere else a short number is on many pages by chance, so it
 * counts only written whole (`fora`), and never in text put together from several elements (`junto`).
 */
export type Onde = "dentro" | "fora" | "junto";

// Separadores que uma página ou um URL põe entre os dígitos de um número.
const SEPARADOR = String.raw`(?:[\s\-.,/()+_·‐-―]|%20){0,3}`;
const NAO_ANTES = String.raw`(?<![\p{L}\p{N}])`;
const NAO_DEPOIS = String.raw`(?![\p{L}\p{N}])`;

const escapar = (texto: string) => texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const separados = (texto: string) => [...texto].join(SEPARADOR);

const tal = (valor: string): ReadonlyArray<string> => {
  const url = encodeURIComponent(valor);
  const todas = [valor, JSON.stringify(valor).slice(1, -1), url, url.replace(/%20/g, "+")];
  return [...new Set(todas)].map(escapar);
};

/** Only the digits of a value made of numbers and separators; null when there is anything else. */
const soDigitos = (valor: string): string | null =>
  /^[\d\s\-.,/()+·‐-―]+$/.test(valor) ? valor.replace(/\D/g, "") : null;

/** The digits after the letters of a country: `PT245678901`. */
const depoisDasLetras = (valor: string): string | null => {
  const resto = /^\p{L}{1,3}[\s.-]?(\d[\d\s.-]*)$/u.exec(valor)?.[1];
  return resto === undefined ? null : resto.replace(/\D/g, "");
};

const numero = (digitos: string, onde: Onde): ReadonlyArray<string> => {
  // Um comprido também conta depois de um indicativo.
  if (digitos.length >= 7) return [separados(digitos)];
  if (onde === "dentro")
    return [String.raw`(?<!\d)${digitos.length < 4 ? digitos : separados(digitos)}(?!\d)`];
  if (onde === "junto" || digitos.length < 4 || /^(?:19\d\d|20\d\d|2100)$/.test(digitos)) return [];
  const inteiro = String.raw`(?<![\p{L}\p{N}]|\d[.,])${digitos}(?![\p{L}\p{N}]|[.,]\d)`;
  if (digitos.length < 6) return [inteiro];
  // How sites write a code: `482 913`.
  const meio = `${digitos.slice(0, 3)}[ \\u00a0\\u202f·‐-―-]${digitos.slice(3)}`;
  return [
    inteiro,
    String.raw`(?<![\p{L}\p{N}]|\d[.,\- \u00a0\u202f])${meio}(?![\p{L}\p{N}]|[.,\- \u00a0\u202f]\d)`,
  ];
};

const ACENTOS: Readonly<Record<string, string>> = {
  a: "àáâãäå",
  c: "ç",
  e: "èéêë",
  i: "ìíîï",
  n: "ñ",
  o: "òóôõöø",
  u: "ùúûü",
  y: "ýÿ",
};
/** `João` also as `JOAO`, whichever of the two is saved. */
const semAcentos = (texto: string) =>
  [...texto.normalize("NFD").replace(/\p{M}/gu, "")]
    .map((letra) => {
      const com = ACENTOS[letra.toLowerCase()];
      return com === undefined ? escapar(letra) : `[${letra}${com}]\\p{M}?`;
    })
    .join("");

/** With and without the country's prefix, which has up to three digits. */
const telefone = (valor: string, onde: Onde): ReadonlyArray<string> => {
  const digitos = valor.replace(/\p{L}.*$/u, "").replace(/\D/g, "");
  const internacional = /^\D*(?:\+|00)/.test(valor) || digitos.length > 10;
  const inteiro = digitos.replace(/^0+/, "");
  return [digitos, inteiro, ...(internacional ? [1, 2, 3].map((n) => inteiro.slice(n)) : [])]
    .filter((forma, i, todas) => forma.length >= 7 && todas.indexOf(forma) === i)
    .flatMap((forma) => numero(forma, onde));
};

/** What comes before the number of a floor or of a unit: the same in many addresses. */
const FRACAO =
  /^(?:\d+\s)?(?:lote|piso|andar|apt|apto|apartamento|apartado|bloco|porta|sala|loja|fra[cç][aã]o|casa|km|box|unit|flat|suite|floor)(?!\p{L})/iu;
const SO_O_TIPO_DE_RUA =
  /^(?:rua|r|avenida|av|travessa|praceta|pra[cç]a|largo|estrada|alameda|beco|cal[cç]ada|quinta|urbaniza[cç][aã]o|street|road|avenue|calle|rue)[.\s]+\d+\s?\p{L}?$/iu;
/** How a site shortens the kind of street, or writes in full what was saved short. */
const TIPOS_DE_RUA = ["rua|r", "avenida|av|avda", "travessa|tv|trav", "pra[cç]a|p[cç]", "largo|lg"];
const PORTA = /^(\d{1,5})[\s-]?(\p{L})?$/u;
/** The street and the door of what goes on to the floor: `Rua das Flores 12 2.º Dto`. Not the `24` of a date. */
const ATE_A_PORTA = /^\p{L}.*?\p{L}{2,}.*?\s\d{1,5}(?:[\s-]?\p{L})?(?=\s(?!de\s)|\s?[-–]\s?\d)/iu;
const NUMERO_DA_PORTA = String.raw`(?:n\.?\s?[ºo°]?\.?\s?)?`;
const ENTRE_PALAVRAS = String.raw`(?:[\s,+]|%20|%2C|\\n){1,6}`;

const ruaEPorta = (parte: string) =>
  !FRACAO.test(parte) &&
  !SO_O_TIPO_DE_RUA.test(parte) &&
  (/\p{L}{2,}.*\s\d{1,5}(?:[\s-]?\p{L})?$/iu.test(parte) ||
    /^\d{1,5}\p{L}?\s(?!de\s)\p{L}+\s\p{L}+/iu.test(parte));

/** Words in a row, with or without accents. */
const frase = (parte: string, rua = false) => {
  // `12 A` and `12-A` are one door.
  const palavras = (rua ? parte.replace(/\s(\d{1,5})[\s-](\p{L})$/u, " $1$2") : parte)
    .split(/\s+/)
    .map((palavra, i) => {
      const tipo =
        rua && i === 0
          ? TIPOS_DE_RUA.find((nomes) =>
              new RegExp(`^(?:${nomes})$`, "iu").test(palavra.replace(/\.$/, "")),
            )
          : undefined;
      if (tipo !== undefined) return `(?:${tipo})\\.?`;
      const porta = rua ? PORTA.exec(palavra) : null;
      if (porta?.[2] !== undefined) return `${porta[1]}[\\s-]?${porta[2]}`;
      const url = encodeURIComponent(palavra);
      const escrita = semAcentos(palavra);
      return url === palavra ? escrita : `(?:${escrita}|${escapar(url)})`;
    });
  return `${NAO_ANTES}${palavras
    .map((palavra, i) =>
      i === 0
        ? palavra
        : `${ENTRE_PALAVRAS}${/^\d/.test(palavra) ? NUMERO_DA_PORTA : ""}${palavra}`,
    )
    .join("")}${NAO_DEPOIS}`;
};

/** Each part with a number that says whose it is: street and door, postal code. Never a street or a town alone. */
const morada = (valor: string, onde: Onde): ReadonlyArray<string> => {
  const partes: Array<string> = [];
  for (const pedaco of valor.split(/[,;\n]+/)) {
    const parte = pedaco
      .replace(/(?<!\p{L})n\.?\s?[ºo°]\.?\s?(?=\d)/giu, "")
      .trim()
      .replace(/\s+/g, " ");
    const antes = partes.at(-1);
    // `Rua das Flores, 12`: the door belongs to the street before it.
    if (antes !== undefined && /^\d{1,4}\s?\p{L}?$/u.test(parte) && !/\d\s?\p{L}?$/u.test(antes))
      partes[partes.length - 1] = `${antes} ${parte}`;
    else if (parte !== "") partes.push(parte);
  }
  const postais = valor.match(/(?<![\d-])(?:\d{4}[-\s]\d{3}|\d{5})(?![\d-])/g) ?? [];
  return [
    // The whole part first, or only its beginning would be hidden.
    ...partes
      .flatMap((parte) => [parte, ATE_A_PORTA.exec(parte)?.[0] ?? parte])
      .filter(ruaEPorta)
      .map((parte) => frase(parte, true)),
    ...postais.flatMap((postal) => numero(postal.replace(/\D/g, ""), onde)),
  ];
};

const MESES = [
  "janeiro|january|jan",
  "fevereiro|february|fev|feb",
  "março|marco|march|mar",
  "abril|april|abr|apr",
  "maio|may|mai",
  "junho|june|jun",
  "julho|july|jul",
  "agosto|august|ago|aug",
  "setembro|september|set|sept|sep",
  "outubro|october|out|oct",
  "novembro|november|nov",
  "dezembro|december|dez|dec",
];
const BARRA = String.raw`\s?[/.\-]\s?`;
const NA_FRASE = String.raw`(?:st|nd|rd|th|[ºª.])?(?:\s|,|\bde\b|\bof\b|[/\-.]){1,6}`;
const umaData = (forma: string) =>
  String.raw`(?<![\p{L}\p{N}]|\d[/.\-])${forma}(?![\p{L}\p{N}]|[/.\-]\d)`;

const nomeDoMes = (mes: number) => String.raw`(?:${MESES[mes - 1]})\.?`;
const doisDigitos = (n: number) => String(n).padStart(2, "0");
const comOuSemZero = (n: number) => (n < 10 ? `0?${n}` : String(n));

const validade = (valor: string): ReadonlyArray<string> => {
  const lida = /^(\d{1,2})\D+(\d{4})$/.exec(valor);
  const mes = Number(lida?.[1]);
  if (lida === null || mes < 1 || mes > 12) return tal(valor);
  const ano = lida[2]!;
  const curto = ano.slice(2);
  return [
    `${comOuSemZero(mes)}${BARRA}(?:${ano}|${curto})`,
    `${ano}${BARRA}${comOuSemZero(mes)}`,
    `${doisDigitos(mes)}${ano}`,
    `${nomeDoMes(mes)}(?:${NA_FRASE}${ano}|\\s?[/\\-'’]\\s?${curto})`,
  ].map(umaData);
};

/** With letters around its digits, and with or without the country before them: `ES12345678Z`. */
const DOCUMENTO = /^(?:\p{L}{2})?[\s.-]?(\p{L}?\d[\d\s.-]{5,}\p{L}?)$/u;

const comLetras = (valor: string, onde: Onde): ReadonlyArray<string> => {
  const digitos = depoisDasLetras(valor);
  const limpo = (texto: string) => separados(texto.replace(/[^\p{L}\p{N}]/gu, ""));
  const semPais = DOCUMENTO.exec(valor)?.[1];
  return [
    `${NAO_ANTES}${limpo(valor)}${NAO_DEPOIS}`,
    ...(semPais === undefined
      ? []
      : [`${NAO_ANTES}(?:\\p{L}{2}${SEPARADOR})?${limpo(semPais)}${NAO_DEPOIS}`]),
    ...(digitos === null ? [] : numero(digitos, onde)),
  ];
};

/** O que não tem um tipo próprio: um número com qualquer separação, ou o texto tal e qual. */
const comum = (valor: string, onde: Onde): ReadonlyArray<string> => {
  const digitos = soDigitos(valor);
  if (digitos !== null && digitos.length > 0 && (digitos.length >= 4 || /^\d+$/.test(valor)))
    return numero(digitos, onde);
  // Uma palavra-passe muito curta não pode tapar letras de outras palavras.
  return valor.length < 4
    ? tal(valor).map((forma) => `${NAO_ANTES}${forma}${NAO_DEPOIS}`)
    : tal(valor);
};

export const formasDe = (
  valor: string,
  tipo: TipoDeSegredo | undefined,
  onde: Onde,
): ReadonlyArray<string> => {
  switch (tipo) {
    // Three digits, or a month and a year, are on any page.
    case "cvc":
      return onde === "dentro" ? comum(valor, onde) : [];
    case "expiry":
      return onde === "dentro" ? validade(valor) : [];
    case "phone":
      return [...comum(valor, onde), ...telefone(valor, onde)];
    case "nif":
      return [...comum(valor, onde), ...comLetras(valor, onde)];
    case "name":
      return [...comum(valor, onde), frase(valor)];
    case "address":
      return [...comum(valor, onde), ...morada(valor, onde)];
    case "personal": {
      const resto =
        soDigitos(valor) !== null
          ? telefone(valor, onde)
          : DOCUMENTO.test(valor)
            ? comLetras(valor, onde)
            : [...morada(valor, onde), ...(/^[\p{L}\s.'-]+$/u.test(valor) ? [frase(valor)] : [])];
      return [...comum(valor, onde), ...resto];
    }
    default:
      return comum(valor, onde);
  }
};

/** Os dígitos que uma página pode mostrar aos bocados; null quando não é um número só. */
export const digitosDoSegredo = (valor: string, tipo: TipoDeSegredo | undefined): string | null =>
  tipo === "expiry"
    ? null
    : (soDigitos(valor) ?? (tipo === "nif" || tipo === "personal" ? depoisDasLetras(valor) : null));
