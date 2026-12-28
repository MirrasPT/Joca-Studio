// Joca Studio — what a row of the bots panel says besides the bot's state: since when, and what
// it is doing.
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { resolveThreadOrigin } from "../threadOrigin.ts";
import { threadKey } from "./entities.ts";
import { agruparBots, type BotDoChat, type EstadoDoBot, paiDoBot } from "./joca-bots.ts";
import type { EnvironmentThreadShell } from "./models.ts";

/** The chat a bot's chat goes back to. */
export const chatDoBot = (shell: EnvironmentThreadShell): ScopedThreadRef | null => {
  // A launched bot's shell names its chat only in `bot`: `launchedFrom` never reaches the list.
  const origem = resolveThreadOrigin(shell.source, shell.environmentId);
  return paiDoBot(shell) ?? (origem === null || origem.kind === "workflow" ? null : origem.ref);
};

/** The chats of the bots one can open, by `threadKey`, as the panel's three groups show them. */
export const ordemDoPainel = (bots: ReadonlyArray<BotDoChat>): ReadonlyArray<string> => {
  const { precisamDeTi, aTrabalhar, terminados } = agruparBots(bots);
  return [...precisamDeTi, ...aTrabalhar, ...terminados].flatMap((bot) =>
    bot.ref === null ? [] : [threadKey(bot.ref)],
  );
};

/**
 * The order kept while one goes from bot to bot: the one taken when the first was opened, without
 * those that are gone and with the new ones at the end.
 */
export const ordemGuardada = (
  guardada: ReadonlyArray<string>,
  atual: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const vivos = new Set(atual);
  const ja = new Set(guardada);
  return [...guardada.filter((key) => vivos.has(key)), ...atual.filter((key) => !ja.has(key))];
};

/** The moment the state on screen began, as an ISO date; null for a bot that has not started. */
export function desdeDoBot(estado: EstadoDoBot, shell: EnvironmentThreadShell): string | null {
  const { pendingRuntimeRequest, activityRunStartedAt, latestRunStartedAt, latestRunCompletedAt } =
    shell.source;
  if (estado === "new") return null;
  const desde =
    estado === "waiting"
      ? (pendingRuntimeRequest?.createdAt ?? latestRunStartedAt)
      : estado === "working"
        ? (activityRunStartedAt ?? latestRunStartedAt)
        : latestRunCompletedAt;
  return desde == null ? shell.updatedAt : DateTime.formatIso(desde);
}

const semMarcas = (texto: string) =>
  texto
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+])\s+/gm, "")
    .replace(/[*_`]{1,3}/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Its last words, or why it failed; "" when it has said nothing yet. */
export function fazDoBot(estado: EstadoDoBot, shell: EnvironmentThreadShell): string {
  const { lastError, latestVisibleMessage } = shell.source;
  const erro = estado === "failed" ? semMarcas(lastError ?? "") : "";
  if (erro !== "") return erro.slice(0, 200);
  if (latestVisibleMessage?.role !== "assistant") return "";
  return semMarcas(latestVisibleMessage.text.slice(0, 600)).slice(0, 200);
}
