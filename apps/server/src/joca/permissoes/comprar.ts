/**
 * Whether an action in a browser, or on the screen, buys something. Reads what it can: the target
 * of every action, whatever the action is. On a cart, payment or booking page every button asks,
 * besides a short list that only moves around; elsewhere, only the ones whose name buys. Pure.
 */
import { BOTAO_DE_COMPRA, registo } from "../assistente/reg/regras/classificar.ts";

/** The page a chat's browser was last seen on. */
export interface Pagina {
  readonly url: string;
  readonly titulo: string;
}

const CAMINHO_DE_COMPRA =
  /(?:^|[/._?&=#-])(?:(?:my|view|mini|add-?to-?|shopping-?)?(?:cart|basket|bag)(?:page)?|(?:one-?(?:page|step)-?|guest-?|express-?|secure-?)?checkouts?(?:page)?|payments?|pay|purchase|buy|billing|subscribe|order-?(?:review|confirm(?:ation)?|summary)|place-?order|carrinho|cesto|cesta|sacola|encomendas?|encomendar|finalizar(?:-?compra)?|pagamentos?|pagar|comprar|compra|subscrever|assinar|reservar?|panier|commande|paiements?|caisse|acheter|warenkorb|(?:zur-?)?kasse|bezahlen|bezahlung|zahlung|bestellen|bestellung|kaufen|carrello|cassa|acquista|(?:conferma|riepilogo)-?(?:dell-?)?ordine)(?:$|[/._?&=#-])|[?&](?:controller|page|route|view|action)=order(?!-?(?:detail|history|follow|return|slip|s\b))|\/(?:upgrade|change-?plan|mudar-(?:de-)?plano)\/?(?:$|[?#])/i;
/** An order or a booking being made; followed by anything but a look at an old one. */
const ENCOMENDA = /^(?:order|pedido|book|booking|reservation)(?:\.\w+)?$/i;
const ENCOMENDAS = /^(?:orders|pedidos|bookings|reservations|reservas)$/i;
const ANTIGA =
  /^(?:history|historico|hist%C3%B3rico|list|lista|past|previous|anteriores|antigas?|antigos?|details?|detalhes?|view|ver|status|estado|track(?:ing)?|seguir|seguimento|invoices?|faturas?|receipts?|recibos?|returns?|devoluc(?:ao|oes))(?:\.\w+)?$/i;
const A_FAZER =
  /^(?:new|novo|nova|create|criar|confirm\w*|review|rever|summary|resumo|finali[sz]\w*|submit|place|pay\w*|complete|concluir)(?:\.\w+)?$/i;
const eEncomendaAFazer = (caminho: string): boolean => {
  const partes = caminho.split(/[/#?]/).filter((parte) => parte !== "");
  return partes.some((parte, indice) => {
    const depois = partes.slice(indice + 1);
    if (ENCOMENDAS.test(parte)) return depois.some((outra) => A_FAZER.test(outra));
    return (
      ENCOMENDA.test(parte) &&
      (depois.some((outra) => A_FAZER.test(outra)) || !partes.some((outra) => ANTIGA.test(outra)))
    );
  });
};
const SITE_DE_PAGAMENTO =
  /^(?:www\.)?(?:pay|payments?|checkout|billing|buy|cart|pagamentos?)\.|(?:^|\.)(?:checkout\.stripe\.com|buy\.stripe\.com|pay\.google\.com|checkout\.shopify\.com|shop\.app|paypal\.com|klarna\.com|sibs\.(?:pt|com)|ifthenpay\.com|easypay\.pt|eupago\.pt|mollie\.com|adyen\.com|payments\.amazon\.com|revolut\.me|checkout\.com)$/i;
export const TITULO_DE_COMPRA =
  /\b(?:cart|basket|checkout|payment|billing|carrinho|cesto|pagamento|finalizar (?:a )?compra|encomenda|(?:finalizar|tramitar|confirmar) (?:o )?pedido|place your order)\b/i;
/** A shop being built on this machine: nothing there charges anyone. */
const NESTA_MAQUINA = /^(?:localhost|.+\.localhost|127\.0\.0\.1|\[::1\])$/i;
/** Pages to read about payments, which have the words and sell nothing. */
const SITE_PARA_LER =
  /^(?:docs?|developers?|support|help|learn|wiki|api)\.|(?:^|\.)(?:stackoverflow\.com|wikipedia\.org|developer\.mozilla\.org|npmjs\.com|readthedocs\.io)$/i;
const CODIGO_PARA_LER =
  /^(?:www\.)?(?:github|gitlab|bitbucket)\.(?:com|org)\/[^/]+\/[^/]+\/(?:-\/)?(?:pulls?|issues?|merge_requests|pull-requests|blob|tree|commits?|actions|wiki|discussions|compare|releases)(?:\/|$)/i;
/** On the screen there is only the title of the window. */
const TITULO_PARA_LER = /\b(?:pull request|issue|github|gitlab|docs|documentation|documentação)\b/i;

/** `buyNow`, `buy-now` and `btn_buy` read as «buy now» and «btn buy». */
const palavrasDe = (texto: string) =>
  texto.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[_\-.#/]+/g, " ");

const lerEndereco = (url: string): URL | null => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

export const eDeCasa = (pagina: Pagina | undefined): boolean =>
  pagina !== undefined && NESTA_MAQUINA.test(lerEndereco(pagina.url)?.hostname ?? "");

export const ePaginaDeCompra = (pagina: Pagina | undefined): boolean => {
  if (pagina === undefined) return false;
  const url = lerEndereco(pagina.url);
  if (url === null) {
    return (
      CAMINHO_DE_COMPRA.test(pagina.url) ||
      (TITULO_DE_COMPRA.test(pagina.titulo) && !TITULO_PARA_LER.test(pagina.titulo))
    );
  }
  if (SITE_DE_PAGAMENTO.test(url.hostname)) return true;
  if (SITE_PARA_LER.test(url.hostname) || CODIGO_PARA_LER.test(`${url.hostname}${url.pathname}`)) {
    return false;
  }
  return (
    CAMINHO_DE_COMPRA.test(`${url.pathname}${url.search}${url.hash}`) ||
    eEncomendaAFazer(`${url.pathname}${url.hash}`) ||
    TITULO_DE_COMPRA.test(pagina.titulo)
  );
};

/** The words of an address: `/conta?action=deleteAccount` reads «conta action delete account». */
export const palavrasDoEndereco = (endereco: string): string => {
  const url = lerEndereco(endereco);
  if (url === null) return "";
  const cru = `${url.pathname} ${url.search} ${url.hash}`;
  let texto = cru;
  try {
    texto = decodeURIComponent(cru);
  } catch {
    // Read as it came.
  }
  return palavrasDe(texto)
    .replace(/[?&=+\s]+/g, " ")
    .trim();
};

/** Addresses that finish a purchase by being opened. */
const ENDERECO_QUE_COMPRA =
  /\b(?:buy now|pay now|one click|place order|comprar agora|pagar agora|(?:confirm|confirmar|finalizar|submit|complete|approve) (?:the )?(?:order|payment|purchase|booking|checkout|encomenda|pagamento|compra|reserva|pedido)|(?:order|payment|purchase|booking|checkout|encomenda|pagamento|compra|reserva|pedido) (?:confirm\w*|submit|complete|approve|finali[sz]\w*))\b/i;
/** Where a form that is being sent takes money. */
const FORMULARIO_QUE_COMPRA =
  /\b(?:checkout|payments?|pay|purchase|buy|comprar|pagar|pagamentos?|finalizar)\b/i;

/**
 * Whether going to `destino` buys, whatever the control that leads there says. `envia` is a form
 * being sent there, which a payment address alone is enough for.
 */
export const destinoQueCompra = (destino: string, envia: boolean): boolean => {
  const url = lerEndereco(destino);
  if (url === null || NESTA_MAQUINA.test(url.hostname)) return false;
  const palavras = palavrasDoEndereco(destino);
  if (ENDERECO_QUE_COMPRA.test(palavras)) return true;
  if (!envia) return false;
  return (
    SITE_DE_PAGAMENTO.test(url.hostname) ||
    FORMULARIO_QUE_COMPRA.test(palavrasDe(url.pathname)) ||
    eEncomendaAFazer(url.pathname)
  );
};

/** Links to what was bought before, and a newsletter, which is free. */
const SO_O_NOME =
  /\b(?:ver|consultar|histórico de|(?:as )?minhas?|view|my|your)\s+(?:(?:a|as|o|os|the|minhas?|my)\s+)?(?:compras?|encomendas?|purchases?)\b|\b(?:subscribe|subscrever|s['’]abonner|abbonati)(?:\s+(?:to|a|à|alla|our|the|nossa|la|notre|nostra))*\s+newsletter\b|\bnewsletter\s+abonnieren\b/gi;

const eBotaoDeCompra = (texto: string): boolean =>
  [texto, palavrasDe(texto)].some((um) => BOTAO_DE_COMPRA.test(um.replace(SO_O_NOME, " ")));

/** On a page that sells, these are the buttons that sell nothing. */
const SO_NAVEGA =
  /^(?:voltar(?: atrás| à loja| ao início| ao carrinho)?|continuar a comprar|início|página inicial|home|back(?: to (?:shop|store|cart|home))?|go back|previous|anterior|continue shopping|fechar|close|dismiss|cancelar|cancel|menu|abrir (?:o )?menu|fechar (?:o )?menu|open menu|close menu|toggle (?:menu|navigation)|navegação|navigation|pesquisar|procurar|search|\+|-|−|–|×|x|✕|mais|menos|aumentar(?: (?:a )?quantidade)?|diminuir(?: (?:a )?quantidade)?|quantidade|quantity|qty|increase(?: (?:item )?quantity)?|decrease(?: (?:item )?quantity)?|ver (?:o )?carrinho|view cart|carrinho|cart|cesto|basket|ajuda|help|idioma|language|retour(?: au panier| à la boutique)?|continuer (?:mes|les|vos) achats|fermer|annuler|voir (?:le|mon) panier|panier|zurück(?: zum (?:shop|warenkorb))?|weiter einkaufen|schließen|abbrechen|(?:zum )?warenkorb(?: ansehen)?|indietro|torna (?:al negozio|al carrello)|continua (?:lo shopping|gli acquisti)|chiudi|annulla|(?:vai al|vedi(?: il)?) carrello|carrello)$/i;
/** A field to fill in, not a button. */
const CAMPO =
  /^(?:css=)?(?:input(?!.*\btype\s*=\s*["']?(?:submit|button|image))|textarea|select)\b|^role=(?:textbox|combobox|searchbox|spinbutton)\b|^(?:page\.)?getBy(?:Label|Placeholder)\(|^getByRole\(\s*["'](?:textbox|combobox|searchbox|spinbutton)["']/i;
/** The name inside a locator: `text=Voltar`, `role=button[name="Voltar"]`, `getByText('Voltar')`. */
const nomeDo = (alvo: string): string =>
  (
    /^(?:role=\w+)?\[?name\s*=\s*["']([^"']+)["']\s*(?:[is])?\]?$/i.exec(alvo)?.[1] ??
    /^role=\w+\[name\s*=\s*["']([^"']+)["']\s*[is]?\]$/i.exec(alvo)?.[1] ??
    /^(?:page\.)?getBy(?:Text|Title)\(\s*["']([^"']+)["'][^)]*\)$/i.exec(alvo)?.[1] ??
    /^(?:page\.)?getByRole\([^)]*\bname:\s*["']([^"']+)["'][^)]*\)$/i.exec(alvo)?.[1] ??
    alvo.replace(/^text=/i, "").replace(/^["'](.*)["']$/, "$1")
  ).trim();

const MEXE =
  /click|submit|dispatch|fetch|\beval\b|setAttribute|\blocation\s*(?:=(?!=)|\.\s*(?:replace|assign)\b)|(?:\.\s*[\w$]+|\])\s*=(?![=>])|\bnew\s+(?!Set|Map|Date|URL|RegExp)|\]\s*\(|\)\s*\(/i;
/** Calls that only read a page or work on what was read. Any other may press or send. */
const SO_LE =
  /\b(?:querySelector(?:All)?|getElement(?:s?By\w+)|getAttribute(?:Names)?|getComputedStyle|getPropertyValue|getBoundingClientRect|closest|matches|contains|map|filter|find|findIndex|forEach|reduce|some|every|flat|flatMap|slice|at|join|trim|split|includes|indexOf|startsWith|endsWith|match|matchAll|test|replace|replaceAll|sort|concat|push|has|get|from|keys|values|entries|fromEntries|stringify|parse|toString|toFixed|toLowerCase|toUpperCase|Number|String|Boolean|Array|Set|Map|Date|URL|RegExp|parseInt|parseFloat|log|if|for|while|switch|return|catch|function|async|await|of|in|typeof)\s*\(/g;
const eCodigoQueMexe = (codigo: string): boolean =>
  MEXE.test(codigo) || /[\w$]\s*(?:\?\.)?\s*[(`]/.test(codigo.replace(SO_LE, " "));

const ALVOS = [
  "locator",
  "selector",
  "source",
  "target",
  "element",
  "ref",
  "name",
  "label",
  "query",
  "button_text",
  "element_token",
];
const CARREGA = /enter|return|space|^ $/i;
/** Look at the page, or go somewhere: nothing is pressed. */
const SO_VE =
  /snapshot|screenshot|status|navigate|open|resize|wait|scroll|hover|read|list|get_|find|console|network|tabs|close|recording|appearance|zoom|cursor|^key_up$/i;

const REF = /^\s*(?:aria-ref=)?(\w+(?::\d+)?)\s*$/;

/**
 * What the card should say, or null when nothing is bought. `args.action` names the action in the
 * tools that have one for all of them.
 */
export const compra = (
  ferramenta: string,
  argumentos: unknown,
  pagina: Pagina | undefined,
  nomesPorRef: ReadonlyMap<string, string> | undefined,
): string | null => {
  const args = registo(argumentos) ?? {};
  const dentro = registo(args.args);
  const acao = typeof args.action === "string" ? args.action : ferramenta;
  // One step of a batch that names a tool and its input.
  if (
    typeof args.name === "string" &&
    registo(args.input) !== null &&
    registo(args.input) !== undefined
  ) {
    return compra(args.name, args.input, pagina, nomesPorRef);
  }
  if (Array.isArray(args.steps) || Array.isArray(args.actions)) {
    let onde = pagina;
    for (const passo of (args.steps ?? args.actions) as ReadonlyArray<unknown>) {
      const lida = compra(ferramenta, passo, onde, nomesPorRef);
      if (lida !== null) return lida;
      const deste = registo(passo);
      const para = deste?.url ?? registo(deste?.input)?.url ?? registo(deste?.args)?.url;
      // What comes next is on the page this step opens.
      if (typeof para === "string") onde = { url: para, titulo: "" };
    }
    return null;
  }
  if (eDeCasa(pagina)) return null;
  const campos = { ...args, ...dentro };
  const texto = (campo: string) => {
    const valor = campos[campo];
    return typeof valor === "string"
      ? valor
      : campo === "keys" && Array.isArray(valor)
        ? valor.join("+")
        : undefined;
  };
  const codigo =
    texto("expression") ??
    texto("code") ??
    texto("function") ??
    texto("javascript") ??
    texto("script") ??
    (/javascript|evaluate/i.test(ferramenta) ? texto("text") : undefined);
  const naCompra = ePaginaDeCompra(pagina);
  const onde = pagina === undefined ? "" : ` em ${pagina.url.replace(/[?#].*$/, "").slice(0, 100)}`;
  if (codigo !== undefined) {
    if (!eCodigoQueMexe(codigo)) return null;
    if (eBotaoDeCompra(codigo)) return `correr código que compra${onde}`;
    return naCompra ? `correr código numa página de compra${onde}` : null;
  }
  if (SO_VE.test(acao)) return null;
  const alvos = ALVOS.flatMap((campo) => {
    const valor = texto(campo);
    if (valor === undefined) return [];
    const ref = REF.exec(valor)?.[1];
    const nome = ref === undefined ? undefined : nomesPorRef?.get(ref);
    return [nome ?? valor];
  });
  // On a click `text` is what is clicked; when typing it is what is written.
  const escreve = /type|fill|input|write|set_value|select/i.test(acao);
  const escrito = texto("text") ?? texto("value");
  if (!escreve && escrito !== undefined) alvos.push(escrito);
  const compraEm = alvos.find(eBotaoDeCompra);
  if (compraEm !== undefined && !(escreve && !/[\r\n]/.test(escrito ?? ""))) {
    return `carregar em «${compraEm.slice(0, 80)}»${onde}`;
  }
  if (!naCompra) return null;
  const tecla = texto("key") ?? texto("keys") ?? (/key|press/i.test(acao) ? escrito : undefined);
  if (tecla !== undefined) {
    return CARREGA.test(tecla)
      ? `carregar em ${tecla.trim() || "espaço"} numa página de compra${onde}`
      : null;
  }
  if (escreve)
    return /[\r\n]/.test(escrito ?? "") || campos.submit === true
      ? `enviar um formulário numa página de compra${onde}`
      : null;
  if (/^(?:focus|blur|highlight|check|uncheck)$/i.test(acao)) return null;
  const [estranho] = alvos.filter((alvo) => !SO_NAVEGA.test(nomeDo(alvo)) && !CAMPO.test(alvo));
  if (alvos.length > 0 && estranho === undefined) return null;
  // Coordinates, or a reference nobody gave a name to.
  return estranho === undefined || REF.test(estranho)
    ? `carregar num sítio que não consegui ler${onde}`
    : `carregar em «${estranho.slice(0, 80)}» numa página de compra${onde}`;
};
