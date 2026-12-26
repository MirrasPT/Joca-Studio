/**
 * What a command sends to somebody, or shows to somebody new, besides email: chats, calendar
 * invitations, shared files and the messaging services' own addresses. Pure.
 */
import type { Corrida } from "../comandos/ler.ts";
import { lerDestinatarios } from "./destinatarios.ts";

export interface Envia {
  readonly capability: "send" | "publish" | "access";
  readonly target: string;
  readonly destinatarios?: ReadonlyArray<string> | null;
}

const mensagem = (destinatarios: ReadonlyArray<string> | null): Envia => ({
  capability: "send",
  target: "email",
  destinatarios,
});
/** Something of the person's that `gws` changes and nobody else gets. */
const NA_CONTA: Envia = { capability: "access", target: "mcp:gws" };

/**
 * Addresses a message is sent to with one call, as each service writes them (read 2026-12-23):
 * docs.slack.dev, core.telegram.org/bots/api, docs.discord.com, developers.facebook.com
 * (WhatsApp), learn.microsoft.com (Graph, Teams), developers.google.com/workspace/chat, twilio.com.
 * The `office.com` ones are Teams' older addresses, from its forum: Microsoft retired them.
 */
const ENDERECOS_DE_MENSAGEM =
  /https?:\/\/(?:[\w.:-]+\/(?:\S{1,999}\/)?(?:hooks\/[a-z0-9]{26}\b|api\/v4\/posts\b)|graph\.instagram\.com\/[^\s"']*\/messages|hooks\.slack(?:-gov)?\.com\/|(?:\w+\.)?slack\.com\/api\/(?:chat|files|conversations)\.(?:post|schedule|me|upload|complete|open|invite)|api\.telegram\.org\/bot[^/\s]+\/(?:send|forward|copy|edit)|(?:\w+\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?(?:webhooks\/|channels\/[^/\s]+\/messages)|graph\.facebook\.com\/[^\s"']*\/messages|graph\.microsoft\.com\/[^\s"']*(?:sendMail|\/messages|\/reply|\/forward|\/send)\b|[\w.-]+\.webhook\.office\.com\/|outlook\.office\.com\/webhook\/|[\w.-]+\.logic\.azure\.com|[\w.-]+\.powerplatform\.com[^\s"']*\/triggers\/|chat\.googleapis\.com\/v1\/spaces\/[^\s"']*messages|api\.twilio\.com\/[^\s"']*(?:Messages|Calls)|gmail\.googleapis\.com\/[^\s"']*\/send\b)/iu;
/** Anything written to these is seen by others: a post, a comment, a campaign. */
const REDES_SOCIAIS =
  /https?:\/\/(?:api\.linkedin\.com|graph(?:-video)?\.(?:facebook|instagram)\.com|(?:api|upload)\.(?:x|twitter)\.com|open\.tiktokapis\.com)\//iu;
export const SERVICO_DE_EMAIL =
  /https?:\/\/(?:api\.(?:resend|sendgrid|mailgun|eu\.mailgun|postmarkapp|brevo|twilio)\.(?:com|net)|(?:[\w-]+\.)?api\.mailchimp\.com|mandrillapp\.com\/api)\//iu;
/** The same call, made from code. */
const ESCREVE_EM_CODIGO = /\b(?:post|put|patch)\b|\bbody\b|\b(?:data|json)\s*=/iu;
/** Apps through which an AppleScript can write to somebody by pressing keys. */
const APP_DE_MENSAGENS =
  /\b(?:Messages|Mail|WhatsApp|Telegram|Slack|Discord|Signal|Microsoft (?:Outlook|Teams)|Messenger)\b/u;
const HTTP = /^(?:curl|wget|http|https|xh|invoke-restmethod|invoke-webrequest|irm|iwr)$/u;
/** Telegram and Slack also take the message in the address, so any call to them counts. */
const NO_ENDERECO = /api\.telegram\.org|slack\.com\/api\/chat\./iu;
const LEVA_CORPO =
  /\s(?:-[a-z]*[dF]|--data\S*|--json|--post\S*|-F|--form\S*|-T|--upload-file|-Body|-Form|-InFile)\b|\s(?:-X|--request|-Method)[\s=]*["']?(?:POST|PUT|PATCH)\b|^(?:http|https|xh)\s+(?:\S+\s+)*?(?:POST|PUT|PATCH)\b/iu;

/** The value of `--json`/`--params`, when it is written there. */
const objeto = (args: Corrida["args"], opcao: string): Record<string, unknown> | null => {
  const onde = args.findIndex(({ texto }) => texto === `--${opcao}`);
  const colado = args.find(({ texto }) => texto.startsWith(`--${opcao}=`));
  const palavra = onde === -1 ? colado : args[onde + 1];
  if (palavra === undefined) return {};
  if (palavra.dinamica && !/^\s*\{/u.test(palavra.texto)) return null;
  try {
    const lido: unknown = JSON.parse(palavra.texto.replace(/^--\w+=/u, ""));
    return typeof lido === "object" && lido !== null ? (lido as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** What `gws` only reads, or what changes nothing but the person's own labels and drafts. */
const LE_NO_GWS =
  /^(?:schema|auth|help|mcp|generate-skills|--)|^\w+ \+(?:read|triage|agenda|watch|standup-report|meeting-prep|weekly-digest)\b|(?:^|\s)(?:list|get|search|query|batchGet|getProfile|export|download|generateIds|listLabels|about|instances|help)\b|^gmail users (?:labels|drafts) (?:create|update|patch)\b|^gmail users (?:messages|threads) (?:modify|batchModify|untrash)\b/u;

const doGws = (corrida: Corrida, lista: ReadonlyArray<string>): Envia | null => {
  const { args } = corrida;
  if (args.some(({ texto }) => /^(?:--dry-run|--help|-h|--version)$/u.test(texto))) return null;
  const opcao = lista.findIndex((arg) => arg.startsWith("-"));
  const palavras = lista.slice(0, opcao === -1 ? undefined : opcao).join(" ");
  if (palavras === "" || LE_NO_GWS.test(palavras)) return null;
  if (/^chat\b/u.test(palavras)) {
    return /(?:\+send|\bcreate|setup|patch|update|upload|complete)/u.test(palavras)
      ? mensagem(null)
      : NA_CONTA;
  }
  if (/^calendar\b/u.test(palavras)) {
    if (/\bacl\b/u.test(palavras)) return mensagem(null);
    if (!/\+insert|\bevents\b/u.test(palavras)) return NA_CONTA;
    const corpo = objeto(args, "json");
    const parametros = objeto(args, "params");
    if (corpo === null || parametros === null) return mensagem(null);
    const convidados = args.flatMap(({ texto, dinamica }, indice) => {
      const colado = /^--attendees?=(.+)$/u.exec(texto)?.[1];
      const valor = /^--attendees?$/u.test(texto) ? args[indice + 1] : undefined;
      return colado !== undefined || valor !== undefined
        ? [dinamica || valor?.dinamica === true ? null : (colado ?? valor!.texto)]
        : [];
    });
    const doCorpo = corpo.attendees;
    if (
      convidados.length === 0 &&
      (doCorpo === undefined || (Array.isArray(doCorpo) && doCorpo.length === 0))
    ) {
      // A change to a meeting that already has people tells them, when it says so.
      const avisa = String(parametros.sendUpdates ?? corpo.sendUpdates ?? "none");
      return avisa === "none" ? NA_CONTA : mensagem(null);
    }
    return convidados.includes(null)
      ? mensagem(null)
      : mensagem(
          lerDestinatarios({ to: [...convidados, ...(Array.isArray(doCorpo) ? doCorpo : [])] }),
        );
  }
  if (
    /^drive\b.*\b(?:permissions|teamdrives|accessproposals)\b/u.test(palavras) ||
    /\+share\b/u.test(palavras)
  ) {
    const corpo = objeto(args, "json");
    const tipo = corpo?.type;
    if (tipo === "user" || tipo === "group") {
      return mensagem(lerDestinatarios({ to: corpo?.emailAddress }));
    }
    return { capability: "publish", target: "terminal" };
  }
  if (
    /^script\s+(?:\+push|projects deployments)/u.test(palavras) ||
    /\bpublish\b/u.test(palavras)
  ) {
    return { capability: "publish", target: "terminal" };
  }
  return NA_CONTA;
};

export const enviaPorOutraVia = (corrida: Corrida, lista: ReadonlyArray<string>): Envia | null => {
  const { programa, linha } = corrida;
  if (/^gws(?:-[a-z0-9-]+)?$/u.test(programa)) return doGws(corrida, lista);
  if (
    HTTP.test(programa) &&
    ENDERECOS_DE_MENSAGEM.test(linha) &&
    (LEVA_CORPO.test(linha) || NO_ENDERECO.test(linha))
  ) {
    return mensagem(null);
  }
  if (HTTP.test(programa) && LEVA_CORPO.test(linha)) {
    if (SERVICO_DE_EMAIL.test(linha)) return mensagem(null);
    if (REDES_SOCIAIS.test(linha)) return { capability: "publish", target: "terminal" };
  }
  const tudo = [linha, ...corrida.entradas].join("\n");
  if (
    programa === "osascript" &&
    (/\bsend\b/iu.test(tudo) ||
      (APP_DE_MENSAGENS.test(tudo) && /\bkeystroke\b|\bkey code\b|\bclick\b/iu.test(tudo)))
  ) {
    return mensagem(null);
  }
  // `php artisan tinker` and `wp eval` run the code they are given.
  if (/^(?:php|artisan|sail|wp|drush|rails)$/u.test(programa) && MENSAGEM_ESCONDIDA.test(tudo)) {
    return mensagem(null);
  }
  const palavras = lista.filter((arg) => !/^[-@]/u.test(arg)).join(" ");
  if (
    (programa === "wp" && /^(?:mail|email|smtp)\s+(?:send|test)/u.test(palavras)) ||
    (/^(?:resend|postmark|sendgrid|mailgun|twilio|telegram-send|signal-cli|slack|slackcat|discord)$/u.test(
      programa,
    ) &&
      /\b(?:send|create|post)\b/u.test(palavras)) ||
    /^(?:telegram-send|slackcat|msmtp|blat|s-nail)$/u.test(programa)
  ) {
    return mensagem(null);
  }
  return null;
};

/** Inside text this does not read, words that send a message. */
const MENSAGEM_ESCONDIDA = new RegExp(
  `${ENDERECOS_DE_MENSAGEM.source}|\\bsmtplib\\b|\\bnodemailer\\b|\\bcreateTransport\\(|\\bwp_mail\\s*\\(|\\bMail::(?:to|cc|bcc|send|raw|html|plain|queue|later|mailer)\\b|\\bNotification::(?:send|route)|\\bemails\\.send\\(|\\bsgMail\\b`,
  "iu",
);

/** What code this does not read shows to others: a message, or a post on a social network. */
export const enviaEscondido = (texto: string): "send" | "publish" | null =>
  MENSAGEM_ESCONDIDA.test(texto) || (SERVICO_DE_EMAIL.test(texto) && ESCREVE_EM_CODIGO.test(texto))
    ? "send"
    : REDES_SOCIAIS.test(texto) && ESCREVE_EM_CODIGO.test(texto)
      ? "publish"
      : null;
