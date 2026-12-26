import type { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { definirParadoPara } from "../permissoes/politica.ts";

/** Everything stopped by `quem`, with only `doAssistente` answering to an assistant. Gives the resume. */
export const pararTudoDeTeste = Effect.fnUntraced(function* (
  quem: "owner" | "restore",
  doAssistente: ReadonlyArray<ThreadId>,
  desde = "2026-12-01T10:00:00.000Z",
) {
  const sql = yield* SqlClient.SqlClient;
  yield* Effect.acquireRelease(
    Effect.sync(() => definirParadoPara((id) => Effect.succeed(doAssistente.includes(id)))),
    () => Effect.sync(() => definirParadoPara(undefined)),
  );
  yield* sql`
    INSERT INTO assistants_control (singleton, suspended_at, suspended_by, updated_at)
    VALUES (1, ${desde}, ${quem}, ${desde})
  `;
  return { ligar: sql`UPDATE assistants_control SET suspended_at = NULL, suspended_by = NULL` };
});
