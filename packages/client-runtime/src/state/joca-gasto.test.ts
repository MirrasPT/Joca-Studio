import { JocaBudgetSetInput, type JocaMonthlyBudgetState } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { JOCA_AREA_TEXTS } from "../joca/textos/registo.ts";
import {
  formatMinorToMajorInput,
  outsideTheCap,
  parseMajorToMinorUnits,
  spendDateRange,
} from "./joca-gasto.ts";

const isBudgetSetInput = Schema.is(JocaBudgetSetInput);

describe("joca-gasto client-runtime helpers", () => {
  it("parses decimal currency inputs into exact integer minor units without float errors", () => {
    expect(parseMajorToMinorUnits("0")).toBe(0);
    expect(parseMajorToMinorUnits("0,01")).toBe(1);
    expect(parseMajorToMinorUnits("0.01")).toBe(1);
    expect(parseMajorToMinorUnits("19.99")).toBe(1999);
    expect(parseMajorToMinorUnits("19,99")).toBe(1999);
    expect(parseMajorToMinorUnits("12,5")).toBe(1250);
    expect(parseMajorToMinorUnits("100")).toBe(10_000);
    expect(parseMajorToMinorUnits("-5")).toBeNull();
    expect(parseMajorToMinorUnits("1.234")).toBeNull();
    expect(parseMajorToMinorUnits("abc")).toBeNull();
    expect(parseMajorToMinorUnits("")).toBeNull();
  });

  it("formats minor units back to input strings cleanly", () => {
    expect(formatMinorToMajorInput(0, "pt-PT")).toBe("0,00");
    expect(formatMinorToMajorInput(1999, "pt-PT")).toBe("19,99");
    expect(formatMinorToMajorInput(1999, "en-US")).toBe("19.99");
  });

  it("computes day and month date ranges in a given time zone", () => {
    const fixed = DateTime.makeUnsafe("2026-12-23T12:00:00.000Z");
    expect(spendDateRange("day", fixed, "UTC")).toEqual({
      from: "2026-12-10",
      to: "2026-12-23",
    });
    expect(spendDateRange("month", fixed, "UTC")).toEqual({
      from: "2026-07-01",
      to: "2026-12-23",
    });
  });

  it("only takes a cap in a currency the services charge in, and says what it leaves out", () => {
    const accepts = (currency: string) =>
      isBudgetSetInput({
        budget: { currency, minorUnits: 500, action: "stop" },
        baseRevision: 0,
      });
    expect(accepts("USD")).toBe(true);
    expect(accepts("EUR")).toBe(false);
    const state = { currentMonthUnknownCostRecords: 0, currentMonthOtherCurrencies: [] };
    expect(outsideTheCap(state as unknown as JocaMonthlyBudgetState)).toBeNull();
    expect(
      outsideTheCap(
        {
          currentMonthUnknownCostRecords: 2,
          currentMonthOtherCurrencies: [{ currency: "EUR", minorUnits: 120 }],
        } as unknown as JocaMonthlyBudgetState,
        "pt-PT",
      ),
    ).toEqual({ amounts: ["1,20 €"], unknown: 2 });
  });

  it("registers gasto translations without conflicting with other areas", () => {
    expect(JOCA_AREA_TEXTS.exatas["Costs nothing"]).toBe("Não gasta nada");
    expect(JOCA_AREA_TEXTS.exatas["Unknown cost"]).toBe("Não sei quanto custou");
    expect(JOCA_AREA_TEXTS.exatas["From your plan"]).toBe("Do teu plano");
    expect(JOCA_AREA_TEXTS.exatas["Paid separately"]).toBe("Pago à parte");
  });
});
