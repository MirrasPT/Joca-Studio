// JOCA: ROT
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { avisoCalado, emSilencio, fusoAGuardar } from "./jocaSilencio.ts";

const em = (iso: string) => DateTime.toDateUtc(DateTime.makeUnsafe(iso));

const noite = { start: "23:00", end: "08:00" };

describe("emSilencio", () => {
  it("covers a window that crosses midnight", () => {
    expect(emSilencio(em("2026-11-30T23:30:00Z"), noite, "UTC")).toBe(true);
    expect(emSilencio(em("2026-11-30T02:00:00Z"), noite, "UTC")).toBe(true);
    expect(emSilencio(em("2026-11-30T07:59:00Z"), noite, "UTC")).toBe(true);
    expect(emSilencio(em("2026-11-30T08:00:00Z"), noite, "UTC")).toBe(false);
    expect(emSilencio(em("2026-11-30T12:00:00Z"), noite, "UTC")).toBe(false);
  });

  it("reads the hour in the server's zone and handles a same-day window", () => {
    // Madrid is UTC+1 in November, so 22:30 UTC is 23:30 there.
    expect(emSilencio(em("2026-11-30T22:30:00Z"), noite, "Europe/Madrid")).toBe(true);
    expect(emSilencio(em("2026-11-30T22:30:00Z"), noite, "UTC")).toBe(false);
    expect(emSilencio(em("2026-11-30T13:00:00Z"), { start: "12:00", end: "14:00" }, "UTC")).toBe(
      true,
    );
  });

  it("is never quiet without a window", () => {
    expect(emSilencio(em("2026-11-30T02:00:00Z"), null, "UTC")).toBe(false);
  });
});

describe("avisoCalado", () => {
  const preferencias = {
    jocaQuietHours: noite,
    jocaQuietTimeZone: "Europe/Madrid",
    jocaQuietExceptions: ["alarm", "payment"],
    jocaMutedProjects: ["calado"],
    jocaMutedAssistants: ["mudo"],
  } as const;
  // 23:30 for the person, still 22:30 where the server runs.
  const noSilencio = em("2026-11-30T22:30:00Z");
  const deDia = em("2026-11-30T12:00:00Z");

  it.each([
    [{ kind: "done" }, noSilencio, true],
    [{ kind: "needsYou" }, noSilencio, true],
    [{ kind: "needsYou", payment: true }, noSilencio, false],
    [{ kind: "alarm" }, noSilencio, false],
    [{ kind: "done" }, deDia, false],
    // Muting takes only the news that a work finished.
    [{ kind: "done", projectId: "calado" }, deDia, true],
    [{ kind: "done", source: "routine", assistantId: "mudo" }, deDia, true],
    [{ kind: "needsYou", projectId: "calado" }, deDia, false],
    [{ kind: "needsYou", payment: true, assistantId: "mudo" }, deDia, false],
    [{ kind: "done", source: "payment", assistantId: "mudo" }, deDia, false],
    [{ kind: "done", source: "spend", assistantId: "mudo" }, deDia, false],
    [{ kind: "done", source: "rule", projectId: "calado" }, deDia, false],
    [{ kind: "alarm", assistantId: "mudo" }, deDia, false],
    [{ kind: "done", projectId: "outro" }, deDia, false],
  ] as const)("%o at %s -> %s", (aviso, agora, calado) => {
    expect(avisoCalado(aviso, preferencias, agora, "UTC")).toBe(calado);
  });

  it.each([
    ["payment", { kind: "needsYou", payment: true }],
    ["needsYou", { kind: "needsYou" }],
    ["alarm", { kind: "alarm" }],
  ] as const)("silences %s, and only that, with its box off", (caixa, aviso) => {
    const semEla = {
      ...preferencias,
      jocaQuietExceptions: (["alarm", "needsYou", "payment"] as const).filter(
        (outra) => outra !== caixa,
      ),
    };
    expect(avisoCalado(aviso, semEla, noSilencio, "UTC")).toBe(true);
    for (const outro of [
      { kind: "needsYou", payment: true },
      { kind: "needsYou" },
      { kind: "alarm" },
    ] as const) {
      const oMesmo = outro.kind === aviso.kind && "payment" in outro === "payment" in aviso;
      if (!oMesmo) expect(avisoCalado(outro, semEla, noSilencio, "UTC")).toBe(false);
    }
  });

  it("moves the zone to where the person is, once there are hours to keep", () => {
    expect(fusoAGuardar(preferencias, "Asia/Tokyo")).toBe("Asia/Tokyo");
    expect(fusoAGuardar(preferencias, "Europe/Madrid")).toBeNull();
    expect(fusoAGuardar({ ...preferencias, jocaQuietHours: null }, "Asia/Tokyo")).toBeNull();
  });

  it("falls back to the server's zone when it does not know the person's", () => {
    const estranho = { ...preferencias, jocaQuietTimeZone: "Nowhere/Land" };
    expect(avisoCalado({ kind: "done" }, estranho, noSilencio, "UTC")).toBe(false);
  });
});
