import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  JocaBotError,
  JocaBotPromoteInput,
  JocaBotPromoteResult,
  JocaBotsElsewhere,
  JocaBotsElsewhereInput,
  JocaBotsHeld,
} from "./jocaBots.ts";

export const methods = {
  jocaBotPromote: "joca.botPromote",
  jocaBotsHeldSubscribe: "joca.botsHeldSubscribe",
  jocaBotsElsewhere: "joca.botsElsewhere",
} as const;

export const rpcs = [
  Rpc.make(methods.jocaBotPromote, {
    payload: JocaBotPromoteInput,
    success: JocaBotPromoteResult,
    error: Schema.Union([JocaBotError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(methods.jocaBotsHeldSubscribe, {
    payload: Schema.Struct({}),
    success: JocaBotsHeld,
    error: EnvironmentAuthorizationError,
    stream: true,
  }),
  Rpc.make(methods.jocaBotsElsewhere, {
    payload: JocaBotsElsewhereInput,
    success: JocaBotsElsewhere,
    error: Schema.Union([JocaBotError, EnvironmentAuthorizationError]),
  }),
] as const;
