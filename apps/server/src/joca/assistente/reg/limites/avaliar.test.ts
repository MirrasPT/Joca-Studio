// JOCA: REG
import { describe, expect, it } from "vite-plus/test";

import { avaliar, formatarValor, podeRetomar } from "./avaliar.ts";

const limites = { currency: "EUR", perPaymentMinor: 5000, perMonthMinor: 10_000 };

describe("payment limits", () => {
  it("refuses a card with no limits", () => {
    expect(avaliar(undefined, 0, { amountMinor: 100, currency: "EUR" })).toMatchObject({
      _tag: "Recusar",
      razao: "inactive",
    });
  });

  it("refuses another currency and anything over the per-payment limit", () => {
    expect(avaliar(limites, 0, { amountMinor: 100, currency: "USD" })).toMatchObject({
      razao: "currency",
    });
    const acima = avaliar(limites, 0, { amountMinor: 6000, currency: "EUR" });
    expect(acima).toMatchObject({ _tag: "Recusar", razao: "perPayment" });
    expect(typeof acima === "object" && acima.motivo).toContain("60,00 EUR");
  });

  it("pauses over the monthly cap and lets the rest through", () => {
    expect(avaliar(limites, 9000, { amountMinor: 2000, currency: "EUR" })).toBe("Pausar");
    expect(avaliar(limites, 8000, { amountMinor: 2000, currency: "EUR" })).toBe("Seguir");
    expect(
      podeRetomar({ ...limites, perMonthMinor: 20_000 }, 9000, {
        amountMinor: 2000,
        currency: "EUR",
      }),
    ).toBe(true);
  });

  it("formats minor units the Portuguese way", () => {
    expect(formatarValor(5000, "EUR")).toBe("50,00 EUR");
    expect(formatarValor(1205, "USD")).toBe("12,05 USD");
    expect(formatarValor(5000, "JPY")).toBe("5000 JPY");
    expect(formatarValor(1005, "KWD")).toBe("1,005 KWD");
  });
});
