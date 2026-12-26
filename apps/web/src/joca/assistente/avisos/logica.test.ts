import type { JocaNotice, JocaNoticesSnapshot, JocaRoutineSummary } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  contarPorVer,
  descreverHorario,
  etiquetaDoBloqueio,
  proximasCorridas,
  resultadoDoTeste,
  separarRotinas,
} from "./logica";

const aviso = (over: Partial<Record<keyof JocaNotice, unknown>>): JocaNotice =>
  ({
    id: "a",
    kind: "done",
    status: "open",
    title: "Feito",
    body: "",
    createdAt: "2026-11-30T10:00:00.000Z",
    urgent: false,
    quiet: false,
    source: { type: "routine" },
    ...over,
  }) as unknown as JocaNotice;

const snapshot = (notices: ReadonlyArray<JocaNotice>, openCount = notices.length) =>
  ({ notices, openCount }) as unknown as JocaNoticesSnapshot;

const rotina = (over: Partial<Record<keyof JocaRoutineSummary, unknown>>): JocaRoutineSummary =>
  ({
    id: "r",
    name: "Rotina",
    enabled: true,
    preset: null,
    check: "always",
    schedule: { type: "interval", everyMs: 600_000 },
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: "never",
    lastOutcome: null,
    blocked: null,
    threadId: null,
    ...over,
  }) as unknown as JocaRoutineSummary;

describe("contarPorVer", () => {
  it("counts what the server says is open, even past the 100 it sends", () => {
    expect(contarPorVer(null)).toBe(0);
    expect(contarPorVer(snapshot([aviso({})], 130))).toBe(130);
  });
});

describe("descreverHorario", () => {
  it("describes each schedule in pt-PT with 24-hour times", () => {
    const r = undefined;
    expect(descreverHorario({ type: "interval", everyMs: 3_600_000 }, "UTC", r, "pt-PT")).toBe(
      "Every 60 min",
    );
    expect(descreverHorario({ type: "fixed_time", timeOfDay: "08:30" }, "UTC", r, "pt-PT")).toBe(
      "Every day at 08:30",
    );
    expect(
      descreverHorario(
        { type: "fixed_time", timeOfDay: "18:00", weekdays: [3, 1] },
        "Europe/Lisbon",
        r,
        "pt-PT",
      ),
    ).toBe("segunda, quarta at 18:00");
    expect(
      descreverHorario(
        { type: "once", runAt: "2026-12-01T09:15:00.000Z" } as never,
        "Europe/Lisbon",
        r,
        "pt-PT",
      ),
    ).toBe("Once, 01/12/26, 09:15");
  });
});

describe("proximasCorridas", () => {
  it("lists enabled routines with a next run, soonest first", () => {
    const lista = [
      rotina({ id: "tarde", nextRunAt: "2026-11-30T18:00:00.000Z" }),
      rotina({ id: "desligada", enabled: false, nextRunAt: "2026-11-30T09:00:00.000Z" }),
      rotina({ id: "cedo", nextRunAt: "2026-11-30T10:00:00.000Z" }),
      rotina({ id: "sem" }),
    ];
    expect(proximasCorridas(lista).map((r) => r.id)).toEqual(["cedo", "tarde"]);
  });
});

describe("etiquetaDoBloqueio", () => {
  it("explains each block and stays quiet without one", () => {
    expect(etiquetaDoBloqueio(null)).toBeNull();
    expect(etiquetaDoBloqueio("missing-credential")).toBe("Missing credential");
  });
});

describe("separarRotinas", () => {
  it("puts the made routines still off apart, ready to turn on", () => {
    const { prontas, outras } = separarRotinas([
      rotina({ id: "a", preset: "email", enabled: false }),
      rotina({ id: "b", preset: "morning", enabled: true }),
      rotina({ id: "c", preset: null, enabled: false }),
    ]);
    expect(prontas.map((r) => r.id)).toEqual(["a"]);
    expect(outras.map((r) => r.id)).toEqual(["b", "c"]);
  });
});

describe("resultadoDoTeste", () => {
  const com = (at: string, summary: string, layer = "check") =>
    rotina({ lastOutcome: { at, layer, summary } });
  const antes = com("2026-12-03T10:00:00.000Z", "nada novo");
  const agora = "2026-12-03T11:00:00.000Z";

  it("tells news from nothing new", () => {
    expect(resultadoDoTeste(antes, com(agora, "aviso ao dono", "decision")).estado).toBe("fired");
    expect(resultadoDoTeste(antes, com(agora, "turno do JOCA", "joca")).estado).toBe("fired");
    expect(resultadoDoTeste(antes, com(agora, "nada novo")).estado).toBe("nothing");
    expect(resultadoDoTeste(antes, com(agora, "nada a dizer", "decision")).estado).toBe("nothing");
    expect(
      resultadoDoTeste(antes, com(agora, "0 de 4 emails precisam de ti", "decision")).estado,
    ).toBe("nothing");
  });

  it("names failures and skips, with the server's summary", () => {
    expect(resultadoDoTeste(antes, com(agora, "falhou: sem rede"))).toEqual({
      estado: "failed",
      resumo: "falhou: sem rede",
    });
    expect(resultadoDoTeste(antes, com(agora, "falta a credencial")).estado).toBe("failed");
    expect(resultadoDoTeste(antes, com(agora, "limite por hora")).estado).toBe("skipped");
  });

  it("says when the run left no new result", () => {
    expect(resultadoDoTeste(antes, antes)).toEqual({ estado: "noResult", resumo: null });
    expect(resultadoDoTeste(antes, undefined).estado).toBe("noResult");
  });
});
