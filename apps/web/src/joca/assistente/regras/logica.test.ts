import type { JocaRoutineSpend } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { formatarValor, minorParaTexto, resumoDoGasto, textoParaMinor } from "./logica";

describe("textoParaMinor e minorParaTexto", () => {
  it("reads amounts with a comma or a dot and writes them back with a comma", () => {
    expect(textoParaMinor("12,50")).toBe(1250);
    expect(textoParaMinor(" 12.5 ")).toBe(1250);
    expect(textoParaMinor("100")).toBe(10_000);
    expect(textoParaMinor("1000", "JPY")).toBe(1000);
    for (const invalido of ["", "0", "-5", "12,505", "1.234,50", "abc", "12,5,0"]) {
      expect(textoParaMinor(invalido)).toBeNull();
    }
    expect(minorParaTexto(1250, "EUR")).toBe("12,50");
    expect(minorParaTexto(5, "EUR")).toBe("0,05");
    expect(minorParaTexto(1000, "JPY")).toBe("1000");
    expect(formatarValor(5000, "EUR")).toBe("50,00 EUR");
  });
});

describe("resumoDoGasto", () => {
  const gasto = (over: Partial<JocaRoutineSpend>): JocaRoutineSpend =>
    ({
      routineId: "r",
      name: "Email",
      runs: 3,
      decisionCalls: 2,
      jocaTurns: 1,
      inputTokens: null,
      outputTokens: null,
      ...over,
    }) as JocaRoutineSpend;
  it("adds the tokens it knows and says unknown when it knows none", () => {
    expect(resumoDoGasto(gasto({}), undefined, "en")).toBe(
      "30 days: 3 runs · 2 decision-model calls · 1 assistant turns · Tokens: unknown",
    );
    expect(resumoDoGasto(gasto({ inputTokens: 1200, outputTokens: 300 }), undefined, "en")).toBe(
      "30 days: 3 runs · 2 decision-model calls · 1 assistant turns · 1,500 tokens",
    );
  });
});
