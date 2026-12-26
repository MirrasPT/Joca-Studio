import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // Assistant and routine ids intentionally carry no ON DELETE CASCADE: deleting an assistant
  // or routine must never erase its historical spend records.
  yield* sql`
    CREATE TABLE joca_usage_records (
      usage_id             TEXT PRIMARY KEY,
      occurred_at          TEXT NOT NULL,
      feature              TEXT NOT NULL,
      billing              TEXT NOT NULL CHECK (billing IN ('plan', 'paid', 'free', 'unsure')),
      cost_status          TEXT NOT NULL CHECK (cost_status IN ('known', 'free', 'unknown', 'plan')),
      cost_source          TEXT NOT NULL CHECK (cost_source IN ('provider', 'table', 'estimate', 'free', 'plan', 'unknown')),
      assistant_id         TEXT,
      assistant_name       TEXT,
      routine_id           TEXT,
      routine_name         TEXT,
      thread_id            TEXT,
      run_id               TEXT,
      provider             TEXT NOT NULL,
      model                TEXT NOT NULL,
      input_tokens         INTEGER,
      output_tokens        INTEGER,
      cached_input_tokens  INTEGER,
      audio_input_tokens   INTEGER,
      images               INTEGER,
      duration_ms          INTEGER,
      characters           INTEGER,
      calls                INTEGER NOT NULL DEFAULT 1,
      amount_micros        INTEGER,
      currency             TEXT,
      -- 0 while the use is still running: its next report replaces the row.
      settled              INTEGER NOT NULL DEFAULT 1
    )
  `;
  yield* sql`CREATE INDEX idx_joca_usage_occurred ON joca_usage_records(occurred_at)`;
  yield* sql`
    CREATE INDEX idx_joca_usage_assistant
      ON joca_usage_records(assistant_id, occurred_at)
      WHERE assistant_id IS NOT NULL
  `;
  yield* sql`
    CREATE INDEX idx_joca_usage_routine
      ON joca_usage_records(routine_id, occurred_at)
      WHERE routine_id IS NOT NULL
  `;
  yield* sql`
    CREATE INDEX idx_joca_usage_paid
      ON joca_usage_records(occurred_at)
      WHERE billing = 'paid'
  `;

  yield* sql`
    CREATE TABLE joca_budget_reservations (
      reservation_id   TEXT PRIMARY KEY,
      reserved_micros  INTEGER NOT NULL CHECK (reserved_micros >= 0),
      feature          TEXT NOT NULL,
      assistant_id     TEXT,
      routine_id       TEXT,
      created_at       TEXT NOT NULL,
      expires_at       TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE TABLE joca_budget_alerts (
      period       TEXT NOT NULL,
      scope        TEXT NOT NULL,
      limit_ref    TEXT NOT NULL,
      notified_at  TEXT NOT NULL,
      PRIMARY KEY (period, scope, limit_ref)
    ) WITHOUT ROWID
  `;

  yield* sql`
    CREATE TABLE joca_routine_suspensions (
      routine_id      TEXT NOT NULL,
      routine_name    TEXT NOT NULL,
      suspended_at    TEXT NOT NULL,
      reason          TEXT NOT NULL CHECK (reason IN ('usual', 'daily-limit', 'schedule', 'hourly-limit')),
      metric          TEXT NOT NULL CHECK (metric IN ('tokens', 'cost_minor', 'calls')),
      observed_value  INTEGER NOT NULL CHECK (observed_value >= 0),
      baseline_value  INTEGER NOT NULL CHECK (baseline_value >= 0),
      -- When the person said Yes. Null: turned on some other way, or still off.
      accepted_at     TEXT,
      PRIMARY KEY (routine_id, suspended_at)
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE INDEX idx_joca_routine_suspensions_recent
      ON joca_routine_suspensions(suspended_at DESC)
  `;
});
