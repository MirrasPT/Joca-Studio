/** Lets a chat change the shortcut that dictates in any program, which only the app on the computer can register. */
import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { JocaShortcutReason } from "./jocaAtalhos.ts";
import { KeybindingShortcut } from "./keybindings.ts";

export const JocaVoiceShortcutAsk = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  /** Absent only asks which keys work now. A `null` shortcut turns it off. */
  change: Schema.optionalKey(Schema.Struct({ shortcut: Schema.NullOr(KeybindingShortcut) })),
});
export type JocaVoiceShortcutAsk = typeof JocaVoiceShortcutAsk.Type;

export const JocaVoiceShortcutAsks = Schema.Struct({ asks: Schema.Array(JocaVoiceShortcutAsk) });

export const JocaVoiceShortcutAnswer = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  /** The keys the computer has registered now, whatever was asked. */
  active: Schema.NullOr(KeybindingShortcut),
  /** Set when the asked keys were not taken. */
  problem: Schema.optionalKey(JocaShortcutReason),
  suggestions: Schema.Array(KeybindingShortcut),
});
export type JocaVoiceShortcutAnswer = typeof JocaVoiceShortcutAnswer.Type;
