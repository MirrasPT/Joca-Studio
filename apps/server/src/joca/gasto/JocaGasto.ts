import {
  type AssistantId,
  type JocaBudgetAction,
  type JocaBudgetReachedEvent,
  type JocaBudgetSetInput,
  type JocaBudgetSetResult,
  type JocaFreeUsageTotals,
  type JocaMonthlyBudget,
  type JocaMonthlyBudgetState,
  type JocaPaidUsageTotals,
  type JocaPlanUsageTotals,
  type JocaRoutineSuspension,
  jocaPersonSettings,
  type JocaSpendBilling,
  type JocaSpendBucket,
  type JocaSpendCostSource,
  type JocaSpendCostStatus,
  JocaSpendError,
  type JocaSpendEvent,
  type JocaSpendFeature,
  type JocaSpendGroupBy,
  type JocaSpendSummary,
  type JocaSpendSummaryInput,
  type JocaUsageRecordedEvent,
  type JocaUsageRecordInput,
  type ScheduledTaskId,
} from "@t3tools/contracts";
import {
  calculateThirdPartyCost,
  wholeMinorUnits,
  microsToMinorUnits,
  minorUnitsToMicros,
} from "@t3tools/shared/jocaGasto";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSettings from "../../serverSettings.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import { publicarAviso } from "../assistentes/avisar.ts";
import { changePersonSettings } from "../definicoes/preferencias.ts";
import * as UsageService from "../../usage/UsageService.ts";
import { dayReader, fusoDaPessoa, monthOf, startOfDay } from "./dias.ts";
import { avisoDoTeto, type Lingua, linguaDaPessoa } from "./frases.ts";

const DEFAULT_RESERVATION_TTL_MS = 5 * 60 * 1000;
const MAX_RESERVATION_TTL_MS = 30 * 60 * 1000;

export interface BudgetReservationInput {
  readonly reservationId: string;
  readonly feature: JocaSpendFeature;
  /** Expected cost in millionths of a US dollar. */
  readonly estimatedMicros: bigint;
  readonly assistantId?: AssistantId | undefined;
  readonly routineId?: ScheduledTaskId | undefined;
  readonly ttlMs?: number | undefined;
}

export type BudgetReservationResult =
  | {
      readonly allowed: true;
      readonly reservationId: string;
      readonly enforced: boolean;
    }
  | {
      readonly allowed: false;
      readonly action: JocaBudgetAction;
      readonly fallbackToFree: boolean;
      readonly event: JocaBudgetReachedEvent;
    };

export class JocaGasto extends Context.Service<
  JocaGasto,
  {
    /**
     * Counts each `usageId` once. A second report replaces a provisional one, and otherwise only adds
     * the tokens the first one lacked.
     */
    readonly recordUsage: (
      input: JocaUsageRecordInput,
    ) => Effect.Effect<
      { readonly recorded: boolean; readonly event: JocaUsageRecordedEvent | null },
      JocaSpendError
    >;
    /** The same, for work that must not fail when its usage cannot be written. */
    readonly record: (input: JocaUsageRecordInput) => Effect.Effect<void>;
    /** Atomically checks and reserves monthly paid budget before spending. */
    readonly reserveBudget: (
      input: BudgetReservationInput,
    ) => Effect.Effect<BudgetReservationResult, JocaSpendError>;
    /** Replaces an active reservation, when there is one, with the recorded usage. */
    readonly commitReservation: (
      reservationId: string,
      usage: JocaUsageRecordInput,
    ) => Effect.Effect<
      { readonly recorded: boolean; readonly event: JocaUsageRecordedEvent | null },
      JocaSpendError
    >;
    /** Releases a reservation when a paid call fails or is cancelled. */
    readonly releaseReservation: (reservationId: string) => Effect.Effect<void, JocaSpendError>;
    /** Queries spend summary by day, month, assistant, routine, feature or model. */
    readonly summary: (
      input?: JocaSpendSummaryInput,
    ) => Effect.Effect<JocaSpendSummary, JocaSpendError>;
    /** Updates or clears the monthly budget for separately paid services with optimistic locking. */
    readonly setBudget: (
      input: JocaBudgetSetInput,
    ) => Effect.Effect<JocaBudgetSetResult, JocaSpendError>;
    /** Live stream of `joca.usage.recorded` and `joca.budget.reached` domain events. */
    readonly events: Stream.Stream<JocaSpendEvent>;
  }
>()("t3/joca/gasto/JocaGasto") {}

const err = (reason: JocaSpendError["reason"], detail: string, cause?: unknown) =>
  new JocaSpendError({ reason, detail, ...(cause === undefined ? {} : { cause }) });

const reachedEvent = (
  budget: JocaMonthlyBudget,
  period: string,
  totalMicros: bigint,
  occurredAt: string,
): JocaBudgetReachedEvent => ({
  type: "joca.budget.reached",
  period,
  scope: "monthly-paid",
  limitRef: `monthly:${budget.currency}:${budget.minorUnits}`,
  currency: budget.currency,
  limitMinorUnits: budget.minorUnits,
  spentMinorUnits: microsToMinorUnits(totalMicros),
  action: budget.action,
  occurredAt,
});

interface ResolvedCost {
  readonly costStatus: "known" | "free" | "unknown" | "plan";
  readonly costSource: "provider" | "table" | "estimate" | "free" | "plan" | "unknown";
  readonly amountMinor: number | null;
  readonly amountMicros: bigint | null;
  readonly currency: string | null;
}

const UNKNOWN_COST: ResolvedCost = {
  costStatus: "unknown",
  costSource: "unknown",
  amountMinor: null,
  amountMicros: null,
  currency: null,
};

/** Null when only the public price list may know what it cost. */
function resolveCost(input: JocaUsageRecordInput): ResolvedCost | null {
  if (input.billing === "unsure") return UNKNOWN_COST;
  if (input.billing === "free") {
    return {
      costStatus: "free",
      costSource: "free",
      amountMinor: 0,
      amountMicros: 0n,
      currency: null,
    };
  }
  if (input.billing === "plan") {
    return {
      costStatus: "plan",
      costSource: "plan",
      amountMinor: null,
      amountMicros: null,
      currency: null,
    };
  }
  if (input.amountMicros !== undefined && input.currency !== undefined) {
    const amountMicros = BigInt(input.amountMicros);
    return {
      costStatus: "known",
      costSource: input.estimated === true ? "estimate" : "provider",
      amountMinor: microsToMinorUnits(amountMicros),
      amountMicros,
      currency: input.currency.toUpperCase(),
    };
  }
  const priced = calculateThirdPartyCost(input.provider, input.model, input.units);
  if (priced !== null) {
    return {
      costStatus: "known",
      costSource: "table",
      amountMinor: priced.minorUnits,
      amountMicros: priced.micros,
      currency: priced.currency,
    };
  }
  return null;
}

interface MutableBucket {
  readonly key: string;
  readonly label: string;
  readonly deleted?: boolean;
  planRecords: number;
  planInputTokens: number;
  planOutputTokens: number;
  planCachedInputTokens: number;
  planImages: number;
  planDurationMs: number;
  planUnknownTokenRecords: number;
  planUnsureRecords: number;
  paidRecords: number;
  paidMicrosByCurrency: Map<string, bigint>;
  paidUnknownCostRecords: number;
  paidEstimatedCostRecords: number;
  paidInputTokens: number;
  paidOutputTokens: number;
  paidImages: number;
  paidDurationMs: number;
  freeRecords: number;
  freeInputTokens: number;
  freeOutputTokens: number;
  freeImages: number;
  freeDurationMs: number;
}

const emptyBucket = (key: string, label: string, deleted?: boolean): MutableBucket => ({
  key,
  label,
  ...(deleted === undefined ? {} : { deleted }),
  planRecords: 0,
  planInputTokens: 0,
  planOutputTokens: 0,
  planCachedInputTokens: 0,
  planImages: 0,
  planDurationMs: 0,
  planUnknownTokenRecords: 0,
  planUnsureRecords: 0,
  paidRecords: 0,
  paidMicrosByCurrency: new Map(),
  paidUnknownCostRecords: 0,
  paidEstimatedCostRecords: 0,
  paidInputTokens: 0,
  paidOutputTokens: 0,
  paidImages: 0,
  paidDurationMs: 0,
  freeRecords: 0,
  freeInputTokens: 0,
  freeOutputTokens: 0,
  freeImages: 0,
  freeDurationMs: 0,
});

interface UsageRow {
  readonly occurred_at: string;
  readonly feature: string;
  readonly billing: JocaSpendBilling;
  readonly cost_status: JocaSpendCostStatus;
  readonly cost_source: JocaSpendCostSource;
  readonly assistant_id: string | null;
  readonly assistant_name: string | null;
  readonly routine_id: string | null;
  readonly routine_name: string | null;
  readonly provider: string;
  readonly model: string;
  readonly input_tokens: number | null;
  readonly output_tokens: number | null;
  readonly cached_input_tokens: number | null;
  readonly images: number | null;
  readonly duration_ms: number | null;
  readonly calls: number;
  readonly amount_micros: number | null;
  readonly currency: string | null;
}

const accumulateRow = (target: MutableBucket, row: UsageRow) => {
  const calls = Math.max(1, row.calls ?? 1);
  const inputTokens = row.input_tokens ?? 0;
  const outputTokens = row.output_tokens ?? 0;
  const cachedTokens = row.cached_input_tokens ?? 0;
  const images = row.images ?? 0;
  const durationMs = row.duration_ms ?? 0;

  if (row.billing === "plan" || row.billing === "unsure") {
    target.planRecords += calls;
    if (row.billing === "unsure") target.planUnsureRecords += calls;
    target.planInputTokens += inputTokens;
    target.planOutputTokens += outputTokens;
    target.planCachedInputTokens += cachedTokens;
    target.planImages += images;
    target.planDurationMs += durationMs;
    if (row.input_tokens === null && row.output_tokens === null) {
      target.planUnknownTokenRecords += calls;
    }
    return;
  }

  if (row.billing === "free") {
    target.freeRecords += calls;
    target.freeInputTokens += inputTokens;
    target.freeOutputTokens += outputTokens;
    target.freeImages += images;
    target.freeDurationMs += durationMs;
    return;
  }

  target.paidRecords += calls;
  target.paidInputTokens += inputTokens;
  target.paidOutputTokens += outputTokens;
  target.paidImages += images;
  target.paidDurationMs += durationMs;
  if (row.cost_status === "known" && row.currency !== null && row.amount_micros !== null) {
    const prev = target.paidMicrosByCurrency.get(row.currency) ?? 0n;
    target.paidMicrosByCurrency.set(row.currency, prev + BigInt(row.amount_micros));
    if (row.cost_source === "estimate") target.paidEstimatedCostRecords += calls;
  } else if (row.cost_status === "unknown") {
    target.paidUnknownCostRecords += calls;
  }
};

const finalizeTotals = (
  bucket: MutableBucket,
): {
  readonly plan: JocaPlanUsageTotals;
  readonly paid: JocaPaidUsageTotals;
  readonly free: JocaFreeUsageTotals;
} => ({
  plan: {
    records: bucket.planRecords,
    inputTokens: bucket.planInputTokens,
    outputTokens: bucket.planOutputTokens,
    cachedInputTokens: bucket.planCachedInputTokens,
    images: bucket.planImages,
    durationMs: bucket.planDurationMs,
    unknownTokenRecords: bucket.planUnknownTokenRecords,
    unsureRecords: bucket.planUnsureRecords,
  },
  paid: {
    records: bucket.paidRecords,
    byCurrency: [...bucket.paidMicrosByCurrency.entries()]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([currency, micros]) => ({ currency, minorUnits: microsToMinorUnits(micros) })),
    unknownCostRecords: bucket.paidUnknownCostRecords,
    estimatedCostRecords: bucket.paidEstimatedCostRecords,
    inputTokens: bucket.paidInputTokens,
    outputTokens: bucket.paidOutputTokens,
    images: bucket.paidImages,
    durationMs: bucket.paidDurationMs,
  },
  free: {
    records: bucket.freeRecords,
    inputTokens: bucket.freeInputTokens,
    outputTokens: bucket.freeOutputTokens,
    images: bucket.freeImages,
    durationMs: bucket.freeDurationMs,
  },
});

const finalizeBucket = (bucket: MutableBucket): JocaSpendBucket => ({
  key: bucket.key,
  label: bucket.label,
  ...(bucket.deleted === undefined ? {} : { deleted: bucket.deleted }),
  ...finalizeTotals(bucket),
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const avisos = yield* JocaAvisos.JocaAvisos;
  const usage = yield* UsageService.UsageService;
  const eventsPubSub = yield* PubSub.unbounded<JocaSpendEvent>();
  // No call survives a restart, so nothing may stay held for one.
  yield* sql`DELETE FROM joca_budget_reservations`.pipe(Effect.ignore);
  // Serializes budget checks, reservations, and commits so 100 concurrent calls cannot race past the cap.
  const budgetGate = Semaphore.makeUnsafe(1);

  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  /** The cap is one of the person's choices, so every machine they use applies the same one. */
  const readBudget = settingsService.getSettings.pipe(
    Effect.map((settings) => {
      const entry = settings.jocaPerson.jocaMonthlyBudget;
      return {
        budget: jocaPersonSettings(settings.jocaPerson).jocaMonthlyBudget,
        revision: entry?.revision ?? 0,
        updatedAt: entry?.updatedAt ?? null,
        timeZone: fusoDaPessoa(settings),
        lingua: linguaDaPessoa(settings),
      };
    }),
  );

  const readMonthPaid = Effect.fnUntraced(function* (now: DateTime.Utc, timeZone: string) {
    const month = monthOf(now, timeZone);
    const rows = yield* sql<{ currency: string | null; micros: number | null; calls: number }>`
      SELECT currency, SUM(amount_micros) AS micros, SUM(calls) AS calls
      FROM joca_usage_records
      WHERE billing = 'paid' AND occurred_at >= ${month.start} AND occurred_at < ${month.end}
      GROUP BY currency
    `;
    const [reserved] = yield* sql<{ micros: number | null }>`
      SELECT SUM(reserved_micros) AS micros FROM joca_budget_reservations
      WHERE created_at >= ${month.start} AND expires_at > ${DateTime.formatIso(now)}
    `;
    return {
      period: month.period,
      spentMicros: BigInt(rows.find((row) => row.currency === "USD")?.micros ?? 0),
      reservedMicros: BigInt(reserved?.micros ?? 0),
      // Only a cost nobody knows has no currency.
      unknownCount: rows.find((row) => row.currency === null)?.calls ?? 0,
      otherCurrencies: rows.flatMap(({ currency, micros }) =>
        currency === null || currency === "USD"
          ? []
          : [{ currency, minorUnits: microsToMinorUnits(BigInt(micros ?? 0)) }],
      ),
    };
  });

  const buildBudgetState = Effect.fnUntraced(function* () {
    const { budget, revision, updatedAt, timeZone } = yield* readBudget;
    const paid = yield* readMonthPaid(yield* DateTime.now, timeZone);
    const totalMicros = paid.spentMicros + paid.reservedMicros;
    const limitMicros = budget === null ? null : minorUnitsToMicros(budget.minorUnits);
    return {
      currency: budget?.currency ?? null,
      minorUnits: budget?.minorUnits ?? null,
      action: budget?.action ?? "fallback",
      revision,
      updatedAt,
      currentMonthPeriod: paid.period,
      currentMonthSpentMinorUnits: microsToMinorUnits(paid.spentMicros),
      currentMonthReservedMinorUnits: microsToMinorUnits(paid.reservedMicros),
      currentMonthUnknownCostRecords: paid.unknownCount,
      currentMonthOtherCurrencies: paid.otherCurrencies,
      remainingMinorUnits:
        limitMicros === null
          ? null
          : wholeMinorUnits(limitMicros > totalMicros ? limitMicros - totalMicros : 0n),
      reached: limitMicros !== null && totalMicros >= limitMicros,
    } satisfies JocaMonthlyBudgetState;
  });

  /** Once a month for a cap that is spent, and once for one too close to fit what was asked. */
  const notifyBudgetReached = Effect.fn("JocaGasto.notifyBudgetReached")(function* (
    event: JocaBudgetReachedEvent,
    lingua: Lingua,
  ) {
    const spent = event.spentMinorUnits >= event.limitMinorUnits;
    const limitRef = spent ? event.limitRef : `${event.limitRef}:no-room`;
    const inserted = yield* sql<{ limit_ref: string }>`
      INSERT OR IGNORE INTO joca_budget_alerts (period, scope, limit_ref, notified_at)
      VALUES (${event.period}, ${event.scope}, ${limitRef}, ${event.occurredAt})
      RETURNING limit_ref
    `;
    if (inserted.length === 0) return;
    if (spent) yield* PubSub.publish(eventsPubSub, event);
    yield* publicarAviso(`budget:${event.period}:${limitRef}`, {
      kind: "done",
      ...avisoDoTeto(lingua, event),
      urgent: true,
      source: { type: "spend" },
    }).pipe(
      Effect.provideService(JocaAvisos.JocaAvisos, avisos),
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not publish Joca monthly budget notice", { cause }),
      ),
    );
  });

  /** Tells of what was recorded, and of the cap when this use is the one that reached it. */
  const publicar = Effect.fnUntraced(
    function* (event: JocaUsageRecordedEvent) {
      yield* PubSub.publish(eventsPubSub, event);
      if (event.billing !== "paid") return;
      const { budget, timeZone, lingua } = yield* readBudget;
      if (budget === null) return;
      const { period, spentMicros } = yield* readMonthPaid(yield* DateTime.now, timeZone);
      if (spentMicros < minorUnitsToMicros(budget.minorUnits)) return;
      yield* notifyBudgetReached(reachedEvent(budget, period, spentMicros, yield* nowIso), lingua);
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not check the monthly budget after a use", { cause }),
    ),
  );

  /** Outside any transaction: the price list may have to be fetched first. */
  const costOf = Effect.fnUntraced(function* (input: JocaUsageRecordInput) {
    const resolved = resolveCost(input);
    if (resolved !== null) return resolved;
    const amountMicros = yield* usage.priceTokens(input.model, input.units);
    return amountMicros === null
      ? UNKNOWN_COST
      : ({
          costStatus: "known",
          costSource: "estimate",
          amountMinor: microsToMinorUnits(amountMicros),
          amountMicros,
          currency: "USD",
        } satisfies ResolvedCost);
  });

  const insertUsageRow = Effect.fnUntraced(function* (
    input: JocaUsageRecordInput,
    resolved: ResolvedCost,
  ) {
    const occurredAt =
      Option.match(DateTime.make(input.occurredAt ?? ""), {
        onNone: () => null,
        onSome: DateTime.formatIso,
      }) ?? (yield* nowIso);
    const calls = input.units.calls ?? 1;

    // Look up current names if the caller only passed ids, so deleted entities keep readable labels.
    let assistantName = input.assistantName ?? null;
    if (assistantName === null && input.assistantId !== undefined) {
      const [row] = yield* sql<{ name: string }>`
        SELECT name FROM assistants WHERE assistant_id = ${input.assistantId} LIMIT 1
      `;
      assistantName = row?.name ?? null;
    }
    let routineName = input.routineName ?? null;
    if (routineName === null && input.routineId !== undefined) {
      const [row] = yield* sql<{ title: string }>`
        SELECT title FROM scheduled_tasks WHERE task_id = ${input.routineId} LIMIT 1
      `;
      routineName = row?.title ?? null;
    }

    const inserted = yield* sql<{ occurred_at: string }>`
      INSERT INTO joca_usage_records (
        usage_id, occurred_at, feature, billing, cost_status, cost_source,
        assistant_id, assistant_name, routine_id, routine_name, thread_id, run_id,
        provider, model, input_tokens, output_tokens, cached_input_tokens,
        audio_input_tokens, images, duration_ms, characters, calls,
        amount_micros, currency, settled
      ) VALUES (
        ${input.usageId},
        ${occurredAt},
        ${input.feature},
        ${input.billing},
        ${resolved.costStatus},
        ${resolved.costSource},
        ${input.assistantId ?? null},
        ${assistantName},
        ${input.routineId ?? null},
        ${routineName},
        ${input.threadId ?? null},
        ${input.runId ?? null},
        ${input.provider},
        ${input.model},
        ${input.units.inputTokens ?? null},
        ${input.units.outputTokens ?? null},
        ${input.units.cachedInputTokens ?? null},
        ${input.units.audioInputTokens ?? null},
        ${input.units.images ?? null},
        ${input.units.durationMs ?? null},
        ${input.units.characters ?? null},
        ${calls},
        ${resolved.amountMicros === null ? null : Number(resolved.amountMicros)},
        ${resolved.currency},
        ${input.provisional === true ? 0 : 1}
      )
      ON CONFLICT(usage_id) DO UPDATE SET
        settled = excluded.settled,
        billing = excluded.billing, cost_status = excluded.cost_status,
        cost_source = excluded.cost_source, model = excluded.model,
        input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens,
        cached_input_tokens = excluded.cached_input_tokens,
        amount_micros = excluded.amount_micros, currency = excluded.currency
      WHERE (
        joca_usage_records.settled = 0
        -- An end that says nothing must not erase what was measured on the way.
        AND (excluded.input_tokens IS NOT NULL OR excluded.output_tokens IS NOT NULL)
      ) OR (
        excluded.settled = 1
        AND joca_usage_records.input_tokens IS NULL AND joca_usage_records.output_tokens IS NULL
        AND (excluded.input_tokens IS NOT NULL OR excluded.output_tokens IS NOT NULL)
      )
      RETURNING occurred_at
    `;

    const [row] = inserted;
    if (row === undefined) {
      return { recorded: false as const, event: null };
    }

    const event: JocaUsageRecordedEvent = {
      type: "joca.usage.recorded",
      usageId: input.usageId,
      feature: input.feature,
      billing: input.billing,
      costStatus: resolved.costStatus,
      ...(input.assistantId === undefined ? {} : { assistantId: input.assistantId }),
      ...(input.routineId === undefined ? {} : { routineId: input.routineId }),
      ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
      provider: input.provider,
      model: input.model,
      // A run measured at its end keeps the day it started.
      occurredAt: row.occurred_at,
      units: input.units,
      ...(resolved.amountMinor === null ? {} : { amountMinor: resolved.amountMinor }),
      ...(resolved.currency === null ? {} : { currency: resolved.currency }),
    };

    return { recorded: true as const, event };
  });

  const recordUsage: JocaGasto["Service"]["recordUsage"] = Effect.fn("JocaGasto.recordUsage")(
    function* (input) {
      const result = yield* insertUsageRow(input, yield* costOf(input)).pipe(
        Effect.mapError((cause) => err("io", "Could not record usage.", cause)),
      );
      if (result.event !== null) yield* publicar(result.event);
      return result;
    },
  );

  const record: JocaGasto["Service"]["record"] = (input) =>
    recordUsage(input).pipe(
      Effect.asVoid,
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not record usage", { usageId: input.usageId, cause }),
      ),
    );

  const reserveBudget: JocaGasto["Service"]["reserveBudget"] = Effect.fn("JocaGasto.reserveBudget")(
    function* (input) {
      const ttlMs = Math.min(
        MAX_RESERVATION_TTL_MS,
        Math.max(5_000, input.ttlMs ?? DEFAULT_RESERVATION_TTL_MS),
      );
      const { reservationId } = input;

      const { outcome, tell, lingua } = yield* budgetGate.withPermits(1)(
        sql
          .withTransaction(
            Effect.gen(function* () {
              const { budget, timeZone, lingua } = yield* readBudget;
              const allowed = (enforced: boolean) => ({
                outcome: { allowed: true as const, reservationId, enforced },
                tell: false,
                lingua,
              });
              if (budget === null) return allowed(false);

              const instant = yield* DateTime.now;
              const now = DateTime.formatIso(instant);
              yield* sql`DELETE FROM joca_budget_reservations WHERE expires_at <= ${now}`;
              const [existing] = yield* sql<{ reservation_id: string }>`
                SELECT reservation_id FROM joca_budget_reservations
                WHERE reservation_id = ${reservationId}
              `;
              if (existing !== undefined) return allowed(true);

              const { period, spentMicros, reservedMicros } = yield* readMonthPaid(
                instant,
                timeZone,
              );
              const limitMicros = minorUnitsToMicros(budget.minorUnits);
              const totalMicros = spentMicros + reservedMicros;
              if (totalMicros >= limitMicros || totalMicros + input.estimatedMicros > limitMicros) {
                return {
                  outcome: {
                    allowed: false as const,
                    action: budget.action,
                    fallbackToFree: budget.action === "fallback",
                    event: reachedEvent(budget, period, spentMicros, now),
                  },
                  // With only other requests in the way, their real cost may still leave room.
                  tell:
                    spentMicros >= limitMicros || spentMicros + input.estimatedMicros > limitMicros,
                  lingua,
                };
              }

              yield* sql`
                INSERT INTO joca_budget_reservations (
                  reservation_id, reserved_micros, feature, assistant_id, routine_id,
                  created_at, expires_at
                ) VALUES (
                  ${reservationId}, ${Number(input.estimatedMicros)}, ${input.feature},
                  ${input.assistantId ?? null}, ${input.routineId ?? null}, ${now},
                  ${DateTime.formatIso(DateTime.addDuration(instant, Duration.millis(ttlMs)))}
                )
              `;
              return allowed(true);
            }),
          )
          .pipe(Effect.mapError((cause) => err("io", "Could not check monthly budget.", cause))),
      );

      if (!outcome.allowed && tell) {
        yield* notifyBudgetReached(outcome.event, lingua).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not emit budget reached event", { cause }),
          ),
        );
      }
      return outcome;
    },
  );

  const commitReservation: JocaGasto["Service"]["commitReservation"] = Effect.fn(
    "JocaGasto.commitReservation",
  )(function* (reservationId, input) {
    const cost = yield* costOf(input);
    const result = yield* budgetGate.withPermits(1)(
      sql
        .withTransaction(
          sql`DELETE FROM joca_budget_reservations WHERE reservation_id = ${reservationId}`.pipe(
            Effect.andThen(insertUsageRow(input, cost)),
          ),
        )
        .pipe(Effect.mapError((cause) => err("io", "Could not commit usage reservation.", cause))),
    );
    if (result.event !== null) yield* publicar(result.event);
    return result;
  });

  const releaseReservation: JocaGasto["Service"]["releaseReservation"] = Effect.fn(
    "JocaGasto.releaseReservation",
  )(function* (reservationId) {
    yield* budgetGate.withPermits(1)(
      sql`DELETE FROM joca_budget_reservations WHERE reservation_id = ${reservationId}`.pipe(
        Effect.asVoid,
        Effect.mapError((cause) => err("io", "Could not release budget reservation.", cause)),
      ),
    );
  });

  const summary: JocaGasto["Service"]["summary"] = Effect.fn("JocaGasto.summary")(
    function* (rawInput) {
      const input = rawInput ?? {};
      const timeZone = fusoDaPessoa(
        yield* settingsService.getSettings.pipe(
          Effect.mapError((cause) => err("io", "Could not read the settings.", cause)),
        ),
      );
      const dayOf = dayReader(timeZone);
      const today = dayOf(DateTime.toEpochMillis(yield* DateTime.now));
      const from = input.from ?? `${today.slice(0, 7)}-01`;
      const to = input.to ?? today;
      if (from > to) {
        return yield* err("invalid", "Start date must be on or before end date.");
      }
      const groupBy: JocaSpendGroupBy = input.groupBy ?? "day";
      const rows = yield* sql<UsageRow>`
      SELECT
        occurred_at, feature, billing, cost_status, cost_source,
        assistant_id, assistant_name, routine_id, routine_name,
        provider, model, input_tokens, output_tokens, cached_input_tokens,
        images, duration_ms, calls, amount_micros, currency
      FROM joca_usage_records
      WHERE occurred_at >= ${startOfDay(from, timeZone)}
        AND occurred_at < ${startOfDay(to, timeZone, 1)}
        AND (${input.assistantId ?? null} IS NULL OR assistant_id = ${input.assistantId ?? null})
        AND (${input.routineId ?? null} IS NULL OR routine_id = ${input.routineId ?? null})
      ORDER BY occurred_at DESC
    `.pipe(Effect.mapError((cause) => err("io", "Could not read spend summary.", cause)));

      const assistantRows = yield* sql<{ assistant_id: string; name: string }>`
      SELECT assistant_id, name FROM assistants
    `.pipe(Effect.mapError((cause) => err("io", "Could not read spend summary.", cause)));
      const assistantNames = new Map(assistantRows.map((row) => [row.assistant_id, row.name]));

      const routineRows = yield* sql<{ task_id: string; title: string }>`
      SELECT task_id, title FROM scheduled_tasks
    `.pipe(Effect.mapError((cause) => err("io", "Could not read spend summary.", cause)));
      const routineNames = new Map(routineRows.map((row) => [row.task_id, row.title]));

      const overall = emptyBucket("__all__", "__all__");
      const buckets = new Map<string, MutableBucket>();

      for (const row of rows) {
        const localDay = dayOf(Date.parse(row.occurred_at));
        accumulateRow(overall, row);

        let key: string;
        let label: string;
        let deleted: boolean | undefined;
        switch (groupBy) {
          case "day":
            key = localDay;
            label = localDay;
            break;
          case "month":
            key = localDay.slice(0, 7);
            label = key;
            break;
          case "assistant":
            if (row.assistant_id === null) {
              key = "__none__";
              label = "__none__";
            } else {
              key = row.assistant_id;
              const liveName = assistantNames.get(row.assistant_id);
              label = liveName ?? row.assistant_name ?? row.assistant_id;
              deleted = liveName === undefined;
            }
            break;
          case "routine":
            if (row.routine_id === null) {
              key = "__none__";
              label = "__none__";
            } else {
              key = row.routine_id;
              const liveName = routineNames.get(row.routine_id);
              label = liveName ?? row.routine_name ?? row.routine_id;
              deleted = liveName === undefined;
            }
            break;
          case "feature":
            key = row.feature;
            label = row.feature;
            break;
          case "model":
            key = `${row.provider}/${row.model}`;
            label = `${row.provider} / ${row.model}`;
            break;
        }

        let bucket = buckets.get(key);
        if (bucket === undefined) {
          bucket = emptyBucket(key, label, deleted);
          buckets.set(key, bucket);
        }
        accumulateRow(bucket, row);
      }

      const sortedBuckets = [...buckets.values()]
        .toSorted((a, b) => {
          if (groupBy === "day" || groupBy === "month") return b.key.localeCompare(a.key);
          const aPaid = [...a.paidMicrosByCurrency.values()].reduce((s, v) => s + v, 0n);
          const bPaid = [...b.paidMicrosByCurrency.values()].reduce((s, v) => s + v, 0n);
          if (aPaid !== bPaid) return bPaid > aPaid ? 1 : -1;
          const aTokens =
            a.planInputTokens + a.planOutputTokens + a.paidInputTokens + a.paidOutputTokens;
          const bTokens =
            b.planInputTokens + b.planOutputTokens + b.paidInputTokens + b.paidOutputTokens;
          if (aTokens !== bTokens) return bTokens - aTokens;
          const aTotal = a.planRecords + a.paidRecords + a.freeRecords;
          const bTotal = b.planRecords + b.paidRecords + b.freeRecords;
          if (aTotal !== bTotal) return bTotal - aTotal;
          return a.label.localeCompare(b.label);
        })
        .map(finalizeBucket);

      const suspensionRows = yield* sql<{
        routine_id: ScheduledTaskId;
        routine_name: string;
        suspended_at: string;
        reason: JocaRoutineSuspension["reason"];
        metric: JocaRoutineSuspension["metric"];
        observed_value: number;
        baseline_value: number;
      }>`
      SELECT routine_id, routine_name, suspended_at, reason, metric, observed_value, baseline_value
      FROM joca_routine_suspensions
      WHERE (${input.routineId ?? null} IS NULL OR routine_id = ${input.routineId ?? null})
      ORDER BY suspended_at DESC
      LIMIT 20
    `.pipe(Effect.mapError((cause) => err("io", "Could not read spend summary.", cause)));

      const suspensions: Array<JocaRoutineSuspension> = suspensionRows.map((row) => ({
        routineId: row.routine_id,
        routineName: routineNames.get(row.routine_id) ?? row.routine_name,
        suspendedAt: row.suspended_at,
        reason: row.reason,
        metric: row.metric,
        currency: row.metric === "cost_minor" ? "USD" : null,
        observedValue: row.observed_value,
        baselineValue: row.baseline_value,
      }));

      const budget = yield* buildBudgetState().pipe(
        Effect.mapError((cause) => err("io", "Could not read monthly budget.", cause)),
      );

      return {
        from,
        to,
        groupBy,
        timeZone,
        ...finalizeTotals(overall),
        buckets: sortedBuckets,
        budget,
        suspensions,
      } satisfies JocaSpendSummary;
    },
  );

  const setBudget: JocaGasto["Service"]["setBudget"] = Effect.fn("JocaGasto.setBudget")(function* ({
    budget,
    baseRevision,
  }) {
    const failed = (cause: unknown) => err("io", "Could not save monthly budget.", cause);
    yield* budgetGate.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* readBudget.pipe(Effect.mapError(failed));
        if (current.revision !== baseRevision) {
          return yield* err(
            "conflict",
            "The monthly budget was updated elsewhere. Reload and try again.",
          );
        }
        yield* changePersonSettings(new Map([["jocaMonthlyBudget", budget]])).pipe(
          Effect.provideService(ServerSettings.ServerSettingsService, settingsService),
          Effect.mapError(failed),
        );
      }),
    );
    return {
      budget: yield* buildBudgetState().pipe(
        Effect.mapError((cause) => err("io", "Could not read updated monthly budget.", cause)),
      ),
    } satisfies JocaBudgetSetResult;
  });

  const events = Stream.fromPubSub(eventsPubSub);

  return JocaGasto.of({
    recordUsage,
    record,
    reserveBudget,
    commitReservation,
    releaseReservation,
    summary,
    setBudget,
    events,
  });
});

export const layer = Layer.effect(JocaGasto, make);
