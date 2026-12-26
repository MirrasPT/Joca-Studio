import { describe, expect, it } from "vite-plus/test";

import { jocaTextoParaFalar } from "./jocaPronuncia.ts";

describe("jocaTextoParaFalar", () => {
  it("says hours, money, versions and dates in words", () => {
    expect(jocaTextoParaFalar("Às 2h, 16:30 e 1h05")).toBe(
      "Às duas horas, dezasseis e trinta e uma e cinco.",
    );
    expect(jocaTextoParaFalar("€ 0,50 e €24,5")).toBe("50 cêntimos e 24,50 €.");
    expect(jocaTextoParaFalar("v2.1.1 de 1.250 em 23/12/2026!")).toBe(
      "v 2 ponto 1 ponto 1 de 1.250 em 23 de dezembro de 2026!",
    );
  });

  it("keeps the value of decimals with a zero, of tens of cents and of one dollar", () => {
    expect(jocaTextoParaFalar("50,05% de 3,07")).toBe("50 vírgula 0 5 por cento de 3 vírgula 0 7.");
    expect(jocaTextoParaFalar("€0,5 e 0,5 €")).toBe("50 cêntimos e 50 cêntimos.");
    expect(jocaTextoParaFalar("$1 ou $5")).toBe("1 dólar ou 5 dólares.");
  });

  it("spells tech names, and the person's own list wins", () => {
    expect(jocaTextoParaFalar("O GitHub e a API, não a ui.")).toBe(
      "O guit âb e a á pê i, não a ui.",
    );
    expect(jocaTextoParaFalar("o github", [{ escrita: "GitHub", dita: "guite" }])).toBe("o guite.");
  });
});
