import type { JocaActivityLive, JocaLogEntry } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  agruparPorDia,
  juntarEntradas,
  podeParar,
  rotuloDaAcao,
  rotuloDaOrigem,
  rotuloDoResultado,
  rotuloDoTrabalhador,
} from "./logica";

const entrada = (id: string, at: string, over: Partial<Record<keyof JocaLogEntry, unknown>> = {}) =>
  ({
    id,
    at,
    origin: { type: "system" },
    kind: "command",
    action: "git status",
    actionKind: null,
    result: "ok",
    ...over,
  }) as unknown as JocaLogEntry;

describe("rotuloDaOrigem", () => {
  it("names where each entry came from", () => {
    expect(rotuloDaOrigem({ type: "chat", threadId: "t" as never, title: "Faturas" })).toBe(
      "From chat «Faturas»",
    );
    expect(rotuloDaOrigem({ type: "routine", routineId: null, name: "Email" })).toBe(
      "Routine «Email»",
    );
    expect(rotuloDaOrigem({ type: "chat", threadId: "t" as never, title: "" })).toBe("From a chat");
    expect(rotuloDaOrigem({ type: "watch" })).toBe("Worker watch");
    expect(rotuloDaOrigem({ type: "owner" })).toBe("You");
  });
});

describe("rotuloDaAcao", () => {
  it.each([
    ["file", "alterou src/a.ts", "Changed src/a.ts"],
    ["file", "changed src/a.ts", "Changed src/a.ts"],
    ["search", "pesquisou: comboios", "Searched comboios"],
    ["secret", "pediu um segredo («Gmail»)", "Asked you for the secret «Gmail»"],
    ["turn", "turno do JOCA", "Finished its work"],
    ["tool", 'mcp__shop__list_orders: {"page":1,"note":"a', "Used list orders"],
    ["tool", "t3_thread_list", "Used thread list"],
    ["payment", "pagar 12,00 € em loja.test", "Pay 12,00 € at loja.test"],
    ["command", "git push: {a}", "git push: {a}"],
  ] as const)("says a %s entry in plain words: %s", (kind, action, texto) => {
    expect(rotuloDaAcao({ kind, action })).toBe(texto);
  });
});

describe("rotuloDoResultado", () => {
  it("only says «Allowed» for a rule, and nothing for an ordinary success", () => {
    expect(rotuloDoResultado("ok")).toBeNull();
    expect(rotuloDoResultado("ok", undefined, "rule")).toBe("Allowed");
    expect(rotuloDoResultado("blocked")).toBe("Blocked");
    expect(rotuloDoResultado("asked")).toBe("Asked you");
  });
});

describe("agruparPorDia", () => {
  it("groups by the viewer's day, not the UTC day of the log file", () => {
    const lista = [
      entrada("c", "2026-12-01T00:30:00.000Z"),
      entrada("b", "2026-11-30T23:30:00.000Z"),
      entrada("a", "2026-11-30T10:00:00.000Z"),
    ];
    expect(agruparPorDia(lista, "UTC").map((g) => [g.dia, g.entries.map((e) => e.id)])).toEqual([
      ["2026-12-01", ["c"]],
      ["2026-11-30", ["b", "a"]],
    ]);
    expect(
      agruparPorDia(lista, "America/New_York").map((g) => [g.dia, g.entries.map((e) => e.id)]),
    ).toEqual([["2026-11-30", ["c", "b", "a"]]]);
  });
});

describe("juntarEntradas", () => {
  it("adds older history after the live list without repeating entries", () => {
    const aoVivo = [
      entrada("b", "2026-11-30T11:00:00.000Z"),
      entrada("a", "2026-11-30T10:00:00.000Z"),
    ];
    const anteriores = [
      entrada("a", "2026-11-30T10:00:00.000Z"),
      entrada("z", "2026-11-29T10:00:00.000Z"),
    ];
    expect(juntarEntradas(aoVivo, anteriores).map((e) => e.id)).toEqual(["b", "a", "z"]);
  });
});

describe("podeParar", () => {
  it("hides Stop once a stop was asked for that thread", () => {
    const live = { threadId: "t1", state: "working" } as unknown as JocaActivityLive;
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
