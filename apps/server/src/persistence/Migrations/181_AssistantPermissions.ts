import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** What each assistant may do, what it asked for, and whom it already wrote to. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE assistant_permissions (
      permission_id  TEXT PRIMARY KEY,
      assistant_id   TEXT NOT NULL REFERENCES assistants(assistant_id) ON DELETE CASCADE,
      capability     TEXT NOT NULL CHECK (capability IN ('send','publish','delete','pay','buy','access')),
      target         TEXT NOT NULL CHECK (length(target) BETWEEN 1 AND 200),
      effect         TEXT NOT NULL CHECK (effect IN ('allow','deny')),
      source         TEXT NOT NULL CHECK (source IN ('request','settings','legacy')),
      request_id     TEXT,
      granted_by     TEXT NOT NULL,
      granted_at     TEXT NOT NULL,
      revoked_by     TEXT,
      revoked_at     TEXT,
      last_used_at   TEXT,
      CHECK (effect = 'deny' OR capability NOT IN ('pay','buy'))
    )
  `;
  yield* sql`
    CREATE UNIQUE INDEX idx_assistant_permissions_active
      ON assistant_permissions(assistant_id, capability, target) WHERE revoked_at IS NULL
  `;
  yield* sql`
    CREATE TABLE assistant_permission_requests (
      request_id             TEXT PRIMARY KEY,
      assistant_id           TEXT NOT NULL REFERENCES assistants(assistant_id) ON DELETE CASCADE,
      thread_id              TEXT NOT NULL,
      thread_environment_id  TEXT,
      capability             TEXT NOT NULL CHECK (capability IN ('send','publish','delete','pay','buy','access')),
      target                 TEXT NOT NULL,
      tool                   TEXT NOT NULL,
      call_key               TEXT NOT NULL,
      description            TEXT NOT NULL CHECK (length(description) <= 300),
      reason                 TEXT NOT NULL CHECK (reason IN ('permission','new-contact','purchase')),
      contact_hashes_json    TEXT,
      notice_id              TEXT,
      state                  TEXT NOT NULL CHECK (state IN ('open','approved','used','declined','expired')),
      decision               TEXT CHECK (decision IN ('once','always')),
      decided_by             TEXT,
      created_at             TEXT NOT NULL,
      decided_at             TEXT,
      expires_at             TEXT NOT NULL,
      CHECK (decision IS NULL OR decision <> 'always' OR capability NOT IN ('pay','buy'))
    )
  `;
  yield* sql`
    CREATE UNIQUE INDEX idx_assistant_permission_requests_call
      ON assistant_permission_requests(thread_id, call_key) WHERE state IN ('open','approved')
  `;
  yield* sql`
    CREATE INDEX idx_assistant_permission_requests_open
      ON assistant_permission_requests(assistant_id, created_at) WHERE state = 'open'
  `;
  yield* sql`
    CREATE TABLE assistant_contacts (
      assistant_id       TEXT NOT NULL REFERENCES assistants(assistant_id) ON DELETE CASCADE,
      channel            TEXT NOT NULL,
      address_hash       TEXT NOT NULL,
      first_approved_at  TEXT NOT NULL,
      PRIMARY KEY (assistant_id, channel, address_hash)
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE assistants_control (
      singleton     INTEGER PRIMARY KEY CHECK (singleton = 1),
      suspended_at  TEXT,
      suspended_by  TEXT,
      updated_at    TEXT NOT NULL
    )
  `;
});
