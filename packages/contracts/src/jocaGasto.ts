import * as Schema from "effect/Schema";

import {
  AssistantId,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  RunId,
  ScheduledTaskId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

export const JocaSpendFeature = Schema.Literals([
  "assistant",
  "routine",
  "bot",
  "chat",
  "cleanup",
  "translator",
  "screen",
  "decision",
  "speech",
  "live",
  "texts",
  "memory",
  "themes",
  "other",
]);
export type JocaSpendFeature = typeof JocaSpendFeature.Type;

/** `unsure`: nobody said whether the account is a plan or a key. Shown as use, never as money. */
export const JocaSpendBilling = Schema.Literals(["plan", "paid", "free", "unsure"]);
export type JocaSpendBilling = typeof JocaSpendBilling.Type;

export const JocaSpendCostStatus = Schema.Literals(["known", "free", "unknown", "plan"]);
export type JocaSpendCostStatus = typeof JocaSpendCostStatus.Type;

export const JocaSpendCostSource = Schema.Literals([
  "provider",
  "table",
  "estimate",
  "free",
  "plan",
  "unknown",
]);
export type JocaSpendCostSource = typeof JocaSpendCostSource.Type;

export const JocaBudgetAction = Schema.Literals(["fallback", "stop"]);
export type JocaBudgetAction = typeof JocaBudgetAction.Type;

export const JocaSpendGroupBy = Schema.Literals([
  "day",
  "month",
  "assistant",
  "routine",
  "feature",
  "model",
]);
export type JocaSpendGroupBy = typeof JocaSpendGroupBy.Type;

export const JocaSpendDay = TrimmedNonEmptyString.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/));
export type JocaSpendDay = typeof JocaSpendDay.Type;

export const JocaSpendCurrency = TrimmedNonEmptyString.check(Schema.isPattern(/^[A-Za-z]{3}$/));
export type JocaSpendCurrency = typeof JocaSpendCurrency.Type;

/** The paid services charge in these, so a cap in any other currency would never stop anything. */
export const JocaBudgetCurrency = Schema.Literal("USD");
export type JocaBudgetCurrency = typeof JocaBudgetCurrency.Type;

/** The monthly cap as it follows the person: every machine applies the same one. */
export const JocaMonthlyBudget = Schema.Struct({
  currency: JocaBudgetCurrency,
  minorUnits: NonNegativeInt,
  action: JocaBudgetAction,
  /** Where the person was when they set it: it decides when a month starts, on every machine. */
  timeZone: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
});
export type JocaMonthlyBudget = typeof JocaMonthlyBudget.Type;

/** `inputTokens` counts everything read: `cachedInputTokens` and `audioInputTokens` are parts of it. */
export const JocaSpendUnits = Schema.Struct({
  inputTokens: Schema.optionalKey(NonNegativeInt),
  outputTokens: Schema.optionalKey(NonNegativeInt),
  cachedInputTokens: Schema.optionalKey(NonNegativeInt),
  audioInputTokens: Schema.optionalKey(NonNegativeInt),
  images: Schema.optionalKey(NonNegativeInt),
  durationMs: Schema.optionalKey(NonNegativeInt),
  /** Text read aloud. */
  characters: Schema.optionalKey(NonNegativeInt),
  calls: Schema.optionalKey(PositiveInt),
});
export type JocaSpendUnits = typeof JocaSpendUnits.Type;

export const JocaUsageRecordInput = Schema.Struct({
  usageId: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  feature: JocaSpendFeature,
  billing: JocaSpendBilling,
  provider: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  model: TrimmedNonEmptyString.check(Schema.isMaxLength(160)),
  occurredAt: Schema.optionalKey(IsoDateTime),
  assistantId: Schema.optionalKey(AssistantId),
  assistantName: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
  routineId: Schema.optionalKey(ScheduledTaskId),
  routineName: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
  threadId: Schema.optionalKey(ThreadId),
  units: JocaSpendUnits,
  /** What the provider says it cost, in millionths of `currency`. Left out: priced from the table, or unknown. */
  amountMicros: Schema.optionalKey(NonNegativeInt),
  currency: Schema.optionalKey(JocaSpendCurrency),
  /** The amount comes from list prices, not from the provider's bill. */
  estimated: Schema.optionalKey(Schema.Boolean),
  /** The routine's own run this belongs to, with its helpers and bots. */
  runId: Schema.optionalKey(RunId),
  /** Still running: a later report of the same use replaces these numbers. */
  provisional: Schema.optionalKey(Schema.Boolean),
});
export type JocaUsageRecordInput = typeof JocaUsageRecordInput.Type;

export const JocaUsageRecordedEvent = Schema.Struct({
  type: Schema.Literal("joca.usage.recorded"),
  usageId: TrimmedNonEmptyString,
  feature: JocaSpendFeature,
  billing: JocaSpendBilling,
  costStatus: JocaSpendCostStatus,
  assistantId: Schema.optionalKey(AssistantId),
  routineId: Schema.optionalKey(ScheduledTaskId),
  threadId: Schema.optionalKey(ThreadId),
  provider: TrimmedNonEmptyString,
  model: TrimmedNonEmptyString,
  occurredAt: IsoDateTime,
  units: JocaSpendUnits,
  amountMinor: Schema.optionalKey(NonNegativeInt),
  currency: Schema.optionalKey(JocaSpendCurrency),
});
export type JocaUsageRecordedEvent = typeof JocaUsageRecordedEvent.Type;

export const JocaBudgetReachedEvent = Schema.Struct({
  type: Schema.Literal("joca.budget.reached"),
  period: TrimmedNonEmptyString,
  scope: Schema.Literal("monthly-paid"),
  limitRef: TrimmedNonEmptyString,
  currency: JocaSpendCurrency,
  limitMinorUnits: NonNegativeInt,
  spentMinorUnits: NonNegativeInt,
  action: JocaBudgetAction,
  occurredAt: IsoDateTime,
});
export type JocaBudgetReachedEvent = typeof JocaBudgetReachedEvent.Type;

export const JocaSpendEvent = Schema.Union([JocaUsageRecordedEvent, JocaBudgetReachedEvent]);
export type JocaSpendEvent = typeof JocaSpendEvent.Type;

export const JocaCurrencyAmount = Schema.Struct({
  currency: JocaSpendCurrency,
  minorUnits: NonNegativeInt,
});
export type JocaCurrencyAmount = typeof JocaCurrencyAmount.Type;

/** Plan usage is always measured in activity and tokens, never in money. */
export const JocaPlanUsageTotals = Schema.Struct({
  records: NonNegativeInt,
  inputTokens: NonNegativeInt,
  outputTokens: NonNegativeInt,
  cachedInputTokens: NonNegativeInt,
  images: NonNegativeInt,
  durationMs: NonNegativeInt,
  unknownTokenRecords: NonNegativeInt,
  /** Uses of an account that may be a plan or may be a key. */
  unsureRecords: NonNegativeInt,
});
export type JocaPlanUsageTotals = typeof JocaPlanUsageTotals.Type;

/** Separately paid usage keeps integer minor units per currency and counts unknown costs apart. */
export const JocaPaidUsageTotals = Schema.Struct({
  records: NonNegativeInt,
  byCurrency: Schema.Array(JocaCurrencyAmount),
  unknownCostRecords: NonNegativeInt,
  estimatedCostRecords: NonNegativeInt,
  inputTokens: NonNegativeInt,
  outputTokens: NonNegativeInt,
  images: NonNegativeInt,
  durationMs: NonNegativeInt,
});
export type JocaPaidUsageTotals = typeof JocaPaidUsageTotals.Type;

/** Local / zero-cost usage, kept distinct from unknown paid costs. */
export const JocaFreeUsageTotals = Schema.Struct({
  records: NonNegativeInt,
  inputTokens: NonNegativeInt,
  outputTokens: NonNegativeInt,
  images: NonNegativeInt,
  durationMs: NonNegativeInt,
});
export type JocaFreeUsageTotals = typeof JocaFreeUsageTotals.Type;

export const JocaSpendBucket = Schema.Struct({
  key: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  deleted: Schema.optionalKey(Schema.Boolean),
  plan: JocaPlanUsageTotals,
  paid: JocaPaidUsageTotals,
  free: JocaFreeUsageTotals,
});
export type JocaSpendBucket = typeof JocaSpendBucket.Type;

export const JocaMonthlyBudgetState = Schema.Struct({
  currency: Schema.NullOr(JocaSpendCurrency),
  minorUnits: Schema.NullOr(NonNegativeInt),
  action: JocaBudgetAction,
  revision: NonNegativeInt,
  updatedAt: Schema.NullOr(IsoDateTime),
  currentMonthPeriod: TrimmedNonEmptyString,
  currentMonthSpentMinorUnits: NonNegativeInt,
  currentMonthReservedMinorUnits: NonNegativeInt,
  /** Paid uses the cap cannot see, because nobody said what they cost. */
  currentMonthUnknownCostRecords: NonNegativeInt,
  /** Paid this month in currencies the cap does not cover. */
  currentMonthOtherCurrencies: Schema.Array(JocaCurrencyAmount),
  remainingMinorUnits: Schema.NullOr(NonNegativeInt),
  reached: Schema.Boolean,
});
export type JocaMonthlyBudgetState = typeof JocaMonthlyBudgetState.Type;

export const JocaRoutineSpikeReason = Schema.Literals([
  "usual",
  "daily-limit",
  "schedule",
  "hourly-limit",
]);
export type JocaRoutineSpikeReason = typeof JocaRoutineSpikeReason.Type;

export const JocaRoutineSpikeMetric = Schema.Literals(["tokens", "cost_minor", "calls"]);
export type JocaRoutineSpikeMetric = typeof JocaRoutineSpikeMetric.Type;

export const JocaRoutineSuspension = Schema.Struct({
  routineId: ScheduledTaskId,
  routineName: TrimmedNonEmptyString,
  suspendedAt: IsoDateTime,
  /** Against what it was measured: its usual day, the fixed daily limit, its schedule or, without one, the hourly limit. */
  reason: JocaRoutineSpikeReason,
  metric: JocaRoutineSpikeMetric,
  /** Only when the metric is money. */
  currency: Schema.NullOr(JocaSpendCurrency),
  observedValue: NonNegativeInt,
  baselineValue: NonNegativeInt,
});
export type JocaRoutineSuspension = typeof JocaRoutineSuspension.Type;

export const JocaSpendSummaryInput = Schema.Struct({
  from: Schema.optionalKey(JocaSpendDay),
  to: Schema.optionalKey(JocaSpendDay),
  groupBy: Schema.optionalKey(JocaSpendGroupBy),
  assistantId: Schema.optionalKey(AssistantId),
  routineId: Schema.optionalKey(ScheduledTaskId),
});
export type JocaSpendSummaryInput = typeof JocaSpendSummaryInput.Type;

export const JocaSpendSummary = Schema.Struct({
  from: JocaSpendDay,
  to: JocaSpendDay,
  groupBy: JocaSpendGroupBy,
  timeZone: TrimmedNonEmptyString,
  plan: JocaPlanUsageTotals,
  paid: JocaPaidUsageTotals,
  free: JocaFreeUsageTotals,
  buckets: Schema.Array(JocaSpendBucket),
  budget: JocaMonthlyBudgetState,
  suspensions: Schema.Array(JocaRoutineSuspension),
});
export type JocaSpendSummary = typeof JocaSpendSummary.Type;

export const JocaBudgetSetInput = Schema.Struct({
  /** `null` takes the cap off. */
  budget: Schema.NullOr(JocaMonthlyBudget),
  baseRevision: NonNegativeInt,
});
export type JocaBudgetSetInput = typeof JocaBudgetSetInput.Type;

export const JocaBudgetSetResult = Schema.Struct({
  budget: JocaMonthlyBudgetState,
});
export type JocaBudgetSetResult = typeof JocaBudgetSetResult.Type;

export class JocaSpendError extends Schema.TaggedError<JocaSpendError>()("JocaSpendError", {
  reason: Schema.Literals(["invalid", "conflict", "io", "unavailable"]),
  detail: TrimmedNonEmptyString,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}
