// JOCA: REG — registo, regras por ação e limites de gasto do JOCA.
import * as Schema from "effect/Schema";

import {
  AssistantId,
  EnvironmentId,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

export const JOCA_LOG_RETENTION_DAYS = 90;

export const JocaActionKind = Schema.Literals(["send", "delete", "publish", "pay", "buy"]);
export type JocaActionKind = typeof JocaActionKind.Type;

export const JocaRuleValue = Schema.Literals(["allow", "ask", "block"]);
export type JocaRuleValue = typeof JocaRuleValue.Type;

/** Pay and buy: never "allow". */
export const JocaLockedRuleValue = Schema.Literals(["ask", "block"]);
export type JocaLockedRuleValue = typeof JocaLockedRuleValue.Type;

export const JocaActionRules = Schema.Struct({
  send: JocaRuleValue,
  delete: JocaRuleValue,
  publish: JocaRuleValue,
  pay: JocaLockedRuleValue,
  buy: JocaLockedRuleValue,
});
export type JocaActionRules = typeof JocaActionRules.Type;

export const JOCA_DEFAULT_ACTION_RULES: JocaActionRules = {
  send: "allow",
  delete: "allow",
  publish: "allow",
  pay: "ask",
  buy: "ask",
};

export const JocaActionRulesPatch = Schema.Struct({
  send: Schema.optionalKey(JocaRuleValue),
  delete: Schema.optionalKey(JocaRuleValue),
  publish: Schema.optionalKey(JocaRuleValue),
  pay: Schema.optionalKey(JocaLockedRuleValue),
  buy: Schema.optionalKey(JocaLockedRuleValue),
});
export type JocaActionRulesPatch = typeof JocaActionRulesPatch.Type;

export const JocaRulesSnapshot = Schema.Struct({
  rules: JocaActionRules,
  updatedAt: Schema.NullOr(IsoDateTime),
  pendingCount: NonNegativeInt,
});
export type JocaRulesSnapshot = typeof JocaRulesSnapshot.Type;

export const JocaLogOrigin = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("chat"),
    threadId: ThreadId,
    title: Schema.String.check(Schema.isMaxLength(120)),
    request: Schema.optional(Schema.String.check(Schema.isMaxLength(120))),
  }),
  Schema.Struct({
    type: Schema.Literal("routine"),
    routineId: Schema.NullOr(ScheduledTaskId),
    name: Schema.String.check(Schema.isMaxLength(80)),
    threadId: Schema.optional(ThreadId),
  }),
  /** The worker watch. */
  Schema.Struct({ type: Schema.Literal("watch") }),
  /** A decision the owner made in the app. */
  Schema.Struct({ type: Schema.Literal("owner") }),
  Schema.Struct({ type: Schema.Literal("system") }),
]);
export type JocaLogOrigin = typeof JocaLogOrigin.Type;

export const JocaCurrency = TrimmedNonEmptyString.check(Schema.isPattern(/^[A-Z]{3}$/));
export type JocaCurrency = typeof JocaCurrency.Type;

export const JocaPaymentState = Schema.Literals([
  "asked",
  "approved",
  "paid",
  "uncertain",
  "declined",
  "expired",
  "failed",
  "refused",
  "paused",
]);
export type JocaPaymentState = typeof JocaPaymentState.Type;

export const JocaLogEntry = Schema.Struct({
  id: TrimmedNonEmptyString,
  at: IsoDateTime,
  origin: JocaLogOrigin,
  kind: Schema.Literals([
    "tool",
    "command",
    "file",
    "search",
    "secret",
    "turn",
    "routine",
    "watch",
    "checker",
    "notice",
    "rule",
    "limit",
    "payment",
    "stop",
  ]),
  action: Schema.String.check(Schema.isMaxLength(200)),
  actionKind: Schema.NullOr(JocaActionKind),
  result: Schema.Literals([
    "ok",
    "failed",
    "cancelled",
    "blocked",
    "asked",
    "approved",
    "declined",
    "expired",
    "skipped",
    "notified",
    "sent",
    "refused",
    "paused",
    "resumed",
  ]),
  detail: Schema.optional(Schema.String.check(Schema.isMaxLength(300))),
  threadId: Schema.optional(ThreadId),
  assistantId: Schema.optional(AssistantId),
  cost: Schema.optional(
    Schema.Struct({
      decisionCalls: Schema.optional(NonNegativeInt),
      jocaTurn: Schema.optional(Schema.Boolean),
      inputTokens: Schema.optional(NonNegativeInt),
      outputTokens: Schema.optional(NonNegativeInt),
    }),
  ),
  payment: Schema.optional(
    Schema.Struct({
      paymentId: TrimmedNonEmptyString,
      cardId: TrimmedNonEmptyString,
      amountMinor: NonNegativeInt,
      currency: JocaCurrency,
      state: JocaPaymentState,
    }),
  ),
});
export type JocaLogEntry = typeof JocaLogEntry.Type;

export const JocaActivityLive = Schema.Struct({
  threadId: ThreadId,
  title: Schema.String.check(Schema.isMaxLength(120)),
  origin: JocaLogOrigin,
  state: Schema.Literals(["working", "waitingOwner"]),
  since: Schema.NullOr(IsoDateTime),
});
export type JocaActivityLive = typeof JocaActivityLive.Type;

export const JocaActivityUpcoming = Schema.Struct({
  routineId: ScheduledTaskId,
  name: Schema.String,
  nextRunAt: IsoDateTime,
});
export type JocaActivityUpcoming = typeof JocaActivityUpcoming.Type;

// JOCA: JOCA-CHEFE — os trabalhadores que o JOCA lançou, com o estado da última varredura.
export const JocaWorkerState = Schema.Literals([
  "working",
  "waiting",
  "done",
  "failed",
  "stalled",
  "unknown",
]);
export type JocaWorkerState = typeof JocaWorkerState.Type;

export const JocaWorker = Schema.Struct({
  /** Null = the machine JOCA lives on. */
  environmentId: Schema.NullOr(EnvironmentId),
  machine: Schema.NullOr(Schema.String.check(Schema.isMaxLength(80))),
  threadId: ThreadId,
  projectId: Schema.NullOr(ProjectId),
  title: Schema.String.check(Schema.isMaxLength(120)),
  task: Schema.String.check(Schema.isMaxLength(200)),
  state: JocaWorkerState,
  launchedAt: IsoDateTime,
  lastSummaryAt: Schema.NullOr(IsoDateTime),
});
export type JocaWorker = typeof JocaWorker.Type;

export const JocaActivitySnapshot = Schema.Struct({
  /** At most 30, newest first. */
  done: Schema.Array(JocaLogEntry),
  /** At most 20. */
  doing: Schema.Array(JocaActivityLive),
  /** At most 20, by `nextRunAt`. */
  next: Schema.Array(JocaActivityUpcoming),
  // JOCA: JOCA-CHEFE — at most 20, newest first. Absent from servers before JOCA-CHEFE.
  workers: Schema.optionalKey(Schema.Array(JocaWorker)),
  retentionDays: NonNegativeInt,
});
export type JocaActivitySnapshot = typeof JocaActivitySnapshot.Type;

export const JocaActivityHistoryInput = Schema.Struct({
  assistantId: Schema.optional(AssistantId),
  before: IsoDateTime,
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
});
export type JocaActivityHistoryInput = typeof JocaActivityHistoryInput.Type;

export const JocaActivityHistory = Schema.Struct({
  entries: Schema.Array(JocaLogEntry),
  hasMore: Schema.Boolean,
});
export type JocaActivityHistory = typeof JocaActivityHistory.Type;

export const JocaActivityStopInput = Schema.Union([
  Schema.Struct({ type: Schema.Literal("thread"), threadId: ThreadId }),
  Schema.Struct({ type: Schema.Literal("routine"), routineId: ScheduledTaskId }),
]);
export type JocaActivityStopInput = typeof JocaActivityStopInput.Type;

// JOCA: PROATIVIDADE — the owner takes one of JOCA's workers off its list (the chat header pill).
export const JocaWorkerDismissInput = Schema.Struct({
  environmentId: Schema.NullOr(EnvironmentId),
  threadId: ThreadId,
});
export type JocaWorkerDismissInput = typeof JocaWorkerDismissInput.Type;

/** The service also requires `perPaymentMinor <= perMonthMinor`. */
export const JocaCardLimits = Schema.Struct({
  currency: JocaCurrency,
  perPaymentMinor: PositiveInt,
  perMonthMinor: PositiveInt,
});
export type JocaCardLimits = typeof JocaCardLimits.Type;

export const JocaCardSpend = Schema.Struct({
  cardId: TrimmedNonEmptyString,
  label: Schema.String.check(Schema.isMaxLength(80)),
  last4: Schema.NullOr(Schema.String.check(Schema.isPattern(/^\d{4}$/))),
  limits: Schema.NullOr(JocaCardLimits),
  active: Schema.Boolean,
  spentThisMonthMinor: NonNegativeInt,
  pausedCount: NonNegativeInt,
});
export type JocaCardSpend = typeof JocaCardSpend.Type;

export const JocaSpendLimitsSnapshot = Schema.Struct({
  cards: Schema.Array(JocaCardSpend),
  cardsAvailable: Schema.Boolean,
  /** YYYY-MM */
  month: TrimmedNonEmptyString,
});
export type JocaSpendLimitsSnapshot = typeof JocaSpendLimitsSnapshot.Type;

/** `limits: null` removes the limits and makes the card inactive. */
export const JocaSpendLimitsSetInput = Schema.Struct({
  cardId: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  limits: Schema.NullOr(JocaCardLimits),
});
export type JocaSpendLimitsSetInput = typeof JocaSpendLimitsSetInput.Type;

export const JocaRoutineSpend = Schema.Struct({
  routineId: ScheduledTaskId,
  name: Schema.String,
  runs: NonNegativeInt,
  decisionCalls: NonNegativeInt,
  jocaTurns: NonNegativeInt,
  /** Null = unknown. */
  inputTokens: Schema.NullOr(NonNegativeInt),
  outputTokens: Schema.NullOr(NonNegativeInt),
});
export type JocaRoutineSpend = typeof JocaRoutineSpend.Type;

export const JocaRoutineSpendSnapshot = Schema.Struct({
  sinceDay: TrimmedNonEmptyString,
  routines: Schema.Array(JocaRoutineSpend),
});
export type JocaRoutineSpendSnapshot = typeof JocaRoutineSpendSnapshot.Type;

/** `detail` is English like the neighbouring errors and never carries a secret. */
export class JocaRegError extends Schema.TaggedError<JocaRegError>()("JocaRegError", {
  reason: Schema.Literals(["unavailable", "not-found", "invalid", "conflict", "io"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
