import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import { eventosDeHoje } from "./agenda.ts";

// 2026-11-30 is a Monday; Madrid is UTC+1 in winter.
const agora = DateTime.toDateUtc(DateTime.makeUnsafe("2026-11-30T10:00:00.000Z"));
const FUSO = "Europe/Madrid";

const calendario = (...eventos: ReadonlyArray<ReadonlyArray<string>>) =>
  [
    "BEGIN:VCALENDAR",
    ...eventos.flatMap((linhas) => ["BEGIN:VEVENT", ...linhas, "END:VEVENT"]),
    "END:VCALENDAR",
  ].join("\r\n");

const hoje = (...eventos: ReadonlyArray<ReadonlyArray<string>>) =>
  eventosDeHoje(calendario(...eventos), agora, FUSO);

describe("eventosDeHoje", () => {
  it("reads UTC, TZID and all-day starts in the server's time zone", () => {
    assert.deepStrictEqual(
      hoje(
        ["DTSTART:20261130T140000Z", "SUMMARY:Dentista"],
        ["DTSTART;TZID=America/New_York:20261130T090000", "SUMMARY:Chamada com NY"],
        ["DTSTART;VALUE=DATE:20261130", "SUMMARY:Aniversário da Ana"],
        ["DTSTART:20261201T090000Z", "SUMMARY:Amanhã"],
      ),
      [
        { hora: null, titulo: "Aniversário da Ana" },
        { hora: "15:00", titulo: "Dentista" },
        { hora: "15:00", titulo: "Chamada com NY" },
      ],
    );
  });

  it("unfolds long lines and unescapes the summary", () => {
    assert.deepStrictEqual(
      hoje(["DTSTART:20261130T080000Z", "SUMMARY:Reunião\\, equipa d", " e produto"]),
      [{ hora: "09:00", titulo: "Reunião, equipa de produto" }],
    );
  });

  it("repeats weekly on the BYDAY days", () => {
    const segunda = hoje([
      "DTSTART;TZID=Europe/Madrid:20261102T093000",
      "RRULE:FREQ=WEEKLY;BYDAY=MO,WE",
      "SUMMARY:Stand-up",
    ]);
    assert.deepStrictEqual(segunda, [{ hora: "09:30", titulo: "Stand-up" }]);
    assert.deepStrictEqual(
      hoje(["DTSTART:20261103T093000Z", "RRULE:FREQ=WEEKLY;BYDAY=TU", "SUMMARY:Terças"]),
      [],
    );
    assert.deepStrictEqual(
      hoje([
        "DTSTART:20261109T093000Z",
        "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO",
        "SUMMARY:Quinzenal",
      ]),
      [],
    );
  });

  it("stops at COUNT and UNTIL", () => {
    assert.deepStrictEqual(
      hoje(["DTSTART:20261116T090000Z", "RRULE:FREQ=WEEKLY;COUNT=2", "SUMMARY:Duas vezes"]),
      [],
    );
    assert.deepStrictEqual(
      hoje(["DTSTART:20261116T090000Z", "RRULE:FREQ=WEEKLY;COUNT=3", "SUMMARY:Três vezes"]),
      [{ hora: "10:00", titulo: "Três vezes" }],
    );
    assert.deepStrictEqual(
      hoje([
        "DTSTART:20261120T090000Z",
        "RRULE:FREQ=DAILY;UNTIL=20261129T235959Z",
        "SUMMARY:Até domingo",
      ]),
      [],
    );
  });

  it("skips an EXDATE and cancelled events", () => {
    assert.deepStrictEqual(
      hoje(
        [
          "DTSTART;TZID=Europe/Madrid:20261125T080000",
          "RRULE:FREQ=DAILY",
          "EXDATE;TZID=Europe/Madrid:20261129T080000,20261130T080000",
          "SUMMARY:Ginásio",
        ],
        ["DTSTART:20261130T120000Z", "STATUS:CANCELLED", "SUMMARY:Cancelado"],
        ["DTSTART:20261128T120000Z", "RRULE:FREQ=DAILY", "SUMMARY:Almoço"],
      ),
      [{ hora: "13:00", titulo: "Almoço" }],
    );
  });

  it("ignores rules it does not read instead of guessing", () => {
    assert.deepStrictEqual(
      hoje(["DTSTART:20261030T090000Z", "RRULE:FREQ=MONTHLY", "SUMMARY:Mensal"]),
      [],
    );
  });
});
