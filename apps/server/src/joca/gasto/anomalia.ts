import type {
  JocaRoutineSpikeMetric,
  JocaRoutineSpikeReason,
  ScheduledTask,
} from "@t3tools/contracts";

const MULTIPLIER = 3;
const MIN_BASELINE_DAYS = 3;
const MIN_COST_EXCESS_CENTS = 50;
const MIN_TOKEN_EXCESS = 20_000;
const DAILY_LIMIT_CENTS = 500;
const MIN_RUNS_PER_HOUR = 20;
/** For a routine without a schedule, which is asked about from its first day. */
const HOURLY_LIMIT_RUNS = 60;
const HOUR_MS = 60 * 60 * 1000;

export interface RoutineDay {
  readonly costCents: number;
  /** Cache reads left out: a long chat reads the same text again on every step. */
  readonly tokens: number;
}

export interface RoutineAnomaly {
  readonly reason: JocaRoutineSpikeReason;
  readonly metric: JocaRoutineSpikeMetric;
  readonly observedValue: number;
  readonly baselineValue: number;
}

/** The highest value of each metric that stopped the routine before the person turned it back on. */
export type AcceptedLevels = Readonly<Partial<Record<JocaRoutineSpikeMetric, number>>>;

/** Null when the schedule says nothing about how often: a webhook runs when it is called. */
export const expectedRunsPerHour = (schedule: ScheduledTask["schedule"]): number | null =>
  schedule.type === "webhook"
    ? null
    : schedule.type === "interval"
      ? Math.max(1, HOUR_MS / schedule.everyMs)
      : 1;

const average = (values: ReadonlyArray<number>) =>
  Math.trunc(values.reduce((sum, value) => sum + value, 0) / values.length);

/** Whether a routine is doing much more than it should. An accepted level counts as its usual one. */
export function evaluateRoutineAnomaly(input: {
  readonly today: RoutineDay;
  /** The days before today on which it ran. */
  readonly priorDays: ReadonlyArray<RoutineDay>;
  readonly runsInLastHour: number;
  readonly expectedPerHour: number | null;
  readonly accepted: AcceptedLevels;
}): RoutineAnomaly | null {
  const { today, priorDays, runsInLastHour, expectedPerHour, accepted } = input;

  const aboveUsual = (
    metric: "cost_minor" | "tokens",
    observedValue: number,
    before: ReadonlyArray<number>,
    minExcess: number,
  ): RoutineAnomaly | null => {
    if (before.length < MIN_BASELINE_DAYS) return null;
    const usual = average(before);
    const baselineValue = Math.max(usual, accepted[metric] ?? 0);
    return usual > 0 &&
      observedValue > baselineValue * MULTIPLIER &&
      observedValue - baselineValue >= minExcess
      ? { reason: "usual", metric, observedValue, baselineValue }
      : null;
  };

  const usual =
    aboveUsual(
      "cost_minor",
      today.costCents,
      priorDays.map((day) => day.costCents),
      MIN_COST_EXCESS_CENTS,
    ) ??
    aboveUsual(
      "tokens",
      today.tokens,
      priorDays.map((day) => day.tokens),
      MIN_TOKEN_EXCESS,
    );
  if (usual !== null) return usual;

  // Accepting an amount above the limit allows one more limit on top of it, not any amount.
  const withAccepted = (limit: number, level = 0) => (level < limit ? limit : level + limit);
  const dailyLimit = withAccepted(DAILY_LIMIT_CENTS, accepted.cost_minor);
  if (today.costCents >= dailyLimit) {
    return {
      reason: "daily-limit",
      metric: "cost_minor",
      observedValue: today.costCents,
      baselineValue: dailyLimit,
    };
  }

  if (expectedPerHour === null) {
    const hourlyLimit = withAccepted(HOURLY_LIMIT_RUNS, accepted.calls);
    if (runsInLastHour > hourlyLimit) {
      return {
        reason: "hourly-limit",
        metric: "calls",
        observedValue: runsInLastHour,
        baselineValue: hourlyLimit,
      };
    }
  } else {
    const expected = Math.max(expectedPerHour, accepted.calls ?? 0);
    if (runsInLastHour >= MIN_RUNS_PER_HOUR && runsInLastHour > expected * MULTIPLIER) {
      return {
        reason: "schedule",
        metric: "calls",
        observedValue: runsInLastHour,
        baselineValue: Math.ceil(expected),
      };
    }
  }
  return null;
}
