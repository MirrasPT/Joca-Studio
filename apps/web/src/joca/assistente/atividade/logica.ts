// Joca Studio — REG: rótulos e contas do painel de atividade do JOCA (puros, testáveis sem o GT).
import { jocaLogAction } from "@t3tools/client-runtime/state/joca-registo";
import type {
  JocaActivityLive,
  JocaLogEntry,
  JocaLogOrigin,
  JocaWorkerState,
} from "@t3tools/contracts";
import { getLocale, msg, mSource } from "gt-react";

import type { MessageResolver } from "../../../i18n/messages";

export function rotuloDaOrigem(origin: JocaLogOrigin, resolve: MessageResolver = mSource): string {
  switch (origin.type) {
    case "chat":
      return origin.title.trim() === ""
        ? resolve(msg`From a chat`)
        : resolve(msg`From chat «${{ title: origin.title }}»`);
    case "routine":
      return resolve(msg`Routine «${{ name: origin.name }}»`);
    case "watch":
      return resolve(msg`Worker watch`);
    case "owner":
      return resolve(msg`You`);
    case "system":
      return resolve(msg`System`);
  }
}

/** What an entry did, in the app's language and without the call's raw arguments. */
export function rotuloDaAcao(
  entry: Pick<JocaLogEntry, "kind" | "action">,
  resolve: MessageResolver = mSource,
): string {
  const acao = jocaLogAction(entry);
  switch (acao.type) {
    case "changed":
      return resolve(msg`Changed ${{ file: acao.what }}`);
    case "searched":
      return acao.what === ""
        ? resolve(msg`Searched the web`)
        : resolve(msg`Searched ${{ terms: acao.what }}`);
    case "secret":
      return resolve(msg`Asked you for the secret «${{ name: acao.what }}»`);
    case "used":
      return resolve(msg`Used ${{ tool: acao.what }}`);
    case "paid":
      return resolve(msg`Pay ${{ amount: acao.amount }} at ${{ site: acao.where }}`);
    case "turn":
      return resolve(msg`Finished its work`);
    case "news":
      return resolve(msg`Brought news to the chat`);
    case "full":
      return resolve(msg`The log is full for today`);
    case "text":
      return acao.what;
  }
}

/** O resultado de uma entrada; `ok` só se escreve numa regra («Permitido»), no resto é o normal. */
export function rotuloDoResultado(
  result: JocaLogEntry["result"],
  resolve: MessageResolver = mSource,
  kind?: JocaLogEntry["kind"],
): string | null {
  switch (result) {
    case "ok":
      return kind === "rule" ? resolve(msg`Allowed`) : null;
    case "failed":
      return resolve(msg`Failed`);
    case "cancelled":
      return resolve(msg`Cancelled`);
    case "blocked":
      return resolve(msg`Blocked`);
    case "asked":
      return resolve(msg`Asked you`);
    case "approved":
      return resolve(msg`Approved`);
    case "declined":
      return resolve(msg`Declined`);
    case "expired":
      return resolve(msg`Expired`);
    case "skipped":
      return resolve(msg`Skipped`);
    case "notified":
      return resolve(msg`Notified`);
    case "sent":
      return resolve(msg`Sent`);
    case "refused":
      return resolve(msg`Refused`);
    case "paused":
      return resolve(msg`Paused`);
    case "resumed":
      return resolve(msg`Resumed`);
  }
}

function diaNoFuso(iso: string, timeZone: string): string | null {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return null;
  // en-CA escreve AAAA-MM-DD.
  const opcoes = { year: "numeric", month: "2-digit", day: "2-digit" } as const;
  try {
    return new Intl.DateTimeFormat("en-CA", { ...opcoes, timeZone }).format(new Date(time));
  } catch {
    return new Intl.DateTimeFormat("en-CA", { ...opcoes, timeZone: "UTC" }).format(new Date(time));
  }
}

/** As entradas por dia do fuso dado, pela ordem em que vêm (as mais recentes primeiro). */
export function agruparPorDia(
  entries: ReadonlyArray<JocaLogEntry>,
  timeZone: string,
): ReadonlyArray<{ readonly dia: string; readonly entries: ReadonlyArray<JocaLogEntry> }> {
  const grupos: Array<{ dia: string; entries: JocaLogEntry[] }> = [];
  for (const entry of entries) {
    const dia = diaNoFuso(entry.at, timeZone) ?? entry.at;
    const ultimo = grupos.at(-1);
    if (ultimo?.dia === dia) ultimo.entries.push(entry);
    else grupos.push({ dia, entries: [entry] });
  }
  return grupos;
}

/** «AAAA-MM-DD» por extenso na língua ativa; um valor ilegível fica como veio (Lei 3). */
export function formatarDia(dia: string, locale: string = getLocale()): string {
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dia);
  if (partes === null) return dia;
  const data = new Date(Date.UTC(Number(partes[1]), Number(partes[2]) - 1, Number(partes[3]), 12));
  return new Intl.DateTimeFormat(locale, { dateStyle: "full", timeZone: "UTC" }).format(data);
}

export function formatarHora(iso: string, locale: string = getLocale()): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return iso;
  return new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(new Date(time));
}

/** Junta a página do histórico à lista ao vivo, sem repetir, das mais recentes para as mais antigas. */
export function juntarEntradas(
  aoVivo: ReadonlyArray<JocaLogEntry>,
  anteriores: ReadonlyArray<JocaLogEntry>,
): ReadonlyArray<JocaLogEntry> {
  const ids = new Set(aoVivo.map((entry) => entry.id));
  return [...aoVivo, ...anteriores.filter((entry) => !ids.has(entry.id))];
}

/** «Parar» aparece enquanto o pedido de parar daquele fio ainda não foi feito. */
export function podeParar(live: JocaActivityLive, aParar: ReadonlySet<string>): boolean {
  return !aParar.has(live.threadId);
}

/**
 * JOCA-CHEFE: o estado de um trabalhador do JOCA, da última varredura do chefe. «Finished», «Error» e «Stalled»
 * já têm outra tradução no T3: o contexto (literal, para o `gt generate`) dá-lhes chave própria.
 */
export function rotuloDoTrabalhador(
  state: JocaWorkerState,
  resolve: MessageResolver = mSource,
): string {
  switch (state) {
    case "working":
      return resolve(msg`Working`);
    case "waiting":
      return resolve(msg`Waiting for you`);
    case "done":
      return resolve(msg({ context: "state of a worker JOCA launched" })`Finished`);
    case "failed":
      return resolve(msg({ context: "state of a worker JOCA launched" })`Error`);
    case "stalled":
      return resolve(msg({ context: "state of a worker JOCA launched" })`Stalled`);
    case "unknown":
      return resolve(msg({ context: "state of a worker JOCA launched" })`Unknown`);
  }
}
