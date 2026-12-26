import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { expect, it } from "vite-plus/test";

import { comHoraCerta, fusoDaPessoa, horaGravada, lerHora } from "./hora.ts";

const lisboa = DateTime.zoneMakeNamedUnsafe("Europe/Lisbon");
const instante = (texto: string) =>
  Option.getOrNull(Option.map(lerHora(texto, lisboa), DateTime.formatIso));

it("reads a date with no offset in the person's time zone, in summer and in winter", () => {
  expect(instante("2027-07-01T09:00")).toBe("2027-07-01T08:00:00.000Z");
  expect(instante("2027-01-01T09:00:00")).toBe("2027-01-01T09:00:00.000Z");
  expect(instante("2027-07-01T09:00:00Z")).toBe("2027-07-01T09:00:00.000Z");
  expect(instante("2027-07-01T09:00+01:00")).toBe("2027-07-01T08:00:00.000Z");
  expect(["amanhã às 9", "2027-02-30T09:00", "2027-07-01"].map(instante)).toEqual([
    null,
    null,
    null,
  ]);
});

it("saves the instant and says it back as the person's clock shows it", () => {
  const guardado = comHoraCerta({ type: "once", runAt: "2027-07-01T09:00" }, lisboa);
  expect(Option.getOrNull(guardado)).toEqual({
    type: "once",
    runAt: "2027-07-01T09:00:00.000+01:00",
  });
  const as9 = (dizer: boolean, zona = lisboa) =>
    horaGravada("2027-07-01T08:00:00.000Z", { zona, dizer });
  expect(as9(false)).toBe("quinta-feira, 1 de julho de 2027 às 09:00");
  expect(as9(true)).toBe("quinta-feira, 1 de julho de 2027 às 09:00, hora de Lisboa");
  expect(as9(true, DateTime.zoneMakeNamedUnsafe("America/New_York"))).toBe(
    "quinta-feira, 1 de julho de 2027 às 04:00, hora de Nova Iorque",
  );
});

it("the person's clock is the app's, then the quiet hours', then the computer's, said aloud", () => {
  const antes = process.env.TZ;
  process.env.TZ = "UTC";
  try {
    const fuso = (daApp: string | null, doSilencio: string | null) => {
      const lido = fusoDaPessoa({
        jocaRoutineTimeZone: daApp,
        jocaPerson:
          doSilencio === null
            ? {}
            : {
                jocaQuietTimeZone: {
                  value: JSON.stringify(doSilencio),
                  revision: 1,
                  updatedAt: "2026-11-30T12:00:00.000Z",
                },
              },
      });
      return [DateTime.zoneToString(lido.zona), lido.dizer];
    };
    expect(fuso("Europe/Lisbon", "Asia/Tokyo")).toEqual(["Europe/Lisbon", true]);
    expect(fuso(null, "Asia/Tokyo")).toEqual(["Asia/Tokyo", true]);
    expect(fuso("UTC", null)).toEqual(["UTC", false]);
    expect(fuso(null, null)).toEqual(["UTC", true]);
  } finally {
    process.env.TZ = antes;
  }
});
