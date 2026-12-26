import { describe, expect, it } from "vite-plus/test";

import { evaluateRoutineAnomaly, expectedRunsPerHour } from "./anomalia.ts";

const day = (tokens: number, costCents = 0) => ({ tokens, costCents });
const quiet = {
  today: day(0),
  priorDays: [day(10_000), day(10_000), day(10_000)],
  runsInLastHour: 1,
  expectedPerHour: 1,
  accepted: {},
};

describe("evaluateRoutineAnomaly", () => {
  it("leaves heavy routines alone while they keep to their usual", () => {
    const heavy = [day(5_000_000), day(6_000_000), day(5_500_000)];
    expect(
      evaluateRoutineAnomaly({ ...quiet, today: day(9_000_000), priorDays: heavy }),
    ).toBeNull();
    // Its first days have nothing to compare with.
    expect(evaluateRoutineAnomaly({ ...quiet, today: day(9_000_000), priorDays: [] })).toBeNull();
  });

  it("does not ask again about a level the person accepted", () => {
    const today = day(50_000);
    const spike = evaluateRoutineAnomaly({ ...quiet, today });
    expect(spike).toEqual({
      reason: "usual",
      metric: "tokens",
      observedValue: 50_000,
      baselineValue: 10_000,
    });
    const accepted = { tokens: 50_000 };
    expect(evaluateRoutineAnomaly({ ...quiet, today, accepted })).toBeNull();
    expect(evaluateRoutineAnomaly({ ...quiet, today: day(200_000), accepted })).not.toBeNull();
  });

  it("measures bursts against the routine's own schedule", () => {
    const everyMinute = expectedRunsPerHour({ type: "interval", everyMs: 60_000 });
    const burst = (runsInLastHour: number, expectedPerHour: number | null) =>
      evaluateRoutineAnomaly({ ...quiet, runsInLastHour, expectedPerHour })?.reason ?? null;
    expect(burst(60, everyMinute)).toBeNull();
    expect(burst(181, everyMinute)).toBe("schedule");
    expect(burst(19, 1)).toBeNull();
    expect(burst(20, 1)).toBe("schedule");
    // Without a schedule there is nothing to compare with, from its first day on.
    expect(burst(60, null)).toBeNull();
    expect(burst(61, null)).toBe("hourly-limit");
    const accepted = { calls: 61 };
    const webhook = { ...quiet, expectedPerHour: null, accepted };
    expect(evaluateRoutineAnomaly({ ...webhook, runsInLastHour: 121 })).toBeNull();
    expect(evaluateRoutineAnomaly({ ...webhook, runsInLastHour: 122 })).not.toBeNull();
  });

  it("stops at five dollars a day whatever is usual", () => {
    const priorDays = [day(0, 400), day(0, 400), day(0, 400)];
    expect(evaluateRoutineAnomaly({ ...quiet, today: day(0, 499), priorDays })).toBeNull();
    expect(evaluateRoutineAnomaly({ ...quiet, today: day(0, 500), priorDays })?.reason).toBe(
      "daily-limit",
    );
  });
});
