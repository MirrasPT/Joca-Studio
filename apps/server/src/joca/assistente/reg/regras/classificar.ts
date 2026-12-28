// JOCA: REG — que tipo de ação (enviar, apagar, publicar, pagar, comprar) é um pedido que o
// fornecedor já mostrou, por nome e por padrões: um aviso só se aprova com um toque quando não é
// para pagar, comprar ou apagar. Puro. Em dúvida, null.
import type { JocaActionKind } from "@t3tools/contracts";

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

const PREFIXO_DE_LEITURA = /^(get_|list_|read_|search_|fetch_|show_|preview)/;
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

const tipoDoComando = (comando: string): JocaActionKind | null => {
  for (const [tipo, padroes] of PADROES_DE_TERMINAL) {
    if (padroes.some((padrao) => padrao.test(comando))) return tipo;
  }
  return null;
};

const normalizarNome = (nome: string): string =>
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

const tipoDoNome = (nome: string): JocaActionKind | null => {
  const normalizado = normalizarNome(nome);
  if (soLeNome(normalizado)) return null;
  for (const [tipo, padrao] of PADROES_DE_NOME) {
    if (padrao.test(normalizado)) return tipo;
  }
  return null;
};

/** A provider's own approval request (`approval_request` item). */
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
