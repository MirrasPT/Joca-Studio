import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";

import { dayReader, monthOf, startOfDay } from "./dias.ts";

const KEEP_MONTHS = 13;
/** Marks a row that stands for a whole day. */
const PREFIX = "day:";

interface DayRow {
  readonly feature: string;
  readonly billing: string;
  readonly cost_status: string;
  readonly cost_source: string;
  readonly assistant_id: string | null;
  readonly assistant_name: string | null;
  readonly currency: string | null;
  readonly without_tokens: number;
  readonly input_tokens: number | null;
  readonly output_tokens: number | null;
  readonly cached_input_tokens: number | null;
  readonly audio_input_tokens: number | null;
  readonly images: number | null;
  readonly duration_ms: number | null;
  readonly characters: number | null;
  readonly calls: number;
  readonly amount_micros: number | null;
}

/**
 * Joins the detail of over 13 months ago into one total per day, feature and assistant. What tells
 * plan, paid, free and unknown apart stays apart, so no total changes.
 */
export const juntarAntigos = Effect.fn("JocaGasto.juntarAntigos")(function* (
  sql: SqlClient.SqlClient,
  timeZone: string,
) {
  const dayOf = dayReader(timeZone);
  const cutoff = monthOf(
    DateTime.subtract(yield* DateTime.now, { months: KEEP_MONTHS }),
    timeZone,
  ).start;
  for (;;) {
    const [oldest] = yield* sql<{ occurred_at: string | null }>`
      SELECT MIN(occurred_at) AS occurred_at FROM joca_usage_records
      WHERE occurred_at < ${cutoff} AND usage_id NOT LIKE ${`${PREFIX}%`}
    `;
    const instant = Option.getOrUndefined(DateTime.make(oldest?.occurred_at ?? ""));
    if (instant === undefined) return;
    const day = dayOf(DateTime.toEpochMillis(instant));
    const from = startOfDay(day, timeZone);
    const to = startOfDay(day, timeZone, 1);
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const totals = yield* sql<DayRow>`
          SELECT feature, billing, cost_status, cost_source, assistant_id, currency,
            MAX(assistant_name) AS assistant_name,
            (input_tokens IS NULL AND output_tokens IS NULL) AS without_tokens,
            SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens,
            SUM(cached_input_tokens) AS cached_input_tokens,
            SUM(audio_input_tokens) AS audio_input_tokens, SUM(images) AS images,
            SUM(duration_ms) AS duration_ms, SUM(characters) AS characters, SUM(calls) AS calls,
            SUM(amount_micros) AS amount_micros
          FROM joca_usage_records
          WHERE occurred_at >= ${from} AND occurred_at < ${to}
          GROUP BY feature, billing, cost_status, cost_source, assistant_id, currency,
            without_tokens
        `;
        yield* sql`
          DELETE FROM joca_usage_records WHERE occurred_at >= ${from} AND occurred_at < ${to}
        `;
        yield* Effect.forEach(
          totals,
          ({ without_tokens: _, ...total }, index) => sql`
            INSERT INTO joca_usage_records ${sql.insert({
              ...total,
              usage_id: `${PREFIX}${from}:${index}`,
              occurred_at: from,
              provider: "archive",
              model: "archive",
            })}
          `,
          { discard: true },
        );
      }),
    );
  }
});
