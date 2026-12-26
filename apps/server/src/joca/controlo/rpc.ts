import * as Effect from "effect/Effect";

import * as JocaControlo from "./JocaControlo.ts";

export const handlers = Effect.succeed({});

/** The computer and session tools share this one instance. */
export const services = JocaControlo.layer;
