/**
 * Turns text into what a European Portuguese voice can read out: English names spelled the way
 * they are said, and figures, hours and money in words. The voice's phonemizer reads the plain
 * digits; this covers what it gets wrong.
 */

/** A word or phrase as it is written, and as a Portuguese reader would spell its sound. */
export interface JocaPronuncia {
  readonly escrita: string;
  readonly dita: string;
}

/** Built-in spellings. The person's own list wins over these. */
const JOCA_PRONUNCIAS: ReadonlyArray<JocaPronuncia> = (
  [
    ["GitHub", "guit âb"],
    ["Git", "guit"],
    ["Claude Code", "clód côud"],
    ["Claude", "clód"],
    ["Codex", "có déks"],
    ["Gemini", "gémini"],
    ["ChatGPT", "chat gê pê tê"],
    ["OpenAI", "ôpene ei ai"],
    ["Anthropic", "antrópic"],
    ["OpenCode", "ôpene côud"],
    ["Visual Studio Code", "víjual estúdio côud"],
    ["VS Code", "vê ésse côud"],
    ["Joca Studio", "jóca estúdio"],
    ["pull request", "pul ricuést"],
    ["push", "puxe"],
    ["merge", "mârdj"],
    ["branch", "brantch"],
    ["deploy", "diplói"],
    ["build", "bild"],
    ["browser", "bráuzer"],
    ["backend", "béque énd"],
    ["frontend", "frônt énd"],
    ["full stack", "ful stáque"],
    ["debug", "dibâg"],
    ["bug", "bâg"],
    ["bugs", "bâgs"],
    ["token", "tôkene"],
    ["tokens", "tôkenes"],
    ["prompt", "prômpt"],
    ["software", "sóftuér"],
    ["hardware", "arduér"],
    ["download", "daunlôud"],
    ["upload", "âplôud"],
    ["update", "âpdeit"],
    ["release", "rilís"],
    ["email", "imêil"],
    ["online", "onlaine"],
    ["offline", "óf laine"],
    ["workflow", "uârc flôu"],
    ["worktree", "uârc tri"],
    ["framework", "frêime uârque"],
    ["setup", "setâp"],
    ["login", "lóguin"],
    ["logout", "logaute"],
    ["dashboard", "déche bórd"],
    ["feedback", "fide béque"],
    ["design", "dizaine"],
    ["designer", "dizáiner"],
    ["layout", "leiaute"],
    ["mockup", "móc âp"],
    ["live", "laive"],
    ["skill", "esquil"],
    ["skills", "esquils"],
    ["Node.js", "nôud djêi ésse"],
    ["Next.js", "nécsst djêi ésse"],
    ["Node", "nôud"],
    ["React", "riékte"],
    ["Laravel", "laravél"],
    ["WordPress", "uârd préss"],
    ["Shopify", "xópifai"],
    ["TypeScript", "táipe escript"],
    ["JavaScript", "djava escript"],
    ["Python", "páiton"],
    ["Docker", "dóquer"],
    ["Cloudflare", "cláud flér"],
    ["Linux", "línuques"],
    ["Windows", "uíndouz"],
    ["macOS", "maque ó ésse"],
    ["iPhone", "aifóne"],
    ["Android", "andróid"],
    ["Google", "gúguel"],
    ["Slack", "esláque"],
    ["Discord", "discórd"],
    ["WhatsApp", "uótsape"],
    ["YouTube", "iutube"],
    ["Wi-Fi", "uaifai"],
    ["API", "á pê i"],
    ["APIs", "á pê is"],
    ["CSS", "cê ésse ésse"],
    ["HTML", "agá tê éme éle"],
    ["JSON", "djêison"],
    ["URL", "u érre éle"],
    ["URLs", "u érre éles"],
    ["UI", "u i"],
    ["UX", "u xis"],
    ["PR", "pê érre"],
    ["PRs", "pê érres"],
    ["MCP", "éme cê pê"],
    ["SDK", "ésse dê cá"],
    ["CLI", "cê éle i"],
    ["IDE", "i dê é"],
    ["GPU", "gê pê u"],
    ["CPU", "cê pê u"],
    ["SSD", "ésse ésse dê"],
    ["PDF", "pê dê éfe"],
    ["npm", "éne pê éme"],
    ["SQL", "ésse quê éle"],
  ] as const
).map(([escrita, dita]) => ({ escrita, dita }));

// Acronyms keep their capitals, so "ui" or "pr" in lowercase stay as written.
const isAcronym = (word: string) => word.length > 1 && /^[A-Z]{2,}s?$/.test(word);

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const START = "(?<![\\p{L}\\p{N}_])";
const END = "(?![\\p{L}\\p{N}_])";

function spellNames(text: string, own: ReadonlyArray<JocaPronuncia>) {
  const mine = new Map<string, string>();
  const acronyms = new Map<string, string>();
  const names = new Map<string, string>();
  for (const { escrita, dita } of JOCA_PRONUNCIAS)
    if (isAcronym(escrita)) acronyms.set(escrita, dita);
    else names.set(escrita.toLowerCase(), dita);
  for (const { escrita, dita } of own)
    if (escrita.trim() && dita.trim()) mine.set(escrita.trim().toLowerCase(), dita.trim());
  // Longest first: "Claude Code" before "Claude".
  const keys = [...mine.keys(), ...acronyms.keys(), ...names.keys()];
  keys.sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`${START}(?:${keys.map(escapeRegExp).join("|")})${END}`, "giu");
  return text.replace(pattern, (match) => {
    const lower = match.toLowerCase();
    return mine.get(lower) ?? acronyms.get(match) ?? names.get(lower) ?? match;
  });
}

const UNITS = [
  "zero",
  "um",
  "dois",
  "três",
  "quatro",
  "cinco",
  "seis",
  "sete",
  "oito",
  "nove",
  "dez",
  "onze",
  "doze",
  "treze",
  "catorze",
  "quinze",
  "dezasseis",
  "dezassete",
  "dezoito",
  "dezanove",
];
const TENS = ["", "", "vinte", "trinta", "quarenta", "cinquenta"];

/** 0 to 59 in words, feminine for the hours ("duas horas"). */
function small(value: number, feminine = false): string {
  const word =
    value < 20
      ? UNITS[value]!
      : value % 10 === 0
        ? TENS[value / 10]!
        : `${TENS[Math.floor(value / 10)]!} e ${small(value % 10, feminine)}`;
  return feminine ? word.replace(/um$/, "uma").replace(/dois$/, "duas") : word;
}

function hour(hours: string, minutes: string | undefined) {
  const h = Number(hours);
  const m = minutes === undefined ? 0 : Number(minutes);
  if (h > 23 || m > 59) return undefined;
  if (m === 0) return `${small(h, true)} ${h === 1 ? "hora" : "horas"}`;
  return `${small(h, true)} e ${small(m)}`;
}

const ORDINAL_UNITS = [
  "",
  "primeiro",
  "segundo",
  "terceiro",
  "quarto",
  "quinto",
  "sexto",
  "sétimo",
  "oitavo",
  "nono",
];
const ORDINAL_TENS = [
  "",
  "décimo",
  "vigésimo",
  "trigésimo",
  "quadragésimo",
  "quinquagésimo",
  "sexagésimo",
  "septuagésimo",
  "octogésimo",
  "nonagésimo",
];

function ordinal(value: number, feminine: boolean) {
  const words = [ORDINAL_TENS[Math.floor(value / 10)], ORDINAL_UNITS[value % 10]]
    .filter(Boolean)
    .map((word) => (feminine ? word!.replace(/o$/, "a") : word))
    .join(" ");
  return words;
}

const UNIT_WORDS: Readonly<Record<string, readonly [string, string]>> = {
  KB: ["quilobáite", "quilobáites"],
  MB: ["mega", "megas"],
  GB: ["giga", "gigas"],
  TB: ["téra", "téras"],
  ms: ["milissegundo", "milissegundos"],
  km: ["quilómetro", "quilómetros"],
  kg: ["quilo", "quilos"],
  cm: ["centímetro", "centímetros"],
  mm: ["milímetro", "milímetros"],
  min: ["minuto", "minutos"],
};

const ABBREVIATIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<![\p{L}])n\.º/giu, "número"],
  [/(?<![\p{L}])Dr\.(?=\s)/gu, "doutor"],
  [/(?<![\p{L}])Dra\.(?=\s)/gu, "doutora"],
  [/(?<![\p{L}])Sr\.(?=\s)/gu, "senhor"],
  [/(?<![\p{L}])Sra\.(?=\s)/gu, "senhora"],
  [/(?<![\p{L}])Eng\.º?(?=\s)/gu, "engenheiro"],
  [/(?<![\p{L}])etc\./giu, "etcétera."],
  [/(?<![\p{L}])e\/ou(?![\p{L}])/giu, "e ou"],
];

/** Figures written the ways the phonemizer does not read, rewritten to ones it does. */
function spellFigures(text: string) {
  let out = text;
  for (const [pattern, words] of ABBREVIATIONS) out = out.replace(pattern, words);
  // 16:30, 16h30, 16h and 9:05 are hours; 1:2 and 10:100 are not.
  out = out.replace(
    /(?<![\p{N}:.,])(\d{1,2})(?::([0-5]\d)|h([0-5]\d)?)(?![\p{L}\p{N}:])/gu,
    (match, h, colon, minutes) => hour(h, colon ?? minutes) ?? match,
  );
  out = out.replace(
    /(?<![\p{N}/])(\d{1,2})\/(\d{1,2})\/(\d{4})(?![\p{N}/])/gu,
    (match, day, month, year) => {
      const name = [
        "janeiro",
        "fevereiro",
        "março",
        "abril",
        "maio",
        "junho",
        "julho",
        "agosto",
        "setembro",
        "outubro",
        "novembro",
        "dezembro",
      ][Number(month) - 1];
      return name && Number(day) <= 31 ? `${day} de ${name} de ${year}` : match;
    },
  );
  out = out.replace(
    /(?<![\p{L}\p{N}])(\d{1,2})\.?(º|ª)(?![\p{L}])/gu,
    (match, value, mark) => ordinal(Number(value), mark === "ª") || match,
  );
  // "€ 24,50" reads as "24,50 €".
  out = out.replace(/€\s?(\d+(?:\.\d{3})*(?:,\d{1,2})?)/gu, "$1 €");
  out = out.replace(/\$\s?(\d+(?:\.\d{3})*(?:,\d{1,2})?)/gu, (_, value: string) =>
    /^1(?:,00)?$/u.test(value) ? "1 dólar" : `${value.replace(/,00$/u, "")} dólares`,
  );
  // One decimal is tens of cents, filled in before the rule for amounts under a euro.
  out = out.replace(/(\d+),(\d)\s?€/gu, "$1,$20 €");
  out = out.replace(/(?<![\p{N},.])0,(\d{2})\s?€/gu, (_, cents) =>
    cents === "01" ? "1 cêntimo" : `${Number(cents)} cêntimos`,
  );
  // Read as a whole number, "05" loses its zero and 50,05 turns into 50,5: digit by digit.
  out = out.replace(
    /(\d+),(0\d*)(?![\p{N}]|\s?€)(\s?%)?/gu,
    (_, whole: string, decimals: string, percent?: string) =>
      `${whole} vírgula ${[...decimals].join(" ")}${percent ? " por cento" : ""}`,
  );
  out = out.replace(/(\d+),(\d+)\s?%/gu, "$1 vírgula $2 por cento");
  // Versions and dotted numbers ("2.1.1", "3.5"); "1.000" is one thousand and stays.
  out = out.replace(/(?<![\p{N}.])\d+(?:\.\d+)+(?![\p{N}])/gu, (match) =>
    /^\d{1,3}(?:\.\d{3})+$/.test(match) ? match : match.split(".").join(" ponto "),
  );
  out = out.replace(
    /(\d+(?:,\d+)?)\s?(KB|MB|GB|TB|ms|km|kg|cm|mm|min)(?![\p{L}\p{N}])/gu,
    (_, value, unit) => `${value} ${UNIT_WORDS[unit]![value === "1" ? 0 : 1]}`,
  );
  // Letters stuck to digits ("v2", "3D") would be read as one word.
  out = out.replace(/(?<=\p{L})(?=\d)|(?<=\d)(?=\p{L})/gu, " ");
  return out
    .replace(/(?<![\p{L}\p{N}])#\s?(?=\d)/gu, "número ")
    .replace(/\s?\+\s?(?=\p{N})/gu, " mais ")
    .replace(/\s=\s/gu, " igual a ")
    .replace(/\s?&\s?/gu, " e ")
    .replace(/(?<=\p{L})@(?=\p{L})/gu, " arroba ")
    .replace(/_/g, " ");
}

/**
 * What the voice reads for `text`. A final mark is added when there is none: without it the voice
 * stops on the last syllable.
 */
export function jocaTextoParaFalar(text: string, own: ReadonlyArray<JocaPronuncia> = []) {
  const spoken = spellFigures(spellNames(text, own)).trim();
  if (!spoken) return "";
  return /[.!?…]["'»)\]”’]*$/u.test(spoken) ? spoken : `${spoken.replace(/[,;:—-]+$/u, "")}.`;
}
