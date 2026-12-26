import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  JocaRoutineError,
  JocaRoutineMissedDecideInput,
  JocaRoutineMissedDecideResult,
} from "./jocaRotinas.ts";

export const methods = { jocaRoutineMissedDecide: "joca.routineMissedDecide" } as const;

export const rpcs = [
  Rpc.make(methods.jocaRoutineMissedDecide, {
    payload: JocaRoutineMissedDecideInput,
    success: JocaRoutineMissedDecideResult,
    error: Schema.Union([JocaRoutineError, EnvironmentAuthorizationError]),
  }),
] as const;
