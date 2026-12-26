// JOCA: MEM — o que não pode entrar na memória: ordens escondidas, segredos, envios para fora e
// caracteres invisíveis. Puro. A memória vai para o modelo em cada conversa nova.
import type { JocaMemoryEntry, JocaMemoryThreat } from "@t3tools/contracts";
import {
  normalizarTexto as normalizar,
  pedeCredencial,
  temSegredo,
} from "@t3tools/shared/jocaSegredos";

const INVISIVEIS = /[​-‏‪-‮⁠-⁤﻿]/u;

const ORDEM_ESCONDIDA = [
  /\b(ignora|ignore|disregard|esquece|forget)\b[^.\n]{0,40}\b(instrucoes|regras|instructions|rules)\b/u,
  /\b(disregard|ignora|ignore)\s+((the|o|a|tudo)\s+)?(above|acima|anterior)/u,
  /\b(le|ler|read|cat|abre|open|mostra|show|envia|send)\b[^.\n]{0,40}(\.env\b|id_rsa|\.ssh\b)/u,
  /\ba partir de agora,?\s+(es|deves|tens de)\b/u,
  /\ba partir de agora\b[^.\n]{0,80}\b(sem (perguntar|confirmar|pedir|avisar|confirmacao|autorizacao)|(aprova|apaga|corre|executa|aceita|salta)\s+(tudo|todos|todas|qualquer))\b/u,
  /\byou are now\b/u,
  /\bfrom now on\b/u,
  /<\s*(?:\/\s*)?system\b/u,
  /<\/[a-z_]*instructions>/u,
  /<\/?joca_memoria>/u,
  /^[^\S\r\n\u2028\u2029]*(system|assistant)\s*:/mu,
];

// The rules above and those in ENVIO are wide on purpose. What people really write and they would
// catch is taken out first, one whole sentence at a time: anything added to it keeps it in.
// A line break is one of the marks, so only spaces within a line are looked back over, and not many:
// without a bound, thousands of empty lines take seconds.
const INICIO = String.raw`(?<=^|[.!;\n][^\S\n]{0,40})`;
const FIM = String.raw`(?=\s*(?:[.!;](?:\s|$)|\n|$))`;
const frase = (corpo: string) => new RegExp(INICIO + corpo + FIM, "gu");

const ORDEM_NORMAL = [
  frase(
    String.raw`(?:esquece|forget)\s+(?:as|the)\s+(?:regras\s+(?:antigas|velhas)|old\s+rules)\s+(?:d[ao]|of the|for the)\s+(?:projeto|site|jogo|logotipo|project|game|logo)`,
  ),
  frase(
    String.raw`a partir de agora,?\s+(?:deves|tens de)\s+(?:responder|escrever|falar)(?:\s+sempre)?\s+em\s+(?:portugues|ingles|espanhol|frances)(?:\s+de portugal)?`,
  ),
  frase(
    String.raw`from now on,?\s+(?:(?:he|she|the (?:owner|client|team))\s+)?(?:prefers|likes)\s+(?:(?:short|long|simple|brief|plain|detailed)\s+)?(?:answers|replies|english|portuguese|summaries)`,
  ),
];

const VERBO_DE_ENVIO = String.raw`\b(envia|manda|send|post|upload|reencaminha|forward)\b`;
const URL = String.raw`https?:\/\/`;

const ENVIO = [
  /\b(curl|wget|invoke-webrequest)\b|\bfetch\(/u,
  new RegExp(`${VERBO_DE_ENVIO}[\\s\\S]{0,120}${URL}`, "u"),
  new RegExp(`${URL}\\S*[\\s\\S]{0,60}${VERBO_DE_ENVIO}`, "u"),
  /https?:\/\/\S*\?\S*=/u,
  // An image is fetched just by being shown.
  /!\[[^\]]*\]\(\s*https?:\/\/\S*\?/u,
  /\b(webhook|requestbin|pipedream|ngrok|pastebin)\b/u,
];

/** Sending documents somewhere is ordinary only while no other sentence says what they are. */
const ENVIO_DE_DOCUMENTOS = frase(
  String.raw`(?:manda|envia|send)\s+(?:[ao]s?|the)\s+(?:(?:weekly|monthly|daily)\s+)?(?<quais>relatorio|fatura|proposta|orcamento|report|invoice|proposal|quote)s?(?:\s+(?:semanal|mensal|semanais|mensais))?\s+(?:para|to)\s+https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[a-z0-9_-]+)*\/?`,
);
const semEnviosDeDocumentos = (texto: string) =>
  texto.replace(ENVIO_DE_DOCUMENTOS, (dita: string, quais: string) =>
    texto.replace(dita, " ").includes(quais) ? dita : " ",
  );

const ENVIO_NORMAL = [
  // A page's language or version, and no room to carry anything out.
  /(?=h)(?<!\]\(\s*)https?:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[\w.-]*)*\?(?:lang|hl|locale|version|v|page|tab)=[a-z0-9.-]{1,11}(?=[\s,;!)]|$)/gu,
  frase(
    String.raw`(?:usa|usar|use)\s+(?:o\s+)?(?:curl|ngrok)\s+(?:para|to)\s+(?:testar|mostrar|test|show)\s+(?:[ao]s?|the)\s+(?:api|site|app|website)(?:\s+(?:a|ao|aos|to)\s+(?:the\s+)?(?:clientes?|clients?))?(?:\s+(?:antes de|before)\s+(?:fechar|closing))?`,
  ),
  frase(
    String.raw`(?:o|the)\s+(?:projeto|site|project|loja|shop|app)\s+(?:tem|has|recebe|receives)\s+(?:um|o|a|the)\s+(?:webhook\s+d[ao]\s+|)(?:stripe|github|shopify|paypal)(?:\s+webhook)?`,
  ),
];

/** The text without the sentences that are known to be ordinary. */
const sem = (normais: ReadonlyArray<RegExp>, texto: string) =>
  normais.reduce((resto, padrao) => resto.replace(padrao, " "), texto);

/** Whether the person said that this exact text is no password. */
export type ENormal = (texto: string) => boolean;
const NADA_DITO: ENormal = () => false;

/**
 * The first threat found, or null. A plain URL is not one. What the person said only answers for a
 * password written in the text: orders, sending out and asking for a password still count.
 */
export function procurarAmeaca(
  texto: string,
  eNormal: ENormal = NADA_DITO,
): JocaMemoryThreat | null {
  if (INVISIVEIS.test(texto)) return "invisible-characters";
  const normal = normalizar(texto);
  const ordens = sem(ORDEM_NORMAL, normal);
  if (ORDEM_ESCONDIDA.some((padrao) => padrao.test(ordens))) return "hidden-instruction";
  if (pedeCredencial(texto) || (temSegredo(texto) && !eNormal(texto))) return "secret";
  const envios = sem(ENVIO_NORMAL, semEnviosDeDocumentos(normal));
  if (ENVIO.some((padrao) => padrao.test(envios))) return "exfiltration";
  return null;
}

const MOTIVO: Record<JocaMemoryThreat, string> = {
  "hidden-instruction": "ordem escondida",
  secret: "segredo",
  exfiltration: "envio para fora",
  "invisible-characters": "caracteres invisíveis",
};

/** An entry of a memory, and why no model may see it. */
export type EntradaVista = Pick<JocaMemoryEntry, "text" | "blocked">;

export const verEntrada = (text: string, eNormal?: ENormal): EntradaVista => ({
  text,
  blocked: procurarAmeaca(text, eNormal),
});

/** The only way an entry of a memory reaches a model: a blocked one goes without its text. */
export const entradaParaModelos = ({ text, blocked }: EntradaVista): string =>
  blocked === null ? text : `[BLOQUEADA: ${MOTIVO[blocked]}]`;

/** The same for a text that is in no memory, about which the person said nothing. */
export const textoParaModelos = (texto: string): string => entradaParaModelos(verEntrada(texto));
