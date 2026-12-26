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

const STRIPE_QUE_MEXE =
  /^(?:post\s|(?:refunds|payouts|transfers|charges|payment_intents|topups|invoices|subscriptions)\s+(?:create|confirm|capture|pay|update|cancel|reverse)\b)/u;
const DE_TESTE = /\b[sr]k_test_/u;
const ESCREVE =
  /\s(?:-[a-zA-Z]*[dF]|--data\S*|--json|--form\S*|-Body)\b|\s(?:-X|--request|-Method)[\s=]*["']?(?:POST|PUT|PATCH)\b/iu;
const API_DE_PAGAMENTOS =
  /https?:\/\/(?:api\.stripe\.com|api(?:-m)?\.paypal\.com)\/[^\s"']*(?:refund|payout|transfer|charge|payment|capture|invoice|subscription|topup|order)/iu;
const API_DE_ANUNCIOS = /https?:\/\/(?:graph\.facebook\.com|googleads\.googleapis\.com)\//iu;
const LIGA_NO_TEXTO =
  /\bstatus\b["'\s]*[=:]["'\s]*(?:ACTIVE|ENABLED)\b|budget|\b(?:campaigns|adgroups|campaignBudgets):mutate/iu;

/** The same from the terminal. */
export const mexeEmDinheiroNoTerminal = ({ programa, args, linha }: Corrida): boolean => {
  const soltos = args.map(({ texto }) => texto).filter((texto) => !/^[-@]/u.test(texto));
  const texto = soltos.join(" ");
  if (args.some(({ texto: um }) => um === "--help")) return false;
  if (programa === "stripe") {
    if (!STRIPE_QUE_MEXE.test(texto) || DE_TESTE.test(linha)) return false;
    // Without `--live` the CLI works on test data; a refund is asked about anyway.
    return /refund/u.test(texto) || /\s--(?:live|api-key)\b/u.test(linha);
  }
  if (programa === "wp") return /^wc (?:shop_)?order_refund create\b/u.test(texto);
  if (!/^(?:curl|wget|https?|xh|invoke-restmethod|invoke-webrequest|irm|iwr)$/u.test(programa)) {
    return false;
  }
  if (!ESCREVE.test(linha)) return false;
  return (
    (API_DE_PAGAMENTOS.test(linha) && !DE_TESTE.test(linha)) ||
    (API_DE_ANUNCIOS.test(linha) && LIGA_NO_TEXTO.test(linha))
  );
};

/** The same, inside code this does not read. */
export const DINHEIRO_ESCONDIDO = /\brefunds?(?:\.|::|->)create\b|(?:->|\.)refund\s*\(/iu;
