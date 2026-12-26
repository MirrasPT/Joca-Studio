import type { JocaActivityLive, JocaLogEntry } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  agruparPorDia,
  podeParar,
  rotuloDaOrigem,
  rotuloDoResultado,
  rotuloDoTrabalhador,
} from "./logica";

const entrada = (id: string, at: string) =>
  ({
    id,
    at,
    origin: { type: "system" },
    kind: "command",
    result: "ok",
  }) as unknown as JocaLogEntry;

describe("rotulos", () => {
  it("names the origin and only labels a plain success when it is a rule", () => {
    expect(rotuloDaOrigem({ type: "routine", routineId: null, name: "Email" })).toBe(
      "Routine «Email»",
    );
    expect(rotuloDaOrigem({ type: "watch" })).toBe("Worker watch");
    expect(rotuloDoResultado("ok")).toBeNull();
    expect(rotuloDoResultado("ok", undefined, "rule")).toBe("Allowed");
    expect(rotuloDoResultado("blocked")).toBe("Blocked");
  });
});

describe("agruparPorDia", () => {
  it("groups by the phone's day", () => {
    const lista = [
      entrada("b", "2026-12-01T00:30:00.000Z"),
      entrada("a", "2026-11-30T10:00:00.000Z"),
    ];
    expect(agruparPorDia(lista, "UTC").map((g) => g.dia)).toEqual(["2026-12-01", "2026-11-30"]);
    expect(agruparPorDia(lista, "America/New_York").map((g) => g.dia)).toEqual(["2026-11-30"]);
  });
});

describe("podeParar", () => {
  it("hides Stop once a stop was asked for that thread", () => {
    const live = { threadId: "t1" } as unknown as JocaActivityLive;
    expect(podeParar(live, new Set())).toBe(true);
    expect(podeParar(live, new Set(["t1"]))).toBe(false);
  });
});

describe("rotuloDoTrabalhador", () => {
  it("names each state of JOCA's workers", () => {
    expect(rotuloDoTrabalhador("working")).toBe("Working");
    expect(rotuloDoTrabalhador("waiting")).toBe("Waiting for you");
    expect(rotuloDoTrabalhador("done")).toBe("Finished");
    expect(rotuloDoTrabalhador("failed")).toBe("Error");
    expect(rotuloDoTrabalhador("stalled")).toBe("Stalled");
    expect(rotuloDoTrabalhador("unknown")).toBe("Unknown");
  });
});
