import type { ScheduledTaskId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

import type { RoutineAnomaly } from "./anomalia.ts";

/** Why the brake last stopped this routine, until the person says Yes to it. Null: nothing to answer. */
export const paragemPorResponder = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  routineId: ScheduledTaskId,
) {
  const [ultima] = yield* sql<
    RoutineAnomaly & { readonly suspendedAt: string; readonly acceptedAt: string | null }
  >`
    SELECT reason, metric, observed_value AS "observedValue", baseline_value AS "baselineValue",
      suspended_at AS "suspendedAt", accepted_at AS "acceptedAt"
    FROM joca_routine_suspensions
    WHERE routine_id = ${routineId}
    ORDER BY suspended_at DESC LIMIT 1
  `;
  return ultima === undefined || ultima.acceptedAt !== null ? null : ultima;
});

/** The person's Yes: from here on, the level that stopped it is one they accept. */
export const aceitarParagem = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  routineId: ScheduledTaskId,
) {
  yield* sql`
    UPDATE joca_routine_suspensions SET accepted_at = ${DateTime.formatIso(yield* DateTime.now)}
    WHERE routine_id = ${routineId} AND accepted_at IS NULL AND suspended_at = (
      SELECT MAX(suspended_at) FROM joca_routine_suspensions WHERE routine_id = ${routineId}
    )
  `;
});
