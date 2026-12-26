/** Shortcuts that work in any program, all registered by one manager in the desktop app. */
import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { KeybindingShortcut } from "./keybindings.ts";

export const JocaShortcutCommand = Schema.Literals([
  "joca.voice.global",
  "joca.capture.cancel",
  "joca.screen.record",
  "joca.screen.mark",
  "joca.control.stop",
  /** Fixed key of the assistant's window; listed, not changeable. */
  "joca.assistant.talk",
]);
export type JocaShortcutCommand = typeof JocaShortcutCommand.Type;

export const JocaShortcutSetInput = Schema.Struct({
  command: JocaShortcutCommand,
  /** `null` turns the shortcut off. */
  shortcut: Schema.NullOr(KeybindingShortcut),
});
export type JocaShortcutSetInput = typeof JocaShortcutSetInput.Type;

export const JocaShortcutReason = Schema.Literals([
  /** Another program or the system has it. */
  "busy",
  /** Joca Studio already uses it for something else; see `usedBy`. */
  "in-use",
  /** Needs Ctrl, Alt or Cmd, or a function key. */
  "invalid",
  /** This system does not let the app register keys. */
  "unavailable",
]);
export type JocaShortcutReason = typeof JocaShortcutReason.Type;

export const JocaShortcutState = Schema.Struct({
  command: JocaShortcutCommand,
  /** The combination working now. After a refused change it is still the previous one. */
  active: Schema.NullOr(KeybindingShortcut),
  /** False: only presses are seen, so holding the key to talk is not possible. */
  release: Schema.Boolean,
});
export type JocaShortcutState = typeof JocaShortcutState.Type;

export const JocaShortcutSetResult = Schema.Struct({
  registered: Schema.Boolean,
  reason: Schema.optionalKey(JocaShortcutReason),
  usedBy: Schema.optionalKey(Schema.Union([JocaShortcutCommand, Schema.Literal("app")])),
  /** Free combinations, tried just now. Only after "busy" or "in-use". */
  suggestions: Schema.Array(KeybindingShortcut),
  state: JocaShortcutState,
});
export type JocaShortcutSetResult = typeof JocaShortcutSetResult.Type;

export const JocaShortcutFired = Schema.Struct({
  command: JocaShortcutCommand,
  /** `cancel`: the press ended without a release (suspend, lock, shortcut changed). */
  phase: Schema.Literals(["down", "up", "cancel"]),
  /** The same for the `down` and the `up` or `cancel` that ends it. */
  sessionId: TrimmedNonEmptyString,
});
export type JocaShortcutFired = typeof JocaShortcutFired.Type;
