import { assert, describe, it } from "@effect/vitest";
import { AssistantId, type JocaSpendEvent, jocaPersonValueText } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { runMigrations } from "../../persistence/Migrations.ts";
import * as ServerSettings from "../../serverSettings.ts";
import type { AvisoNovo } from "../assistente/rotinas/tipos.ts";
import { juntarAntigos } from "./arquivo.ts";
import * as JocaGasto from "./JocaGasto.ts";
import { registarGastoDoEcra, reservarOrcamentoDoEcra } from "./registarEcra.ts";
import { layerRealLedger } from "../../../testkit/JocaGastoLedger.ts";

const fuso = (zona: string) => ({
  value: jocaPersonValueText(zona),
  revision: 1,
  updatedAt: "2026-11-30T12:00:00.000Z",
});

const makeTestLayer = (
  settings: Parameters<typeof ServerSettings.layerTest>[0] = {},
  notices: Array<AvisoNovo> = [],
) =>
  layerRealLedger({ notices, prices: { "list-model": { input: 2, output: 10 } } }).pipe(
    Layer.provideMerge(
      Layer.merge(
        NodeSqliteClient.layer({ filename: ":memory:" }),
        ServerSettings.layerTest({
          ...settings,
          jocaPerson: { jocaQuietTimeZone: fuso("UTC"), ...settings.jocaPerson },
        }),
      ),
    ),
  );

describe("JocaGasto", () => {
  it.effect(
    "counts each usageId once and keeps plan, paid, free, and unknown costs strictly separate",
    () =>
      Effect.gen(function* () {
        yield* runMigrations();
        const gasto = yield* JocaGasto.JocaGasto;

        const first = yield* gasto.recordUsage({
          usageId: "turn-1",
          feature: "assistant",
          billing: "plan",
          provider: "claudeAgent",
          model: "claude-sonnet-4-6",
          occurredAt: "2026-12-23T10:00:00.000Z",
          units: { inputTokens: 1200, outputTokens: 300 },
          // Even if a caller passes money on a plan record, plan usage never becomes money.
          amountMicros: 9_990_000,
          currency: "USD",
        });
        assert.isTrue(first.recorded);
        assert.strictEqual(first.event?.costStatus, "plan");
        assert.isUndefined(first.event?.amountMinor);

        // Duplicate usageId is ignored (counted once).
        const duplicate = yield* gasto.recordUsage({
          usageId: "turn-1",
          feature: "assistant",
          billing: "plan",
          provider: "claudeAgent",
          model: "claude-sonnet-4-6",
          occurredAt: "2026-12-23T10:00:00.000Z",
          units: { inputTokens: 1200, outputTokens: 300 },
        });
        assert.isFalse(duplicate.recorded);
        assert.isNull(duplicate.event);

        // Paid service whose provider did not report cost and has no verified price -> unknown (NEVER 0).
        const unknown = yield* gasto.recordUsage({
          usageId: "paid-unknown-1",
          feature: "live",
          billing: "paid",
          provider: "mystery-voice",
          model: "voice-v9",
          occurredAt: "2026-12-23T10:05:00.000Z",
          units: { durationMs: 60_000 },
        });
        assert.isTrue(unknown.recorded);
        assert.strictEqual(unknown.event?.costStatus, "unknown");
        assert.isUndefined(unknown.event?.amountMinor);

        // Local / zero-cost usage -> free (distinct from unknown).
        const free = yield* gasto.recordUsage({
          usageId: "local-1",
          feature: "speech",
          billing: "free",
          provider: "local",
          model: "whisper-local",
          occurredAt: "2026-12-23T10:10:00.000Z",
          units: { durationMs: 12_000 },
        });
        assert.isTrue(free.recorded);
        assert.strictEqual(free.event?.costStatus, "free");
        assert.strictEqual(free.event?.amountMinor, 0);

        // Paid service with exact integer cents (no float drift: 333 * 3 = 999 cents).
        yield* gasto.recordUsage({
          usageId: "paid-known-1",
          feature: "screen",
          billing: "paid",
          provider: "gemini",
          model: "gemini-3.5-flash-lite",
          occurredAt: "2026-12-23T10:15:00.000Z",
          units: { inputTokens: 77_400, outputTokens: 1_000 },
          amountMicros: 30_000,
          currency: "USD",
        });

        const summary = yield* gasto.summary({
          from: "2026-12-23",
          to: "2026-12-23",
          groupBy: "feature",
        });

        assert.strictEqual(summary.plan.records, 1);
        assert.strictEqual(summary.plan.inputTokens, 1200);
        assert.strictEqual(summary.plan.outputTokens, 300);

        assert.strictEqual(summary.paid.records, 2);
        assert.deepStrictEqual(summary.paid.byCurrency, [{ currency: "USD", minorUnits: 3 }]);
        assert.strictEqual(summary.paid.unknownCostRecords, 1);

        assert.strictEqual(summary.free.records, 1);
        assert.strictEqual(summary.free.durationMs, 12_000);
      }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect("never exceeds the monthly budget under 100 parallel usages", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-12-23T12:00:00.000Z"));
      yield* runMigrations();
      const gasto = yield* JocaGasto.JocaGasto;

      const setResult = yield* gasto.setBudget({
        budget: { currency: "USD", minorUnits: 50, action: "fallback" },
        baseRevision: 0,
      });
      assert.strictEqual(setResult.budget.minorUnits, 50);
      assert.strictEqual(setResult.budget.revision, 1);

      // Collect budget reached events concurrently.
      const reachedEvents: Array<JocaSpendEvent> = [];
      const collector = yield* gasto.events.pipe(
        Stream.filter((event) => event.type === "joca.budget.reached"),
        Stream.runForEach((event) =>
          Effect.sync(() => {
            reachedEvents.push(event);
          }),
        ),
        Effect.forkChild,
      );
      yield* Effect.yieldNow;

      // Launch 100 parallel pre-spend reservations BEFORE any call commits, so all 100 race in-flight.
      const reservations = yield* Effect.forEach(
        Array.from({ length: 100 }, (_, index) => index),
        (index) =>
          gasto
            .reserveBudget({
              reservationId: `res-${index}`,
              feature: "decision",
              estimatedMicros: 10_000n,
            })
            .pipe(Effect.map((result) => ({ index, result }))),
        { concurrency: "unbounded" },
      );

      // Commit all allowed reservations concurrently.
      yield* Effect.forEach(
        reservations.filter((entry) => entry.result.allowed),
        ({ index }) =>
          gasto.commitReservation(`res-${index}`, {
            usageId: `parallel-${index}`,
            feature: "decision",
            billing: "paid",
            provider: "openai",
            model: "gpt-6-luna",
            occurredAt: "2026-12-23T12:00:00.000Z",
            units: { calls: 1 },
            amountMicros: 10_000,
            currency: "USD",
          }),
        { concurrency: "unbounded", discard: true },
      );

      yield* Effect.yieldNow;
      yield* Fiber.interrupt(collector);

      const allowedCount = reservations.filter((item) => item.result.allowed).length;
      const blocked = reservations.filter((item) => !item.result.allowed);
      assert.strictEqual(allowedCount, 50);
      assert.strictEqual(blocked.length, 50);
      assert.isTrue(blocked.every((item) => !item.result.allowed && item.result.fallbackToFree));
      assert.isAtLeast(reachedEvents.length, 1);

      const summary = yield* gasto.summary({
        from: "2026-12-01",
        to: "2026-12-31",
        groupBy: "month",
      });
      assert.deepStrictEqual(summary.paid.byCurrency, [{ currency: "USD", minorUnits: 50 }]);
      assert.isTrue(summary.budget.reached);
      assert.strictEqual(summary.budget.remainingMinorUnits, 0);
    }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect("tells the person once when a use reaches the cap", () => {
    const notices: Array<AvisoNovo> = [];
    return Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-12-23T12:00:00.000Z"));
      yield* runMigrations();
      const gasto = yield* JocaGasto.JocaGasto;
      yield* gasto.setBudget({
        budget: { currency: "USD", minorUnits: 5, action: "stop" },
        baseRevision: 0,
      });
      const use = (usageId: string) =>
        gasto.record({
          usageId,
          feature: "translator",
          billing: "paid",
          provider: "openai",
          model: "gpt-6-luna",
          occurredAt: "2026-12-23T12:00:00.000Z",
          units: { calls: 1 },
          amountMicros: 30_000,
          currency: "USD",
        });
      yield* use("one");
      assert.lengthOf(notices, 0);
      yield* use("two");
      yield* use("three");
      assert.lengthOf(notices, 1);
      assert.deepInclude(notices[0], { urgent: true, source: { type: "spend" } });
    }).pipe(Effect.provide(makeTestLayer({}, notices)));
  });

  it.effect("keeps an assistant's spend history after the assistant is deleted", () =>
    Effect.gen(function* () {
      yield* runMigrations();
      const sql = yield* SqlClient.SqlClient;
      const gasto = yield* JocaGasto.JocaGasto;
      const assistantId = AssistantId.make("00000000-0000-4000-8000-000000000111");

      yield* sql`
        INSERT INTO assistants (
          assistant_id, name, state, origin, workspace_root, project_id, main_thread_id,
          revision, created_at, updated_at
        ) VALUES (
          ${assistantId}, 'Secretária Ana', 'ready', 'created', 'C:\\Users\\dev\\ana',
          'proj-ana', 'thread-ana', 1, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'
        )
      `;

      yield* gasto.recordUsage({
        usageId: "ana-usage-1",
        feature: "assistant",
        billing: "paid",
        provider: "gemini",
        model: "gemini-2.5-flash-lite",
        occurredAt: "2026-12-23T09:00:00.000Z",
        assistantId,
        units: { inputTokens: 1_000_000, outputTokens: 1_000_000 },
      });

      // Delete the assistant completely from the assistants table.
      yield* sql`DELETE FROM assistants WHERE assistant_id = ${assistantId}`;

      const summary = yield* gasto.summary({
        from: "2026-12-01",
        to: "2026-12-31",
        groupBy: "assistant",
      });

      assert.strictEqual(summary.buckets.length, 1);
      assert.strictEqual(summary.buckets[0]?.key, assistantId);
      assert.strictEqual(summary.buckets[0]?.label, "Secretária Ana");
      assert.strictEqual(summary.buckets[0]?.deleted, true);
      assert.deepStrictEqual(summary.buckets[0]?.paid.byCurrency, [
        { currency: "USD", minorUnits: 50 },
      ]);
    }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect(
    "applies the cap that came with the person, and tells them once in their language",
    () => {
      const notices: Array<AvisoNovo> = [];
      const chosen = (value: unknown) => ({
        value: jocaPersonValueText(value),
        revision: 7,
        updatedAt: "2026-12-01T00:00:00.000Z",
      });
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse("2026-12-23T12:00:00.000Z"));
        yield* runMigrations();
        const gasto = yield* JocaGasto.JocaGasto;
        // Never saved on this machine: the choice arrived with the person's others.
        yield* gasto.recordUsage({
          usageId: "over",
          feature: "decision",
          billing: "paid",
          provider: "gemini",
          model: "gemini-2.5-flash-lite",
          units: { inputTokens: 2_000_000 },
        });
        for (const reservationId of ["a", "b"]) {
          const { allowed } = yield* gasto.reserveBudget({
            reservationId,
            feature: "decision",
            estimatedMicros: 1n,
          });
          assert.isFalse(allowed);
        }
        assert.deepStrictEqual(
          notices.map((notice) => notice.title),
          ["Monthly cap reached ($0.20)"],
        );
      }).pipe(
        Effect.provide(
          makeTestLayer(
            {
              jocaPerson: {
                language: chosen("en"),
                jocaMonthlyBudget: chosen({ currency: "USD", minorUnits: 20, action: "stop" }),
              },
            },
            notices,
          ),
        ),
      );
    },
  );

  it.effect("holds nothing for a call that a restart cut short", () =>
    Effect.gen(function* () {
      yield* runMigrations();
      const gasto = yield* JocaGasto.JocaGasto;
      const sql = yield* SqlClient.SqlClient;
      yield* gasto.setBudget({
        budget: { currency: "USD", minorUnits: 5, action: "stop" },
        baseRevision: 0,
      });
      yield* gasto.reserveBudget({
        reservationId: "screen:cut",
        feature: "screen",
        estimatedMicros: 40_000n,
      });
      // The server starts again over the same database.
      yield* Effect.scoped(Layer.build(Layer.fresh(layerRealLedger())));
      assert.deepStrictEqual(yield* sql`SELECT reservation_id FROM joca_budget_reservations`, []);
    }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect("keeps a run on the day it started when it is measured again after midnight", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-12-10T23:59:00.000Z"));
      yield* runMigrations();
      const gasto = yield* JocaGasto.JocaGasto;
      const usage = {
        usageId: "turn-meia-noite",
        feature: "chat",
        billing: "paid",
        provider: "gemini",
        model: "gemini-2.5-flash-lite",
        provisional: true,
      } as const;
      yield* gasto.recordUsage({ ...usage, units: { inputTokens: 1_000_000 } });
      yield* TestClock.adjust("2 minutes");
      const again = yield* gasto.recordUsage({ ...usage, units: { inputTokens: 2_000_000 } });
      assert.strictEqual(again.event?.occurredAt, "2026-12-10T23:59:00.000Z");
      const { buckets } = yield* gasto.summary({ groupBy: "day" });
      assert.deepStrictEqual(
        buckets.map((bucket) => bucket.key),
        ["2026-12-10"],
      );
    }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect("writes and reads the month in the person's time zone", () =>
    Effect.gen(function* () {
      // Already January 1 in Tokyo, still December 31 in UTC.
      yield* TestClock.setTime(Date.parse("2026-12-31T16:00:00.000Z"));
      yield* runMigrations();
      const gasto = yield* JocaGasto.JocaGasto;
      const usage = {
        feature: "chat",
        billing: "paid",
        provider: "gemini",
        model: "gemini-2.5-flash-lite",
        units: { inputTokens: 1_000_000 },
      } as const;
      yield* gasto.recordUsage({
        ...usage,
        usageId: "december",
        occurredAt: "2026-12-31T14:59:00.000Z",
      });
      yield* gasto.recordUsage({ ...usage, usageId: "january" });
      const { budget, buckets, from } = yield* gasto.summary({ groupBy: "day" });
      assert.strictEqual(from, "2027-01-01");
      assert.deepStrictEqual(
        buckets.map((bucket) => bucket.key),
        ["2027-01-01"],
      );
      assert.strictEqual(budget.currentMonthPeriod, "2027-01");
      assert.strictEqual(budget.currentMonthSpentMinorUnits, 10);
    }).pipe(
      Effect.provide(makeTestLayer({ jocaPerson: { jocaQuietTimeZone: fuso("Asia/Tokyo") } })),
    ),
  );

  it.effect(
    "enforces optimistic revision locking on budgetSet and exposes screen spend helpers",
    () =>
      Effect.gen(function* () {
        yield* runMigrations();
        const gasto = yield* JocaGasto.JocaGasto;

        const first = yield* gasto.setBudget({
          budget: { currency: "USD", minorUnits: 5, action: "stop" },
          baseRevision: 0,
        });
        assert.strictEqual(first.budget.currency, "USD");
        assert.strictEqual(first.budget.revision, 1);

        // Stale baseRevision fails with conflict.
        const stale = yield* Effect.exit(
          gasto.setBudget({
            budget: { currency: "USD", minorUnits: 10, action: "stop" },
            baseRevision: 0,
          }),
        );
        assert.isTrue(Exit.isFailure(stale));

        // Screen recording helper reserves & commits paid Gemini usage and blocks once cap is hit.
        const res1 = yield* reservarOrcamentoDoEcra({
          reservationId: "screen-job-1",
          model: "gemini-3.5-flash-lite",
          estimatedInputTokens: 77_400,
          estimatedOutputTokens: 1_000,
        });
        assert.isTrue(res1.allowed);
        yield* registarGastoDoEcra({
          usageId: "screen:job-1",
          via: "gemini",
          model: "gemini-3.5-flash-lite",
          inputTokens: 77_400,
          outputTokens: 1_000,
          reservationId: "screen-job-1",
        });

        // Second 3-cent recording exceeds 5-cent cap -> blocked with fallbackToFree=false ("stop").
        const res2 = yield* reservarOrcamentoDoEcra({
          reservationId: "screen-job-2",
          model: "gemini-3.5-flash-lite",
          estimatedInputTokens: 77_400,
          estimatedOutputTokens: 1_000,
        });
        assert.isFalse(res2.allowed);
        if (!res2.allowed) {
          assert.strictEqual(res2.action, "stop");
          assert.isFalse(res2.fallbackToFree);
        }

        // Clearing budget works cleanly (way out).
        const cleared = yield* gasto.setBudget({
          budget: null,
          baseRevision: 1,
        });
        assert.isNull(cleared.budget.minorUnits);
        assert.isNull(cleared.budget.currency);
      }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect("joins the detail of over thirteen months ago without changing any total", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-12-23T12:00:00.000Z"));
      yield* runMigrations();
      const sql = yield* SqlClient.SqlClient;
      const gasto = yield* JocaGasto.JocaGasto;
      const assistants = [AssistantId.make("ana"), AssistantId.make("rui")];
      const kinds = [
        { billing: "plan", units: { inputTokens: 900, cachedInputTokens: 300 } },
        { billing: "unsure", units: { outputTokens: 40 } },
        { billing: "plan", units: {} },
        { billing: "free", units: { durationMs: 700 } },
        // A third of a cent each: rounding every row would add up to something else.
        { billing: "paid", units: { images: 1 }, amountMicros: 3_333, currency: "USD" },
        { billing: "paid", units: { inputTokens: 5 } },
      ] as const;
      const days = ["2025-10-02", "2025-10-03", "2025-10-31", "2025-11-01", "2026-12-22"];
      let count = 0;
      for (const day of days) {
        for (const kind of kinds) {
          for (const time of ["00:30", "09:00", "23:45"]) {
            yield* gasto.recordUsage({
              ...kind,
              usageId: `use:${(count += 1)}`,
              feature: count % 2 === 0 ? "routine" : "chat",
              provider: "codex",
              model: `model-${count % 5}`,
              occurredAt: `${day}T${time}:00.000Z`,
              assistantId: assistants[count % 2]!,
            });
          }
        }
      }
      const totals = Effect.forEach(["day", "month", "assistant", "feature"] as const, (groupBy) =>
        gasto
          .summary({ from: "2025-10-01", to: "2026-12-31", groupBy })
          .pipe(Effect.map(({ plan, paid, free, buckets }) => ({ plan, paid, free, buckets }))),
      );
      const rows = sql<{ month: string; rows: number }>`
        SELECT substr(occurred_at, 1, 7) AS month, COUNT(*) AS rows
        FROM joca_usage_records GROUP BY month ORDER BY month
      `;
      const before = yield* totals;
      yield* juntarAntigos(sql, "UTC");
      const after = yield* rows;
      assert.isBelow(after[0]!.rows, 54);
      assert.deepEqual(after.slice(1), [
        { month: "2025-11", rows: 18 },
        { month: "2026-12", rows: 18 },
      ]);
      assert.deepEqual(yield* totals, before);
      yield* juntarAntigos(sql, "UTC");
      assert.deepEqual(yield* rows, after);
    }).pipe(Effect.provide(makeTestLayer())),
  );
});
