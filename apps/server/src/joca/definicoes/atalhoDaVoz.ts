import {
  JOCA_SETTING_ORIGINS,
  JocaPersonSettingsError,
  type JocaShortcutReason,
  type JocaVoiceShortcutAnswer,
  type KeybindingShortcut,
  type ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import {
  DEFAULT_KEYBINDINGS,
  mergeWithDefaultKeybindings,
  parseKeybindingShortcut,
} from "@t3tools/shared/keybindings";
import * as Effect from "effect/Effect";

import * as Keybindings from "../../keybindings.ts";
import * as JocaAtalhoGlobal from "./JocaAtalhoGlobal.ts";

const COMMAND = "composer.dictation";
const DEFAULT_RULE = DEFAULT_KEYBINDINGS.find((rule) => rule.command === COMMAND)!;
export const DEFAULT_VOICE_SHORTCUT = DEFAULT_RULE.key;

const failed = (detail: string) => (cause?: unknown) =>
  new JocaPersonSettingsError({ detail, cause });

/** The text form the shortcuts file uses, such as `mod+shift+d`. */
function shortcutText(shortcut: KeybindingShortcut): string {
  return [
    shortcut.modKey ? "mod" : "",
    shortcut.metaKey ? "meta" : "",
    shortcut.ctrlKey ? "ctrl" : "",
    shortcut.altKey ? "alt" : "",
    shortcut.shiftKey ? "shift" : "",
    shortcut.key === " " ? "space" : shortcut.key,
  ]
    .filter(Boolean)
    .join("+");
}

const voiceKeys = (bindings: ResolvedKeybindingsConfig) =>
  bindings
    .filter(({ command }) => command === COMMAND)
    .map(({ shortcut }) => shortcutText(shortcut));

const read = Effect.gen(function* () {
  const keybindings = yield* Keybindings.Keybindings;
  const { keybindings: rules } = yield* keybindings.getSnapshot.pipe(
    Effect.mapError(failed("This machine could not read its keyboard shortcuts.")),
  );
  return mergeWithDefaultKeybindings(rules);
});

export const readVoiceShortcut = read.pipe(Effect.map((rules) => voiceKeys(rules).join(", ")));

const parseShortcut = (value: unknown) => {
  const shortcut = typeof value === "string" ? parseKeybindingShortcut(value) : null;
  return shortcut === null
    ? Effect.fail(failed('A shortcut is keys joined with "+", like mod+shift+d.')())
    : Effect.succeed(shortcut);
};

const DEFAULT_GLOBAL = JOCA_SETTING_ORIGINS.jocaGlobalVoiceShortcut.defaultValue;
export const DEFAULT_GLOBAL_VOICE_SHORTCUT = DEFAULT_GLOBAL && shortcutText(DEFAULT_GLOBAL);

const PROBLEMS = {
  busy: "Another program or the system already uses these keys.",
  "in-use": "The app already uses these keys for something else.",
  invalid: "It needs Ctrl, Alt or Cmd, or a function key.",
  unavailable: "This computer does not let the app register keys.",
} as const satisfies Record<JocaShortcutReason, string>;

const activeText = ({ active }: JocaVoiceShortcutAnswer) => active && shortcutText(active);

export const readGlobalVoiceShortcut = Effect.gen(function* () {
  return activeText(yield* (yield* JocaAtalhoGlobal.JocaAtalhoGlobal).ask());
});

/** Changes the keys on the computer itself; `after` is what it says it registered. `null` is the original. */
export const changeGlobalVoiceShortcut = Effect.fn("JocaPreferencias.changeGlobalVoiceShortcut")(
  function* (value: unknown) {
    const shortcut = value === null ? DEFAULT_GLOBAL : yield* parseShortcut(value);
    const computer = yield* JocaAtalhoGlobal.JocaAtalhoGlobal;
    const previous = yield* computer.ask();
    const answer = yield* computer.ask({ shortcut });
    const free = answer.suggestions.map(shortcutText).join(", ");
    return {
      change: {
        before: activeText(previous),
        after: activeText(answer),
        ...(answer.problem === undefined
          ? {}
          : { problem: `${PROBLEMS[answer.problem]}${free ? ` Free now: ${free}.` : ""}` }),
      },
      /** Whether the computer took the earlier keys back. */
      undo: computer.ask({ shortcut: previous.active }).pipe(
        Effect.map(({ problem }) => problem === undefined),
        Effect.orElseSucceed(() => false),
      ),
    };
  },
);

/** Moves the main shortcut, leaves the other combinations, and says what else uses the new keys. */
export const changeVoiceShortcut = Effect.fn("JocaPreferencias.changeVoiceShortcut")(function* (
  value: unknown,
) {
  const shortcut = yield* parseShortcut(value);
  const keybindings = yield* Keybindings.Keybindings;
  const key = shortcutText(shortcut);
  const previous = voiceKeys(yield* read);
  const saveFailed = failed("This machine could not save the keyboard shortcut.");
  if (!previous.includes(key)) {
    const [replaced] = previous;
    yield* keybindings
      .upsertKeybindingRule({
        ...DEFAULT_RULE,
        key,
        ...(replaced === undefined ? {} : { replace: { ...DEFAULT_RULE, key: replaced } }),
      })
      .pipe(Effect.mapError(saveFailed));
  }
  const rules = yield* read;
  return {
    before: previous.join(", "),
    after: voiceKeys(rules).join(", "),
    conflicts: [
      ...new Set(
        rules
          .filter((rule) => rule.command !== COMMAND && shortcutText(rule.shortcut) === key)
          .map((rule) => rule.command as string),
      ),
    ],
  };
});
