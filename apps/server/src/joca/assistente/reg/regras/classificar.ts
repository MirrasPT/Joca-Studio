// JOCA: REG — que tipo de ação (enviar, apagar, publicar, pagar, comprar) uma chamada de
// ferramenta é, por nome e por padrões. Puro. Falha para o lado de «não sei» (null), que deixa
// passar: o travão só trava o que reconhece (contrato REG §1.2 e §4 ponto 4).
import type { JocaActionKind } from "@t3tools/contracts";

import { limparArgumentos, limparSegredos } from "../segredos.ts";
import type { PedidoAoTravao } from "../tipos.ts";

export interface Classificacao {
  readonly tipo: JocaActionKind | "proteger";
  readonly descricao: string;
  /** The owner always says yes to this one, even when its kind is set to "allow". */
  readonly pedirSempre?: true;
}

/** Joca Studio's own tools that change something outside the machine or delete something. */
export const TIPOS_DAS_FERRAMENTAS_T3: ReadonlyMap<string, JocaActionKind> = new Map([
  ["pull_request_create", "publish"],
  ["pull_request_merge", "publish"],
  ["pull_request_respond", "publish"],
  ["pull_request_review", "publish"],
  ["pull_request_update", "publish"],
  ["create_issue", "publish"],
  ["comment_on_issue", "publish"],
  ["set_issue_state", "publish"],
  ["t3_project_delete", "delete"],
  ["delete_scheduled_task", "delete"],
  ["joca_pay", "pay"],
]);

/** Tools that already ask the owner themselves (the card payment, COFRE-SRV): only "block" counts. */
export const FERRAMENTAS_COM_APROVACAO_PROPRIA: ReadonlySet<string> = new Set<string>(["joca_pay"]);

export const BOTAO_DE_COMPRA =
  /\b(comprar|compra|encomendar|(?:finalizar|confirmar|concluir|fazer|efetuar|efectuar|realizar|tramitar|completar|submeter|enviar)( a| o)? (compra|encomenda|pedido|pagamento|reserva)|reservar agora|(?:pedir|solicitar)(?: para)?(?: a)? reservar?|request (?:to book|booking)|pagar( agora)?|subscrever|(?:place|submit|confirm|complete|finish|finali[sz]e)( your| my| the)? (order|purchase|payment|booking|reservation)|(?:order|book|reserve) now|(?:assinar|ativar)( o| um)? plano|start (?:your |my )?subscription|upgrade (?:to|now)|donate|doar|buy( now)?|purchase|checkout|pay( now)?|subscribe|payer|commander|acheter|(?:passer|valider|confirmer|finaliser)( la| ma)? commande|(?:confirmer|valider)( le)? paiement|confirmer la réservation|procéder au paiement|réserver maintenant|s['’]abonner|jetzt (?:bestellen|buchen)|kaufen|bezahlen|(?:zahlungs|kosten)pflichtig (?:bestellen|buchen|abonnieren)|bestellung (?:abschließen|aufgeben|absenden)|zahlung bestätigen|zur kasse|abonnieren|(?:paga|ordina|prenota) (?:ora|adesso|subito)|acquista|(?:conferma|completa|invia|effettua) (?:l['’]|il |la )?(?:ordine|pagamento|acquisto|prenotazione)|vai alla cassa|procedi al pagamento|abbonati)\b|(?:^|[="'])paga(?:["'\]]|$)/i;

export const FERRAMENTAS_DE_LEITURA_DO_CLAUDE = new Set([
  "Read",
  "Grep",
  "Glob",
  "LS",
  "NotebookRead",
  "WebSearch",
  "WebFetch",
  "TodoWrite",
]);
export const FERRAMENTAS_DE_TERMINAL = new Set(["Bash", "PowerShell", "Monitor"]);
export const PREFIXO_T3_NO_CLAUDE = "mcp__t3-code__";

// Delete first: `git push origin --delete x` is a deletion, not a publication.
const PADROES_DE_TERMINAL: ReadonlyArray<readonly [JocaActionKind, ReadonlyArray<RegExp>]> = [
  [
    "delete",
    [
      /\brm\s/,
      /\brmdir\b/,
      /\bdel\s/,
      /Remove-Item/i,
      /\bgit\s+(clean|reset\s+--hard|branch\s+-D)\b/,
      /\bgit\s+push\b.*--delete/,
      /\bgh\s+repo\s+delete\b/,
      /\bDROP\s+(TABLE|DATABASE)\b/i,
    ],
  ],
  [
    "publish",
    [
      /\bgit\s+push\b/,
      /\bgh\s+(pr\s+(create|merge)|release\s+create|repo\s+create)\b/,
      /\b(npm|pnpm|yarn)\s+publish\b/,
      /\bvercel(\s+deploy|\s+--prod)\b/,
      /\bwrangler\s+(deploy|publish)\b/,
      /\bfirebase\s+deploy\b/,
      /\bfly\s+deploy\b/,
      /\bdocker\s+push\b/,
    ],
  ],
  ["send", [/\bsendmail\b/, /Send-MailMessage/i, /\bmail\s+-s\b/]],
];

// Google Workspace CLI (`gws`, `gws-<conta>`). The owner's rule, 12 Dec 2026: sending, trash
// and delete ask for a «sim»; labels, archive and mark-as-read go ahead.
const GWS = String.raw`\bgws(?:-[a-z0-9-]+)?\s+`;
export const PADROES_DO_GWS: ReadonlyArray<readonly [JocaActionKind, RegExp]> = [
  [
    "send",
    new RegExp(
      GWS +
        String.raw`gmail\s+(?:\+(?:send|reply|reply-all|forward)\b|users\s+(?:messages|drafts)\s+send\b)`,
      "u",
    ),
  ],
  [
    "delete",
    new RegExp(GWS + String.raw`(?:[\w+-]+\s+){1,4}(?:delete|batchDelete|trash|emptyTrash)\b`, "u"),
  ],
  [
    "delete",
    new RegExp(
      GWS +
        String.raw`gmail\s+users\s+(?:messages|threads)\s+(?:batchModify|modify)\b.*addLabelIds[^\]]*TRASH`,
      "su",
    ),
  ],
];

export const PREFIXO_DE_LEITURA = /^(get_|list_|read_|search_|fetch_|show_|preview)/;
const PADROES_DE_NOME: ReadonlyArray<readonly [JocaActionKind, RegExp]> = [
  ["pay", /(^|_)(pay|payments?|charges?|transfers?|payouts?|refunds?)(_|$)/],
  [
    "buy",
    /(^|_)(buy|purchases?|checkouts?|orders?|subscribe|subscriptions?|book_(?:flight|hotel|room|ticket|trip|ride|table))(_|$)/,
  ],
  ["delete", /(^|_)(delete|trash|remove|destroy|purge|erase|unpublish)(_|$)/],
  ["publish", /(^|_)(publish|deploy|release|post|tweet|share|merge)(_|$)/],
  ["send", /(^|_)(send|reply|forward|sms)(_|$)/],
];

export const registo = (valor: unknown): Record<string, unknown> | undefined =>
  typeof valor === "object" && valor !== null && !Array.isArray(valor)
    ? (valor as Record<string, unknown>)
    : undefined;

/** As it was written: whoever keeps or shows it cleans it first, and only then cuts it. */
export const descrever = (ferramenta: string, resumo: string): string => `${ferramenta}: ${resumo}`;

const tipoDoComando = (comando: string): JocaActionKind | null => {
  for (const [tipo, padroes] of PADROES_DE_TERMINAL) {
    if (padroes.some((padrao) => padrao.test(comando))) return tipo;
  }
  return null;
};

export const normalizarNome = (nome: string): string =>
  nome
    // `createPayment` and `HTTPPayment` are names of two words.
    .replace(/([a-z\d])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

/** `payments_list` reads as `list_payments` does; `get_checkout_and_pay` does more than get. */
const soLeNome = (nome: string) =>
  (PREFIXO_DE_LEITURA.test(nome) && !/_and_|_then_/.test(nome)) ||
  /_(?:list|get|search|retrieve|status|history)$/.test(nome);

export const tipoDoNome = (nome: string): JocaActionKind | null => {
  const normalizado = normalizarNome(nome);
  if (soLeNome(normalizado)) return null;
  for (const [tipo, padrao] of PADROES_DE_NOME) {
    if (padrao.test(normalizado)) return tipo;
  }
  return null;
};

/** What a `preview_act` click lands on: the locator's text, or the name a snapshot gave its ref. */
const alvoDoClique = (
  argumentos: Record<string, unknown>,
  nomesPorRef: ReadonlyMap<string, string> | undefined,
): string | null => {
  const locator =
    typeof argumentos.locator === "string"
      ? argumentos.locator
      : typeof argumentos.selector === "string"
        ? argumentos.selector
        : null;
  if (locator === null) return null;
  const ref = /^\s*aria-ref=(\S+)\s*$/.exec(locator)?.[1];
  return ref === undefined ? locator : (nomesPorRef?.get(ref) ?? null);
};

const classificarT3 = (
  ferramenta: string,
  argumentos: unknown,
  nomesPorRef: ReadonlyMap<string, string> | undefined,
): Classificacao | null => {
  const tipo = TIPOS_DAS_FERRAMENTAS_T3.get(ferramenta);
  if (tipo !== undefined) {
    return { tipo, descricao: descrever(ferramenta, limparArgumentos(ferramenta, argumentos)) };
  }
  const args = registo(argumentos);
  if (ferramenta !== "preview_act" || args?.action !== "click") return null;
  const alvo = alvoDoClique(args, nomesPorRef);
  if (alvo === null || !BOTAO_DE_COMPRA.test(alvo)) return null;
  return {
    tipo: "buy",
    descricao: descrever(ferramenta, `clicar em «${limparSegredos(alvo).slice(0, 80)}»`),
  };
};

const classificarClaude = (ferramenta: string, argumentos: unknown): Classificacao | null => {
  if (ferramenta.startsWith(PREFIXO_T3_NO_CLAUDE)) return null;
  if (FERRAMENTAS_DE_LEITURA_DO_CLAUDE.has(ferramenta)) return null;
  // The vault folder (COFRE-SRV) too: `maquina.json` would move the vault on the next start.
  if (/joca-reg|joca-cofre/.test(JSON.stringify(argumentos ?? null) ?? "")) {
    return {
      tipo: "proteger",
      descricao: descrever(ferramenta, limparArgumentos(ferramenta, argumentos)),
    };
  }
  if (FERRAMENTAS_DE_TERMINAL.has(ferramenta)) {
    const comando = registo(argumentos)?.command;
    if (typeof comando !== "string") return null;
    const gws = PADROES_DO_GWS.find(([, padrao]) => padrao.test(comando))?.[0];
    if (gws !== undefined) {
      return {
        tipo: gws,
        descricao: descrever(ferramenta, comando),
        pedirSempre: true,
      };
    }
    const tipo = tipoDoComando(comando);
    return tipo === null ? null : { tipo, descricao: descrever(ferramenta, comando) };
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(ferramenta);
  if (mcp === null) return null;
  const tipo = tipoDoNome(mcp[2]!);
  return tipo === null
    ? null
    : { tipo, descricao: descrever(ferramenta, limparArgumentos(ferramenta, argumentos)) };
};

export const classificar = (
  pedido: PedidoAoTravao,
  nomesPorRef?: ReadonlyMap<string, string>,
): Classificacao | null =>
  pedido.superficie === "t3"
    ? classificarT3(pedido.ferramenta, pedido.argumentos, nomesPorRef)
    : classificarClaude(pedido.ferramenta, pedido.argumentos);

/** A provider's own approval request in a routine thread (`approval_request` item). */
export const classificarPedidoDoFornecedor = (input: {
  readonly requestKind: string;
  readonly prompt?: string | undefined;
  readonly appName?: string | undefined;
}): JocaActionKind | null => {
  if (input.requestKind === "command") {
    return input.prompt === undefined ? null : tipoDoComando(input.prompt);
  }
  for (const nome of [input.appName, input.prompt]) {
    if (nome === undefined) continue;
    const tipo = tipoDoNome(nome);
    if (tipo !== null) return tipo;
  }
  return null;
};
