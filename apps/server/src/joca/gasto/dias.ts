import { jocaPersonSettings, type ServerSettings } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { fusoDoServidor } from "../assistente/rotinas/avisos/JocaAvisos.ts";

/** Where the person's days and months start: the zone saved with their cap, else this machine's. */
export function fusoDaPessoa(settings: Pick<ServerSettings, "jocaPerson">): string {
  const person = jocaPersonSettings(settings.jocaPerson);
  const saved = person.jocaMonthlyBudget?.timeZone ?? person.jocaQuietTimeZone;
  if (saved != null) {
    try {
      return new Intl.DateTimeFormat("en-CA", { timeZone: saved }).resolvedOptions().timeZone;
    } catch {
      // A zone this machine does not know.
    }
  }
  return fusoDoServidor();
}

/** Reads the local day (`2026-12-23`) of an instant; made once for many instants. */
export function dayReader(timeZone: string): (epochMs: number) => string {
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return (epochMs) => format.format(epochMs);
}

/** The instant a local day starts, as stored: in UTC. */
export const startOfDay = (day: string, timeZone: string, plusDays = 0): string =>
  DateTime.formatIso(
    DateTime.add(
      DateTime.makeZonedUnsafe(`${day}T00:00:00`, { timeZone, adjustForTimeZone: true }),
      { days: plusDays },
    ),
  );

export function monthOf(now: DateTime.DateTime, timeZone: string) {
  const start = DateTime.startOf(DateTime.makeZonedUnsafe(now, { timeZone }), "month");
  return {
    period: DateTime.formatIsoDate(start).slice(0, 7),
    start: DateTime.formatIso(start),
    end: DateTime.formatIso(DateTime.add(start, { months: 1 })),
  };
}
