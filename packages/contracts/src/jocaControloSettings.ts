import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { KeybindingShortcut } from "./keybindings.ts";

export const clientFields = {
  /** The combination that stops computer control on this computer; `null` is the default one. */
  jocaControlStopShortcut: Schema.NullOr(KeybindingShortcut).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
};

export const serverFields = {};

export const patchFields = {};

export const projectFields = {};
