// JOCA: ROT — the routine and proactivity schemas the settings read, kept apart from
// `jocaRotinas.ts` so `settings.ts` does not import the scheduled-task graph (a cycle back to `server.ts`).
import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const JocaTimeOfDay = TrimmedNonEmptyString.check(
  Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/),
);
export type JocaTimeOfDay = typeof JocaTimeOfDay.Type;

// JOCA: JOCA-V2 — how proactive JOCA is (Onda 4), kept in the server settings.
export const JocaProactivity = Schema.Struct({
  level: Schema.Literals(["passive", "balanced", "proactive"]),
  wakeOnWorkerDone: Schema.Boolean,
  wakeOnWorkerBlocked: Schema.Boolean,
  wakeOnRoutines: Schema.Boolean,
  autoNudgeStalled: Schema.Boolean,
  maxProactivePerHour: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 })),
});
// JOCA: JOCA-V2
export type JocaProactivity = typeof JocaProactivity.Type;

// JOCA: JOCA-V2
// JOCA: LIMPO — born clean: every made routine is off and stalled chats aren't nudged; JOCA still
// answers for work the owner gave it (a worker finished or blocked, a routine's result).
export const JOCA_PROACTIVITY_DEFAULT: JocaProactivity = {
  level: "balanced",
  wakeOnWorkerDone: true,
  wakeOnWorkerBlocked: true,
  wakeOnRoutines: true,
  autoNudgeStalled: false,
  maxProactivePerHour: 6,
};

export const JocaDecisionProvider = Schema.Literals(["plan", "jev", "openai", "gemini"]);
export type JocaDecisionProvider = typeof JocaDecisionProvider.Type;
