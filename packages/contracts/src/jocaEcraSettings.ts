import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { KeybindingShortcut } from "./keybindings.ts";

const OptionalShortcut = Schema.NullOr(KeybindingShortcut);

/** `jocaScreenPreparation` follows the person (`jocaOrigem.ts`). Device-local settings live here. */
export const clientFields = {
  jocaScreenRecordShortcut: OptionalShortcut.pipe(Schema.withDecodingDefault(Effect.succeed(null))),
  jocaScreenMarkShortcut: OptionalShortcut.pipe(Schema.withDecodingDefault(Effect.succeed(null))),
  /** Local acknowledgement of the first-time notice showing where the video goes. */
  jocaScreenCloudNoticeAck: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /** The same, for Antigravity: accepting one says nothing about the other. */
  jocaScreenAntigravityNoticeAck: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
};

export const serverFields = {};

export const patchFields = {};

export const projectFields = {};
