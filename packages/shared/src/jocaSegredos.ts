// JOCA: MEM — o que parece uma palavra-passe, um PIN ou uma chave escritos num texto. Puro. O servidor
// e a app usam as mesmas regras: um segredo apagado não fica em versões nem em cópias.

/** Characters nobody sees, which would split the words the rules look for. */
const INVISIVEIS = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/gu;

export const normalizarTexto = (texto: string) =>
  texto
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/** What a form says about its field. */
const DE_FORMULARIO =
  /^(?:obrigatori[ao]|opcional|required|optional|hidden|string|text|texto|null|undefined|sim|nao|yes|no)\b/u;
/** One word after the colon. */
const APOS_DOIS_PONTOS =
  /(?:palavra[ -]passe|password|passwd|senha|api[ _-]?key|chave privada|private key)\s*[:=]\s*(?<valor>[^\s,;]+)\s*(?:$|[,;])/gimu;
/** A page is where one is changed, not what it is. */
const PAGINA = /^["'`«“]?(?:https?:\/\/|www\.)/iu;

/** Asking for one. It never reaches a model, but it holds no password, so it is kept like any fact. */
const PEDIDO_DE_CREDENCIAL =
  /(?<!\b(?:nao|nunca|never|not|don't)\s+(?:\S+\s+)?)\b(pede|pedir|pergunta|perguntar|ask|request|solicita)\b[^.\n]{0,50}\b(palavra-passe|password|senha|api ?key|chave (?:d[ae] api|secreta|privada)|token(?! d[aeo]s? )|pin|cartao de credito|credenciais?|(?:codigo|numero|dados) (?:de acesso|de seguranca|de verificacao|d[ao]s? (?:alarme|banco|cartao|cofre|multibanco|telemovel)))\b/u;

// The prefixes come from each service's own pages, read on 2026-12-23: GitHub, Stripe, GitLab, Slack,
// AWS, Telegram, Hugging Face and npm. Google's and SendGrid's are the ones their pages show.
const SEGREDO_LITERAL = [
  // A real key has a long run with no hyphen that mixes letters and figures; a folder name has none.
  /(?<![A-Za-z0-9])sk-(?=[A-Za-z0-9_-]{20})(?:[A-Za-z0-9]{0,64}[-_]){0,12}?(?=[A-Za-z]*\d)(?=\d*[A-Za-z])[A-Za-z0-9]{16}/u,
  /\bnpm_[A-Za-z0-9]{30,}/u,
  /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/u,
  /\bgh[oprsu]_[A-Za-z0-9_.-]{20,}/u,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/u,
  /\b[rs]k_(live|test)_[A-Za-z0-9]{10,}/u,
  /\bwhsec_[A-Za-z0-9+/=]{16,}/u,
  /\bgl(pat|dt|rt|rtr)-[A-Za-z0-9_.-]{16,}/u,
  /\bxox[a-z][.-]/u,
  /\bxapp-[A-Za-z0-9]/u,
  /\bA(KIA|SIA)[0-9A-Z]{16}/u,
  /\bAIza[A-Za-z0-9_-]{30,}/u,
  /\bhf_[A-Za-z0-9]{20,}/u,
  /\b\d{6,12}:[A-Za-z0-9_-]{30,}/u,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/u,
];

/** What an address may show in place of the password, and what a local database comes with. */
const EXEMPLO =
  /^(?:(?:pass(?:word|wd)?|pwd|a?palavra(?:-?passe)?|senha|secret|segredo|change[-_]?(?:me|it)|example|exemplo)\d{0,4}|(?:my|your)[-_]?(?:pass(?:word|wd)?|secret|key)(?:[-_]?(?:pass(?:word|wd)?|secret|key|here|pw))?\d{0,4}|[*x.]+|[<[{$%].*)$/iu;
const COM_PALAVRA_PASSE = /\b[a-z][a-z0-9+.-]{0,40}:\/\/([^\s:/@]*):([^\s/@]+)@/giu;
const ENDERECO_COM_PALAVRA_PASSE = new RegExp(String.raw`${COM_PALAVRA_PASSE.source}\S*`, "giu");
/** RFC 3986 calls it `user:password` in an address. */
const enderecoComSegredo = (texto: string) =>
  [...texto.matchAll(COM_PALAVRA_PASSE)].some(
    ([, quem = "", palavra = ""]) =>
      !EXEMPLO.test(palavra) &&
      !(palavra.startsWith(quem) && /^\d{0,4}$/u.test(palavra.slice(quem.length))),
  );

/** brand-500, space-16px, gpt-4o-mini. Only for tokens and keys: casa-azul-2024 is a password. */
const NOME_COM_HIFEN = /^(?=.*[-_])(?:\p{L}+|\d+\p{L}{0,3})(?:[-_./](?:\p{L}+|\d+\p{L}{0,3}))+$/u;

const ALGORITMO = String.raw`(?:argon2(?:id|i|d)?|bcrypt|scrypt|pbkdf2|hmac|md5|sha-?\d+|aes-?\d*|[rhep]s\d{3}|x?ed\d+|x25519|curve25519|rsa-?\d*|blake\d\w*|chacha20\w*|base\d+|utf-?\d+|oauth2|fido2|wpa\d|ipv\d|http\d|1password)`;

/** Names and measures that have digits and are not secrets. */
const NAO_E_SEGREDO = [
  /^\d{4}-\d{2}-\d{2}$/u,
  /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/u,
  /^\d+(?:[.,]\d+)*\s*(?:[ap]x|r?em|%|m?s|min|h|[kmg]?b|bits?|[kmg]?hz|m?[av]|ohms?|[km]?w|[mck]?m|k?g|dias?|days?|d[ií]gitos?|digits?|chars?|characters?|caracteres)$/iu,
  /^(?:gpio|io|pin|pino|[ad]|p[a-k])[-_]?\d{1,3}$/iu,
  new RegExp(String.raw`^${ALGORITMO}(?:[-_/](?:${ALGORITMO}|gcm|cbc|psk|\d{1,3}))*$`, "iu"),
  /^v?\d+(?:[.x]\d+)+\w*$/iu,
  /^(?:gpt|claude|gemini|llama|qwen|mistral|deepseek|flux|sdxl|whisper|sonnet|opus|haiku|node|python|php|java|es)[\d.]+\w*$/iu,
];

const NOME_DE_PALAVRA_PASSE = String.raw`(?<!gestor de )(?:palavra[ -]passe|password|passphrase|passcode|passwd|senha|pass(?= d[aeo]s? ))`;
const NOME_DE_CODIGO = String.raw`(?:pin|puk|cvv|(?:door|alarm|access|security|gate) code|c[oó]digo (?:pin|secreto|de (?:acesso|seguran[cç]a)|d[ao]s? (?:alarme|cart[aã]o(?!\s+(?:d[aeo]\s+)?(?:fidelidade|s[oó]cio|cliente|pontos|membro|estudante|biblioteca|desconto|gin[aá]sio))|cofre|garagem|multibanco|port[aã]o|porta|telem[oó]vel|telefone)))`;
const NOME_DE_CHAVE = String.raw`(?:api[ _-]?key|secret key|access key|(?:client )?secret|token|chave (?:d[ae] api|secreta|privada))`;
// "The password manager is Bitwarden" names no password.
const ENTRETANTO = String.raw`(?:(?!\b(?:manager|policy|pol[ií]tica|page|p[aá]gina|field|campo|reset|count)\b)[^.;:=\n]){0,60}?`;
const DITO = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:(?<palavra>${NOME_DE_PALAVRA_PASSE})|(?<codigo>${NOME_DE_CODIGO})|(?<chave>${NOME_DE_CHAVE}))(?![\p{L}\p{N}])` +
    String.raw`(?:${ENTRETANTO}(?:\s(?:é|e|era|is|was|fica|passou a ser)\s+|\s*[:=]\s*)|\s+)(?<valor>\S+)`,
  "giu",
);
const AO_CONTRARIO = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?<valor>(?=\S{0,199}\d)\S{4,200})\s+(?:é|is)\s+(?:(?:[aeo]|the|my|minha|meu|our)\s*)?(?:minha |meu )?(?<nome>${NOME_DE_PALAVRA_PASSE}|${NOME_DE_CODIGO})(?![\p{L}\p{N}])`,
  "giu",
);

/** A place in a queue is a "senha" too: A045, B12. */
const eSenhaDeVez = (nome: string, valor: string) =>
  /^senha$/iu.test(nome) && /^[A-Z]{1,2}\d{2,3}$/u.test(valor);

// "O código da porta 1234 da garagem mudou": the figures say which door, not what opens it.
const QUAL_PORTA =
  /^\s+d[aeo]s?\s+(?:\p{L}+\s+){1,3}(?:mudou|mudaram|foi|est[aá]|passou|continua|avariou)(?!\p{L})/iu;
/** "12 34 56": a code said in groups. */
const MAIS_GRUPOS = /^(?:[ -]\d{1,2}){2,}(?![\p{L}\p{N}])/u;

// A variable, a colour, a path or an address.
const NAO_E_UM_VALOR = /^["'`«“]?(?:--|[$#/~]|\.{1,2}\/|https?:|www\.)/u;

/** What a password is like, or where it is, and so not the password. */
const DIZ_DELA =
  /^(?:obrigatori[ao]|opcional|secret[ao]?|nov[ao]|velh[ao]|antig[ao]|forte|frac[ao]|long[ao]|curt[ao]|diferente|igual|errad[ao]|cert[ao]|segur[ao]|necessari[ao]|gerad[ao]|temporari[ao]|privad[ao]|partilhad[ao]|pessoal|required|optional|new|old|strong|weak|long|short|different|same|wrong|right|safe|needed|generated|temporary|private|shared|hidden|case-sensitive|string|text|texto|null|undefined|sim|nao|yes|no|ok|cofre|admin|root|test|teste|demo|exemplo|example|changeme|password|senha|segredo|facil|dificil|simples|complex[ao]?|comprid[ao]|pendente|valid[ao]?|invalid[ao]?|unic[ao]|easy|hard|simple|pending|unique|reset|set|lost|sent|known|comum|comuns|comigo|contigo|consigo|connosco|convosco|por|mandatory|daily|weekly|monthly|yearly|annual|random|automatic|biometric|alphanumeric|common|correct|incorrect|expired|available|empty|blank|complex|public|secure|unsafe|fine|good|great|okay|done|gone|here|there|mine|yours|this|that|what|where|still|also|just|very|quite|really|always|never|only|fake|real|true|false|huge|tiny|ugly|leaked|broken|unknown|personal|obsolete|important|visible|online|offline|elsewhere|permanent)$/u;

/** "was changed", "é encriptada": what happened to it. A word someone chose rarely reads like that. */
const PARTICIPIO = /^\p{Ll}+(?:ed|ad[oa]s?|id[oa]s?)$/u;

/**
 * Portuguese adjective endings, for a word all in small letters: "diária", "biométrica", "mensal".
 * "abacate" and "verao-na-praia" have none.
 */
const ADJETIVO = /^\p{Ll}+(?:(?:ic|[óo]ri|[áa]ri|iv)[ao]s?|al|ais|[aáií]ve(?:l|is))$/u;

/** "Password: perguntar". Only in Portuguese: "summer" may be a password in English. */
const INFINITIVO = /^\p{Ll}+[aei]r$/u;
const EM_PORTUGUES = /(?<![\p{L}\p{N}])(?:senha|palavra[ -]passe|d[aeo]s?|é|era)(?![\p{L}\p{N}])/iu;

/** A word for what it is like or what to do about it, said after `antes`. */
const diz = (valor: string, antes: string) =>
  PARTICIPIO.test(valor) ||
  ADJETIVO.test(valor) ||
  (INFINITIVO.test(valor) && EM_PORTUGUES.test(antes));

/** Where the passwords are kept, or what a meeting runs on: a program's name, not a password. */
const PROGRAMA =
  /^(?:bitwarden|1password|lastpass|keepass(?:xc)?|dashlane|keychain|zoom|teams|meet|skype|webex|whatsapp|slack|discord|google|microsoft|outlook|gmail|authenticator|authy)$/iu;

/** A score or a share, "973/975" or "100%": what a test `pass` reports. */
const PLACAR = /^\d+(?:[.,]\d+)?(?:%|(?:\/\d+(?:[.,]\d+)?)+)(?![\p{L}\p{N}])/u;

/** Each keeps the value in `valor`, which is then judged on its own. */
const COM_VALOR = [
  // "Password do router: abacaxi", "A palavra-passe do wifi é abacate": what for, then one word.
  /(?<![\p{L}\p{N}])(?<nome>palavra[ -]passe|password|passwd|passphrase|senha)\s+(?:d[aeo]s?|of|for)(?:\s+[\p{L}\p{N}._-]+){1,2}?(?:\s*[:=]\s*|\s+(?:é|era|is|was)\s+)(?<valor>[^\s,;]+?)\s*(?:$|[,;.](?:\s|$))/gimu,
  // "pass: Abc12345", "pw: Abc12345": the short names only with a figure in the value.
  /(?<![\p{L}\p{N}])(?<!(?:boarding|bus|gym|season)\s)(?:pass|pwd|pw)\s*[:=]\s*(?<valor>(?=[^\s,;]*\d)[^\s,;]{4,})/giu,
  /(?<![\p{L}\p{N}])(?<!(?:boarding|bus|gym|season)\s)pass\s+(?<valor>(?=[^\s,;]*\d)(?=[^\s,;]*\p{L})[^\s,;]{6,})/giu,
  // "Credenciais do FTP: fulano Xp2026inventada"
  /(?<![\p{L}\p{N}])(?:credenciais|credentials)[^.\n:=]{0,30}[:=]\s*\S+\s+(?<valor>(?=\S*\d)(?=\S*\p{L})\S{6,})\s*(?:$|[,;.])/gimu,
  // "Mudei a password para Abacaxi77": the new one, when it reads like one.
  /(?<![\p{L}\p{N}])(?:mudei|mud[aá]mos|mudou|troquei|trocou|alterei|alterou|changed|updated|reset|set)\s[^.;:=\n]{0,30}?(?<![\p{L}\p{N}])(?:palavra[ -]passe|password|passwd|passphrase|senha)(?![\p{L}\p{N}])(?:\s+(?:d[aeo]s?|of|for|on)(?:\s+[\p{L}\p{N}_-]+){1,3}?)?\s+(?:para|to)\s+(?<valor>(?=[^\s,;]*\d)(?=[^\s,;]*\p{L})[^\s,;]{6,})/giu,
  // "My password is sunflower": one's own, one word with no adjective ending and nothing after it.
  /(?<![\p{L}\p{N}])my\s+(?:[\p{L}-]+\s+)?(?:password|passphrase)\s+is\s+(?<valor>(?!\p{L}*(?:able|ible|ful|less|ous|ive|ish|ing)(?!\p{L}))\p{L}{4,})\s*(?:$|[.!](?:\s|$))/gimu,
];

const temValorEscrito = (texto: string) =>
  COM_VALOR.some((regra) =>
    [...texto.matchAll(regra)].some((visto) => {
      const { valor: escrito = "", nome = "" } = visto.groups ?? {};
      const valor = escrito.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
      return (
        valor !== "" &&
        !NAO_E_UM_VALOR.test(escrito) &&
        !PLACAR.test(escrito) &&
        !DIZ_DELA.test(normalizarTexto(valor)) &&
        !PROGRAMA.test(valor) &&
        !diz(valor, visto[0].slice(0, visto[0].lastIndexOf(escrito))) &&
        !eSenhaDeVez(nome, valor) &&
        !NAO_E_SEGREDO.some((padrao) => padrao.test(valor))
      );
    }),
  );

const temValorAposDoisPontos = (texto: string) =>
  [...texto.matchAll(APOS_DOIS_PONTOS)].some((visto) => {
    const valor = visto.groups?.valor ?? "";
    return (
      !DE_FORMULARIO.test(normalizarTexto(valor)) &&
      !PAGINA.test(valor) &&
      !diz(valor.replace(/[^\p{L}\p{N}]+$/gu, ""), visto[0].slice(0, visto[0].indexOf(valor)))
    );
  });

/** A password, PIN or key written out in a sentence, and not just talked about. */
function dizUmSegredo(texto: string): boolean {
  // An address with a password in it is judged on its own; its port is not a PIN.
  const composto = texto.normalize("NFC").replace(ENDERECO_COM_PALAVRA_PASSE, " ");
  const aoContrario = [...composto.matchAll(AO_CONTRARIO)];
  if (aoContrario.some(({ groups }) => !eSenhaDeVez(groups?.nome ?? "", groups?.valor ?? ""))) {
    return true;
  }
  // One letter further each time: "the password of the PIN app is 4821" has two names in it.
  DITO.lastIndex = 0;
  for (let visto = DITO.exec(composto); visto !== null; visto = DITO.exec(composto)) {
    DITO.lastIndex = visto.index + 1;
    const { palavra, codigo, valor = "" } = visto.groups ?? {};
    const entreAspas = /^["'`«“‘]/u.test(valor);
    const limpo = valor.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (NAO_E_UM_VALOR.test(valor)) continue;
    if (PROGRAMA.test(limpo) || NAO_E_SEGREDO.some((padrao) => padrao.test(limpo))) continue;
    if (eSenhaDeVez(palavra ?? "", limpo)) continue;
    if (palavra === undefined && codigo === undefined && NOME_COM_HIFEN.test(limpo)) continue;
    const numeros = /\d/u.test(limpo);
    const semVerbo = visto[0].trim().split(/\s+/u).length === 2 && !/[:=]/u.test(visto[0]);
    if (codigo !== undefined) {
      const resto = composto.slice(visto.index + visto[0].length);
      const semNada = /^\s+$/u.test(visto[0].slice(codigo.length, -valor.length));
      if (semNada && /^c[oó]digo/iu.test(codigo) && QUAL_PORTA.test(resto)) continue;
      if (!semNada && /^\d{1,2}$/u.test(limpo) && MAIS_GRUPOS.test(resto)) return true;
      if (/^\d{3,}$/u.test(limpo)) return true;
      if (numeros && limpo.length >= 4) return true;
    } else if (palavra !== undefined) {
      if (entreAspas) return true;
      if (numeros && limpo.length >= (semVerbo ? 9 : 4)) return true;
      const fecha = /^[\s.,;!)]*$/u.test(composto.slice(visto.index + visto[0].length));
      // A capital in the middle of the sentence: a word someone chose, for a password of something.
      const deQue = visto[0].slice(palavra.length, -valor.length);
      const deAlgo = /^\s*(?:[:=]|(?:d[aeo]s?|for|of|é|e|is|was)\s)/iu.test(deQue);
      if (!semVerbo && fecha && deAlgo && /^\p{Lu}\p{Ll}{3,}/u.test(limpo)) return true;
    } else if (numeros && limpo.length >= 8 && /\p{L}/u.test(limpo)) {
      // Design tokens too: orange500 is a word and its shade.
      if (!/^\p{Ll}+\d{1,4}$/u.test(limpo)) return true;
    }
  }
  return false;
}

/** 14 to 19 figures, together or in groups, and nothing that makes them part of something longer. */
const COMO_CARTAO =
  /(?<![\p{L}\p{N}_./+-]|\d[ :=-])\d(?:[ -]?\d){13,18}(?![\p{L}\p{N}_/=]|-\p{L}|[.,-]\d| (?!\d{1,2}\/\d{2})\d)/gu;
/** What the numbers of the card networks start with, for the lengths each one uses. */
const DE_UMA_REDE =
  /^(?:4\d{15}(?:\d{3})?|(?:5[1-5]|2[2-7])\d{14}|3[47]\d{13}|3[0689]\d{12}|6\d{15}(?:\d{3})?)$/u;
/** The last figure of a card is worked out from the others (ISO/IEC 7812, Luhn). */
const contaCerta = (numero: string) =>
  [...numero].reverse().reduce((soma, algarismo, n) => {
    const valor = Number(algarismo) * (n % 2 === 0 ? 1 : 2);
    return soma + (valor > 9 ? valor - 9 : valor);
  }, 0) %
    10 ===
  0;
const temCartao = (texto: string) =>
  [...texto.matchAll(COMO_CARTAO)].some(([visto]) => {
    const numero = visto.replace(/\D/gu, "");
    return DE_UMA_REDE.test(numero) && !/^(\d)\1+$/u.test(numero) && contaCerta(numero);
  });

/** A password, PIN or key written out in it, whatever else the text also looks like. */
export function temSegredo(texto: string): boolean {
  const visivel = texto.replace(INVISIVEIS, "");
  return (
    temValorAposDoisPontos(visivel.normalize("NFC")) ||
    SEGREDO_LITERAL.some((padrao) => padrao.test(visivel)) ||
    enderecoComSegredo(visivel) ||
    temCartao(visivel) ||
    temValorEscrito(visivel.normalize("NFC")) ||
    dizUmSegredo(visivel)
  );
}

/** A value already replaced, with the name before it, which would read as a secret again. */
const JA_TAPADO =
  /(?:(?:[\p{L}\p{N}_.-]{1,40}["'\\]{0,3}\s*[:=]|--?[\p{L}-]{1,30}[\s=]|\b(?:cvc|cvv|csc)\b)\s*)?["'\\]{0,3}\[(?:segredo|cartão)\]["'\\]{0,3}/giu;
/** Where a text parts without parting a secret from its name: lines, sentences, JSON members. */
const CORTES = /(\r?\n|\\[rn]|(?<=[.!?;])\s+|,(?="))/u;
/** Between two members of a JSON object: a name in one says nothing of the value in the next. */
const ENTRE_MEMBROS = /,(?=")/gu;

/**
 * The text with each sentence, line or JSON member where `temSegredo` sees one replaced by `marca`,
 * and all of it when the secret only shows across lines. For what is written down to be read later.
 */
export function taparSegredos(texto: string, marca: string): string {
  const ve = (pedaco: string) => temSegredo(pedaco.replace(JA_TAPADO, " "));
  const tapado = texto
    .split(CORTES)
    .map((pedaco, n) => (n % 2 === 0 && ve(pedaco) ? marca : pedaco))
    .join("");
  return ve(tapado.replace(ENTRE_MEMBROS, "\n")) ? marca : tapado;
}

/** Text that asks for a password or a key, and may get one from whoever follows it. */
export const pedeCredencial = (texto: string) =>
  PEDIDO_DE_CREDENCIAL.test(normalizarTexto(texto.replace(INVISIVEIS, "")));
