// JOCA: COFRE-SRV
import { assert, describe, it } from "@effect/vitest";

import { formatarValor, paraMinor } from "./valor.ts";

describe("valor", () => {
  it("uses the currency's decimals", () => {
    assert.strictEqual(paraMinor("12.50", "EUR"), 1250);
    assert.strictEqual(paraMinor("12", "EUR"), 1200);
    assert.strictEqual(paraMinor("12.5", "EUR"), 1250);
    assert.strictEqual(paraMinor("1200", "JPY"), 1200);
    assert.isNull(paraMinor("12.5", "JPY"));
    assert.isNull(paraMinor("12.505", "EUR"));
    assert.strictEqual(paraMinor("1.234", "BHD"), 1234);
    assert.isNull(paraMinor("1", "XX1"));
    assert.isNull(paraMinor("12,50", "EUR"));
  });

  it("formats like the spending limits", () => {
    assert.strictEqual(formatarValor(1250, "EUR"), "12,50 EUR");
  });
});
