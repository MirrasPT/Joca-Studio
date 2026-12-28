/**
 * What moves money besides buying: refunds, transfers, campaigns that start to spend and their
 * budgets. Asked about every time, whatever access the assistant has. Pure.
 */
import { normalizarNome } from "../assistente/reg/regras/classificar.ts";
import type { Corrida } from "../comandos/ler.ts";

const DE_ANUNCIOS = /(?:^|_)(?:ads?|adsets?|adwords|google_ads|meta_ads)(?:_|$)/;
const ORCAMENTO =
  /(?:^|_)(?:budgets?|bids?|bidding|spend(?:ing)?_(?:cap|limit)|refund(?:s|ed)?)(?:_|$)/;
const LIGA_OU_MUDA =
  /(?:^|_)(?:activate|reactivate|enable|resume|unpause|launch|start|boost|update|edit|change|set|write|mutate|publish|duplicate|copy)(?:_|$)/;
const CRIA = /(?:^|_)(?:create|add|new)(?:_|$)/;
const LIGA_CAMPANHA =
  /(?:^|_)(?:activate|reactivate|enable|resume|unpause|launch|start)_(?:\w+_)?(?:campaigns?|adsets?|ads?)(?:_|$)/;
const GASTA = /"(?:status|configured_status)":"(?:active|enabled)"|budget|"bid/i;

/** For a tool of an MCP server that is not one that only reads. */
export const mexeEmDinheiro = (servidor: string, nome: string, argumentos: unknown): boolean => {
  const lido = normalizarNome(nome);
  if (ORCAMENTO.test(lido) || LIGA_CAMPANHA.test(lido)) return true;
  if (!DE_ANUNCIOS.test(lido) && !DE_ANUNCIOS.test(normalizarNome(servidor))) return false;
  return (
    LIGA_OU_MUDA.test(lido) || (CRIA.test(lido) && GASTA.test(JSON.stringify(argumentos ?? null)))
  );
};

const SERVICOS =
  "stripe(?!s\\b|d\\b)|paypal|mollie|adyen|klarna|eupago|ifthenpay|easypay|revolut(?!ion)|braintree|gocardless|squareup|vivapayments|razorpay|redsys|mb_?way|sibspayments|transferwise|lemon_?squeezy|mercadopago|worldpay|lusopay|paybyrd|chargebee|recurly|hipay|pagseguro|multisafepay|airwallex|qonto";
/**
 * Services with the name of a common word, known only by the address they are asked at. Their pages
 * to read, and where they only play, take no money. Of a shop, only what gives money back or takes it.
 */
const ENDERECOS_DE_PAGAR =
  "(?<![\\w.-])(?!(?:cdn|docs|developers?|help|support|status|www)\\.|[\\w.-]*\\bsandbox\\b)(?:[\\w-]+\\.)+(?:(?:sibs\\.pt|wise\\.com|viva\\.com|paddle\\.com|checkout\\.com|sumup\\.com|commerce\\.coinbase\\.com|authorize\\.net|payu\\.com|pagar\\.me)(?![\\w.-])|myshopify\\.com\\/admin\\/[^\\s\"'`]{0,200}\\b(?:refunds|transactions)\\b)|(?:\\bwp-json\\/wc|\\bwc\\/v\\d)\\/[^\\s\"'`]{0,200}\\/refunds\\b";
/**
 * Of any service, in the list or not: the address a program is given, when it is one on the internet
 * that is asked for a payment. With `https://`, also a name this cannot read whole (`$API_HOST`).
 */
const PEDE_PAGAMENTO = new RegExp(
  [
    `^["']?(?:--url=|-uri:["']?)?`,
    `(?:https?:\\/\\/(?:[^\\s"'\`?#/@]*@)?(?=[^\\s"'\`?#/.$%{]*[.$%{])|(?=[\\w-]+(?:\\.[\\w-]+)+(?::\\d+)?\\/))`,
    // On this network, or where code, tables and visits are kept and `payments` is only a name.
    `(?!localhost\\b|127\\.|10\\.|192\\.168\\.|172\\.(?:1[6-9]|2\\d|3[01])\\.|0\\.0\\.0\\.0|host\\.docker\\.internal`,
    `|(?:api\\.)?github\\.com\\/|[\\w.-]*(?:\\bsandbox\\b|\\.(?:test|local|localhost|internal|ddev\\.site|posthog\\.com)(?=[:/])|\\.supabase\\.co\\/rest\\/))`,
    `[^\\s"'\`?#/]+\\/(?:[^\\s"'\`?#]{0,2000}\\/)?`,
    `(?:refunds?|payouts?|charges?|payments?|captures?|payment_intents|create-payment(?:-intent)?|reembolsos?)(?=["'\`?#/]|\\.json|$)`,
  ].join(""),
  "iu",
);
/** Options of curl whose value is sent or written, not asked. */
const CURL_SO_LEVA =
  /^(?:-[deFHo]|--(?:data(?:-\w+)*|form(?:-string)?|header|referer|output|json))$/u;
/**
 * The libraries of WooCommerce, whatever the order comes from: `post("orders/1/refunds")`. A project
 * that has such a route writes it from the root, with `:id` or `{order}`, with no order, or in a router.
 */
const CHAMA = "post\\w{0,10}\\s{0,200}\\(\\s{0,200}(?:sprintf\\s{0,200}\\(\\s{0,200})?";
const POST = `(?<!Route::|router(?:\\.|->)|@)\\b${CHAMA}`;
const ENCOMENDA = "orders?\\/(?!refunds\\b)";
const REEMBOLSO_WOO = [
  // Asked to the library by its name, it is never a route: whatever is in braces is the order. After
  // an `@` it is a variable of Ruby, or a decorator of Python when the order is `{id}` or `<id>`.
  `(?!(?<=@)\\w{1,40}\\.${CHAMA}["']\\/?orders?\\/(?:\\{[a-z_]|<))\\bw(?:oo|c)\\w{0,30}(?:\\.|->)${CHAMA}[rf]{0,2}["'\`]\\/?${ENCOMENDA}(?:(?!(?<=\\/):)[^\\n,]){0,120}?\\brefunds\\b`,
  `|${POST}(?:["'\`]${ENCOMENDA}(?:(?!(?<=\\/)(?::|\\{[a-z_]))[^\\n,]){0,120}?\\brefunds\\b`,
  // The braces are the order also here: f"orders/{id}/refunds", "orders/{id}/refunds".format(…).
  `|[rf]{1,2}["']${ENCOMENDA}[^\\n,]{0,120}?\\brefunds\\b`,
  `|["'\`]${ENCOMENDA}[^\\n,"'\`]{0,120}\\brefunds["'\`]\\s{0,200}\\.(?:format|replace))`,
].join("");
/** A payment service, also inside another name: `STRIPE_SECRET_KEY`, `criarStripe`. */
const SERVICO_DE_PAGAR = new RegExp(`(?<![a-z])(?:${SERVICOS})`, "iu");
/** What a script or a file that pays is called. */
const NOME_DE_PAGAR =
  /(?<![a-z])(?:pag(?:ar|a|amentos?)|cobr(?:a|ar|an[cç]as?)|reembols\w*|pay(?:ments?|outs?|ing)?|refunds?|charges?|billing|invoices?|faturas?)(?![a-z])/iu;
/** Of something that could not be read, whether what is known of it speaks of paying. */
export const temSinalDePagar = (nome: string): boolean => {
  const palavras = nome.replace(/([a-z\d])([A-Z])/gu, "$1 $2");
  return SERVICO_DE_PAGAR.test(palavras) || NOME_DE_PAGAR.test(palavras);
};
/** The same for a text too long to be read as the others: only the service itself counts. */
export const falaDeServico = (texto: string): boolean => SERVICO_DE_PAGAR.test(texto);

/** What the Stripe CLI does besides looking; its `trigger` is only for test data. */
const STRIPE_SO_LE =
  /^(?:$|(?:help|version|status|listen|trigger|logs|open|completion|resources|get)(?:\s|$)|(?:(?:apps|billing|billing_portal|checkout|climate|entitlements|financial_connections|forwarding|identity|issuing|radar|reporting|sigma|tax|terminal|test_helpers|treasury|v2 \w+) )?\w+ (?:list|retrieve|search)\w*(?:\s|$))/u;
/** Its options that may come before what it is asked for, with a value of their own. */
const STRIPE_COM_VALOR = /^(?:-p|--(?:project-name|api-key|color|config|device-name|log-level))$/u;
const DE_TESTE = /\b[sr]k_test_/u;
const A_SERIO = /\s--live\b|\b[sr]k_live_/u;
const SO_LE = /^(?:GET|HEAD|OPTIONS)$/iu;
/** Its pages to read, and where it only plays, take no money. */
const API_DE_PAGAMENTOS =
  /(?<![\w.-])(?!(?:docs|support|status|www)\.|[\w.-]*\bsandbox\.)(?:[\w-]+\.)+(?:stripe|paypal)\.com(?![\w-])/iu;
const OUTROS =
  "mollie|adyen|klarna|eupago|ifthenpay|easypay|revolut|braintree|gocardless|squareup|vivapayments|razorpay|redsys|sibspayments|transferwise|lemonsqueezy|mercadopago|worldpay|lusopay|paybyrd|chargebee|recurly|hipay|pagseguro|multisafepay|airwallex|qonto";
const API_DE_OUTROS = new RegExp(
  `${ENDERECOS_DE_PAGAR}|https?:\\/\\/[^\\s"'/]*(?:${OUTROS})[^\\s"'/]*\\.[a-z]+(?:[/:?]|["'\\s]|$)|(?<![\\w./@-])(?:[\\w-]+\\.)*[\\w-]*(?:${OUTROS})[\\w-]*(?:\\.[\\w-]+)+(?::\\d+)?\\/`,
  "iu",
);
const API_DE_ANUNCIOS = /https?:\/\/(?:graph\.facebook\.com|googleads\.googleapis\.com)\//iu;
const LIGA_NO_TEXTO =
  /\bstatus\b["'\s]*[=:]["'\s]*(?:ACTIVE|ENABLED)\b|budget|\b(?:campaigns|adgroups|campaignBudgets):mutate/iu;

const stripeMexe = (args: ReadonlyArray<string>): boolean => {
  const palavras = args.filter(
    (um, i) => !um.startsWith("-") && !STRIPE_COM_VALOR.test(args[i - 1] ?? ""),
  );
  const pedido = palavras.join(" ");
  const chaves = args.flatMap((um, i) =>
    um === "--api-key" ? [args[i + 1] ?? ""] : um.startsWith("--api-key=") ? [um.slice(10)] : [],
  );
  const serio = args.some((um) => A_SERIO.test(` ${um}`));
  if (chaves.length > 0 && chaves.every((um) => /^[sr]k_test_/u.test(um)) && !serio) return false;
  return !STRIPE_SO_LE.test(pedido) || (serio && palavras[0] === "trigger");
};

/** Letters of curl that take a value, in the same word or in the next. */
const CURL_COM_VALOR = /[AbcCdDeEFHKmoPQrtTuUwxXyYz]/u;
const CURL_SEM_VALOR = /^--(?:silent|show-error|fail|location|compressed|include|verbose)$/u;
/** curl takes the start of a long name for the whole of it. */
const eOpcao = (nome: string, ...quais: ReadonlyArray<string>): boolean =>
  nome.length > 1 && quais.some((uma) => uma.startsWith(nome) || nome.startsWith(uma));

const curlEscreve = (args: ReadonlyArray<string>): boolean => {
  const metodos: Array<string> = [];
  let dados = false;
  let noEndereco = false;
  for (let i = 0; i < args.length; i += 1) {
    const um = args[i]!;
    // The value of the option before, for all that is known here: what makes it a look does not count.
    const antes = args[i - 1] ?? "";
    const duvida = antes.startsWith("--") && !CURL_SEM_VALOR.test(antes);
    const metodo = (qual: string) => {
      if (!duvida || !SO_LE.test(qual)) metodos.push(qual);
    };
    if (um.startsWith("--")) {
      const [nome = "", valor] = um.slice(2).split("=", 2);
      if (eOpcao(nome, "config", "next", "expand-")) return true;
      if (eOpcao(nome, "request") && !nome.startsWith("request-")) {
        metodo(valor ?? args[(i += 1)] ?? "");
      } else if (eOpcao(nome, "data", "json", "form", "upload-file")) dados = true;
      else if (nome === "get") noEndereco ||= !duvida;
      continue;
    }
    if (!/^-./u.test(um)) continue;
    for (let j = 1; j < um.length; j += 1) {
      const letra = um[j]!;
      if (letra === "G") noEndereco ||= !duvida;
      if (letra === ":") return true;
      if (!CURL_COM_VALOR.test(letra)) continue;
      const valor = um.slice(j + 1) || (args[(i += 1)] ?? "");
      if (letra === "K") return true;
      if (letra === "X") metodo(valor);
      if (/[dFT]/u.test(letra)) dados = true;
      break;
    }
  }
  return metodos.length > 0 ? !metodos.every((um) => SO_LE.test(um)) : dados && !noEndereco;
};

const wgetEscreve = (args: ReadonlyArray<string>): boolean =>
  args.some(
    (um, i) =>
      /^--(?:po|bo|conf|ex)|^-[a-z]*e/u.test(um) ||
      (/^--me/u.test(um) && !SO_LE.test(um.split("=", 2)[1] ?? args[i + 1] ?? "")),
  );

const httpieEscreve = (args: ReadonlyArray<string>, comEntrada: boolean): boolean => {
  const palavras = args.filter((um) => !um.startsWith("-"));
  const metodos = palavras.filter((um) => /^[a-z]+$/iu.test(um));
  if (metodos.length > 0) return !metodos.every((um) => SO_LE.test(um));
  return (
    comEntrada ||
    args.some((um) => um.startsWith("--raw")) ||
    palavras.some((um) => !/^[\w.-]+(?::\d+)?\//u.test(um) && /^[^:=@]+(?::?=(?!=)|@)/u.test(um))
  );
};

/** PowerShell takes the start of a name for the whole of it. */
const psEscreve = (args: ReadonlyArray<string>, menor: number): boolean => {
  let metodo: string | undefined;
  let dados = false;
  for (const [i, um] of args.entries()) {
    if (/^@\w/u.test(um)) return true;
    const [, nome, valor] = /^-(\w+)(?::(.*))?$/u.exec(um) ?? [];
    if (nome === undefined || nome.length < menor) continue;
    const eDe = (qual: string) => qual.startsWith(nome.toLowerCase());
    if (eDe("custommethod")) return true;
    if (eDe("method")) metodo = valor || (args[i + 1] ?? "");
    else if (eDe("body") || eDe("infile") || eDe("form")) dados = true;
  }
  return metodo === undefined ? dados : !SO_LE.test(metodo.replace(/^["']|["']$/gu, ""));
};

/** Whether a program that talks to an address may do more there than look. */
const escreveLa = ({ programa, args, entradas, shell }: Corrida): boolean => {
  const textos = args.map(({ texto }) => texto);
  if (/^(?:https?|xh)$/u.test(programa)) return httpieEscreve(textos, entradas.length > 0);
  if (!/^(?:curl|wget)$/u.test(programa)) return psEscreve(textos, 1);
  return (
    (programa === "curl" ? curlEscreve(textos) : wgetEscreve(textos)) ||
    // There they may be other names of `Invoke-WebRequest`.
    (shell === "powershell" && psEscreve(textos, 2))
  );
};

/** The same from the terminal. Of a payment service, all that is not plainly a look at it. */
export const mexeEmDinheiroNoTerminal = (corrida: Corrida): boolean => {
  const { programa, args, linha } = corrida;
  // After an option it may be the value of that one.
  if (
    args.some(
      ({ texto }, i) =>
        (texto === "--help" || (texto === "-h" && programa === "stripe")) &&
        !/^-/u.test(args[i - 1]?.texto ?? ""),
    )
  ) {
    return false;
  }
  if (programa === "stripe") return stripeMexe(args.map(({ texto }) => texto));
  const texto = args
    .map(({ texto: um }) => um)
    .filter((um) => !/^[-@]/u.test(um))
    .join(" ");
  if (programa === "wp") {
    return /^wc (?:shop_)?order_refund create\b|^eval [^]*\bwc_(?:create_refund|refund_payment)\b/u.test(
      texto,
    );
  }
  if (!/^(?:curl|wget|https?|xh|invoke-restmethod|invoke-webrequest|irm|iwr)$/u.test(programa)) {
    return false;
  }
  if (!escreveLa(corrida)) return false;
  const deTeste = DE_TESTE.test(linha) && !A_SERIO.test(linha);
  return (
    ((API_DE_PAGAMENTOS.test(linha) ||
      API_DE_OUTROS.test(linha) ||
      args.some(
        (um, i) =>
          PEDE_PAGAMENTO.test(um.texto) &&
          !(programa === "curl" && CURL_SO_LEVA.test(args[i - 1]?.texto ?? "")),
      )) &&
      !deTeste) ||
    // Sent to an address that is not said, with the key of a payment service.
    (/(?:^|[\s"'/])\$/u.test(texto) && SERVICO_DE_PAGAR.test(linha) && !deTeste) ||
    (API_DE_ANUNCIOS.test(linha) && LIGA_NO_TEXTO.test(linha))
  );
};

/** The same, inside code this does not read. */
export const DINHEIRO_ESCONDIDO = /\brefunds?(?:\.|::|->)create\b|(?:->|\.)refund\s*\(/iu;
export const PAGA_ESCONDIDO = new RegExp(
  `\\b(?:${SERVICOS})\\b|\\b(?:checkout|payment_?intents?|charges?|payouts?)\\.create\\b|\\brefundCreate\\b|${REEMBOLSO_WOO}|${ENDERECOS_DE_PAGAR}`,
  "iu",
);

/** It hides what it is going to run, so nobody can say that it does not pay. */
export const DESCODIFICA =
  /\batob\s*\(|\bbase64\s+(?:-d|-D|--decode)\b|\bFromBase64String\b|\bb64decode\b|["']base64["']|\bfromCharCode\b/u;
export const CORRE_O_QUE_FAZ =
  /(?<![.\w$])(?:eval|exec|execfile)\s*\(|(?:^|[\s;&|({])eval\s|\bnew\s+Function\s*\(|\bInvoke-Expression\b|(?:^|[\s;|({])iex\b|\|\s*(?:ba|z|da)?sh\b|\bexecSync\s*\(/imu;

const MAX_CONSTANTES = 300;
const MAX_VOLTAS = 4;
const CONSTANTE =
  /(?<![\w.])\$?([A-Za-z_]\w*)\s*(?::\s*\w+\s*)?(?:=(?![=>])|:)\s*(["'`])([^"'`\n]{0,300})\2/gu;

/**
 * The same code with its own fixed texts put together: `BASE + "/charges"`, `${BASE}/charges`,
 * `["a", "b"].join("")`.
 */
const comConstantes = (escrito: string): string => {
  let texto = escrito;
  for (let volta = 0; volta < MAX_VOLTAS; volta += 1) {
    const valores = new Map<string, string>();
    for (const [, nome, , valor] of texto.matchAll(CONSTANTE)) {
      if (valores.size >= MAX_CONSTANTES) break;
      if (!valores.has(nome!)) valores.set(nome!, valor!);
    }
    const seguinte = texto
      .replace(
        /[$#]?\{\s*(?:\w+\.)?\$?(\w+)\s*\}/gu,
        (tudo, nome: string) => valores.get(nome) ?? tudo,
      )
      .replace(
        // First that a name starts here: looking back from each of many spaces holds the server.
        /(?=[\w$])(?<=[+.]\s*)(?:\w+\.)?\$?([A-Za-z_]\w*)(?![\w(.])|(?<![\w.$"'`])(?:\w+\.)?\$?([A-Za-z_]\w*)(?=\s*[+.]\s*["'`\w$])/gu,
        (tudo, um?: string, dois?: string) => {
          const valor = valores.get((um ?? dois)!);
          return valor === undefined ? tudo : `"${valor}"`;
        },
      )
      .replace(
        /\[([^[\]]{0,500})\]\s*\.\s*join\(\s*(["'`])([^"'`]{0,5})\2\s*\)/gu,
        (_, partes: string, _aspas: string, meio: string) =>
          `"${[...partes.matchAll(/(["'`])(.*?)\1/gu)].map(([, , um]) => um).join(meio)}"`,
      )
      .replace(/(["'`])\s*[+.]\s*(["'`])/gu, "");
    if (seguinte === texto || seguinte.length > escrito.length * 3 + 1000) break;
    texto = seguinte;
  }
  return texto;
};

const falaTalComoEsta = (escrito: string): boolean =>
  DINHEIRO_ESCONDIDO.test(escrito) ||
  PAGA_ESCONDIDO.test(escrito) ||
  (DESCODIFICA.test(escrito) && CORRE_O_QUE_FAZ.test(escrito));
export const falaDePagar = (escrito: string): boolean =>
  falaTalComoEsta(escrito) ||
  (/["'`]\s*[+.]|[+.]\s*["'`]|\{|\.\s*join\(/u.test(escrito) &&
    falaTalComoEsta(comConstantes(escrito)));
