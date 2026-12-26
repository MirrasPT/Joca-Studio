// JOCA: PROATIVIDADE — o limite de interrupções por hora (Definições → JOCA), puro. As rotinas e o
// chefe contam as mesmas interrupções do chat do JOCA: as novidades das rotinas (no registo) e os
// pedidos de resumo do chefe (no ficheiro dele).
import type { JocaLogEntry } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

const HORA_MS = 3_600_000;

/** The log entry of a routine's news brought to JOCA's chat ends with this. */
export const NO_CHAT_DO_JOCA = "ao chat do JOCA";

/** The first log day that can hold entries of the last hour (`AAAA-MM-DD`, UTC). */
export const diaDaUltimaHora = (agoraMs: number): string =>
  DateTime.formatIso(DateTime.makeUnsafe(agoraMs - HORA_MS)).slice(0, 10);

/** Routines' news that went to JOCA's chat in the last hour. */
export const eventosNaUltimaHora = (
  entradas: ReadonlyArray<JocaLogEntry>,
  agoraMs: number,
): number =>
  entradas.filter(
    (entrada) =>
      entrada.kind === "routine" &&
      entrada.result === "sent" &&
      entrada.action.endsWith(NO_CHAT_DO_JOCA) &&
      agoraMs - Date.parse(entrada.at) < HORA_MS,
  ).length;

/** The chief's summary requests in the last hour, one per worker. */
export const resumosNaUltimaHora = (
  trabalhadores: ReadonlyArray<{ readonly resumos: ReadonlyArray<string> }>,
  agoraMs: number,
): number =>
  trabalhadores.flatMap((t) => t.resumos).filter((em) => agoraMs - Date.parse(em) < HORA_MS).length;
