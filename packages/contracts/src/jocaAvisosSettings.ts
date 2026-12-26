import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { JocaCloseAction } from "./jocaAvisos.ts";

export const clientFields = {
  jocaCloseAction: JocaCloseAction.pipe(
    Schema.withDecodingDefault(Effect.succeed("background" as const)),
  ),
};

/** Quiet hours, what still gets through and who is muted follow the person: see `jocaOrigem.ts`. */
export const serverFields = {};

export const patchFields = {};

export const projectFields = {};
