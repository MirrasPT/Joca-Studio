// Joca Studio — the assistants' computer: one Linux per machine, one screen per assistant.
import * as Schema from "effect/Schema";

import { AssistantId, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** What this machine lacks, and who can install it. The app never installs it by itself. */
export const JocaVirtualMissing = Schema.Struct({
  what: Schema.Literals(["wsl", "bubblewrap", "userNamespaces", "lima", "platform"]),
  /** To copy into a terminal; null when there is nothing to run. */
  command: Schema.NullOr(Schema.String),
  needsAdmin: Schema.Boolean,
});
export type JocaVirtualMissing = typeof JocaVirtualMissing.Type;

/** A folder of the machine the assistants see, as `Shared/<name>`. */
export const JocaVirtualShare = Schema.Struct({
  path: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  writable: Schema.Boolean,
});
export type JocaVirtualShare = typeof JocaVirtualShare.Type;

export const JocaVirtualStatus = Schema.Struct({
  state: Schema.Literals(["unavailable", "absent", "installing", "stopped", "running"]),
  missing: Schema.NullOr(JocaVirtualMissing),
  /** To say before downloading anything. */
  downloadBytes: NonNegativeInt,
  installedBytes: NonNegativeInt,
  /** What it takes on disk now; null when it cannot be measured. */
  diskBytes: Schema.NullOr(NonNegativeInt),
  /** Only while installing. `percent` is null in steps that give none. */
  progress: Schema.NullOr(
    Schema.Struct({
      /** `create` fetches the base system and makes the computer; `packages` adds the browser. */
      step: Schema.Literals(["create", "packages"]),
      percent: Schema.NullOr(NonNegativeInt),
    }),
  ),
  /**
   * The assistants whose screen is open. One that lives on another machine, and uses this one, is
   * named `remote_<key>_<its id>` (`screenOwner` reads it back).
   */
  screens: Schema.Array(AssistantId),
  /** The screens the person holds: their assistant waits until they are given back. */
  inControl: Schema.Array(AssistantId),
  /** Memory the computer takes now; null while it is off. */
  memoryBytes: Schema.NullOr(NonNegativeInt),
  shares: Schema.Array(JocaVirtualShare),
  /** Why the last installation failed. */
  error: Schema.NullOr(Schema.String),
});
export type JocaVirtualStatus = typeof JocaVirtualStatus.Type;

export const JocaVirtualComputerInput = Schema.Struct({
  /** `remove` deletes the computer and every saved login in it. */
  action: Schema.Literals(["setup", "start", "stop", "remove"]),
});
export type JocaVirtualComputerInput = typeof JocaVirtualComputerInput.Type;

export const JocaVirtualSharesInput = Schema.Struct({
  shares: Schema.Array(
    Schema.Struct({ path: TrimmedNonEmptyString, writable: Schema.Boolean }),
  ).check(Schema.isMaxLength(20)),
});
export type JocaVirtualSharesInput = typeof JocaVirtualSharesInput.Type;

export const JocaVirtualSessionInput = Schema.Struct({
  assistantId: AssistantId,
  /** `take` opens the screen if needed and hands the mouse and keyboard to the person. */
  action: Schema.Literals(["open", "take", "release", "close"]),
});
export type JocaVirtualSessionInput = typeof JocaVirtualSessionInput.Type;

export const JocaVirtualScreenInput = Schema.Struct({ assistantId: AssistantId });
export type JocaVirtualScreenInput = typeof JocaVirtualScreenInput.Type;

export const JocaVirtualScreen = Schema.Struct({
  assistantId: AssistantId,
  /** A JPEG of the whole screen, in base64. */
  jpeg: Schema.String,
  width: NonNegativeInt,
  height: NonNegativeInt,
  /** Of the browser's window: the page the assistant is on. */
  title: Schema.String,
});
export type JocaVirtualScreen = typeof JocaVirtualScreen.Type;

const Coordinate = NonNegativeInt;

/** One thing done with a screen's mouse or keyboard. Coordinates are pixels of the screen. */
export const JocaVirtualAction = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("click"),
    x: Coordinate,
    y: Coordinate,
    button: Schema.optionalKey(Schema.Literals(["left", "middle", "right"])),
    count: Schema.optionalKey(Schema.Literals([1, 2])),
  }),
  Schema.Struct({ op: Schema.Literal("move"), x: Coordinate, y: Coordinate }),
  /** `down` is in notches of the wheel, negative to go up. */
  Schema.Struct({ op: Schema.Literal("scroll"), x: Coordinate, y: Coordinate, down: Schema.Int }),
  Schema.Struct({
    op: Schema.Literal("type"),
    text: Schema.String.check(Schema.isMaxLength(5_000)),
  }),
  /** As xdotool names them: `Return`, `ctrl+l`. */
  Schema.Struct({ op: Schema.Literal("key"), keys: TrimmedNonEmptyString }),
  Schema.Struct({ op: Schema.Literal("navigate"), url: TrimmedNonEmptyString }),
]);
export type JocaVirtualAction = typeof JocaVirtualAction.Type;

export const JocaVirtualInputInput = Schema.Struct({
  assistantId: AssistantId,
  action: JocaVirtualAction,
});
export type JocaVirtualInputInput = typeof JocaVirtualInputInput.Type;

const Ref = NonNegativeInt;

/**
 * One command of an assistant on its own screen. It reaches the page alone, never the browser
 * around it. Also what a linked machine sends to the machine that shows the screen.
 */
export const JocaVirtualCommand = Schema.Union([
  Schema.Struct({ op: Schema.Literal("look") }),
  Schema.Struct({ op: Schema.Literal("picture") }),
  /** Says what an action would press: a control, a point, or what Enter reaches. */
  Schema.Struct({
    op: Schema.Literal("aim"),
    ref: Schema.optionalKey(Ref),
    x: Schema.optionalKey(Coordinate),
    y: Schema.optionalKey(Coordinate),
    focused: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    op: Schema.Literal("press"),
    x: Coordinate,
    y: Coordinate,
    label: Schema.String,
    count: Schema.optionalKey(Schema.Literals([1, 2])),
    /** What `aim` read there. Without it, or once it changed, nothing is pressed. */
    seen: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ op: Schema.Literal("focus"), ref: Ref }),
  Schema.Struct({
    op: Schema.Literal("insert"),
    text: Schema.String.check(Schema.isMaxLength(5_000)),
  }),
  Schema.Struct({
    op: Schema.Literal("keys"),
    keys: TrimmedNonEmptyString,
    /** As in `press`, for a key that presses what has the keyboard. */
    seen: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ op: Schema.Literal("wheel"), down: Schema.Int }),
  Schema.Struct({
    op: Schema.Literal("goto"),
    url: TrimmedNonEmptyString.check(Schema.isMaxLength(4_000)),
  }),
  Schema.Struct({ op: Schema.Literal("back") }),
]);
export type JocaVirtualCommand = typeof JocaVirtualCommand.Type;

export const JocaScreenActInput = Schema.Struct({
  action: Schema.Literals(["open", "back", "click", "type", "key", "scroll"]),
  url: Schema.optional(Schema.String),
  /** A control's number, as `joca_screen_observe` tags it. */
  ref: Schema.optional(Ref),
  x: Schema.optional(Coordinate),
  y: Schema.optional(Coordinate),
  count: Schema.optional(Schema.Literals([1, 2])),
  text: Schema.optional(Schema.String),
  key: Schema.optional(Schema.String),
  /** Notches of the wheel, negative to go up. */
  down: Schema.optional(Schema.Int),
});
export type JocaScreenActInput = typeof JocaScreenActInput.Type;

export const JocaScreenResult = Schema.Struct({
  url: Schema.String,
  title: Schema.String,
  text: Schema.optional(Schema.String),
});
export type JocaScreenResult = typeof JocaScreenResult.Type;

export const JocaScreenScreenshotResult = Schema.Struct({
  url: Schema.String,
  title: Schema.String,
  note: Schema.optional(Schema.String),
  screenshot: Schema.Struct({
    mimeType: Schema.Literal("image/jpeg"),
    data: Schema.String,
    width: NonNegativeInt,
    height: NonNegativeInt,
  }),
});

export class JocaVirtualError extends Schema.TaggedError<JocaVirtualError>()("JocaVirtualError", {
  reason: Schema.Literals([
    "unavailable",
    "notInstalled",
    "busy",
    "lowMemory",
    "shareRefused",
    "noScreen",
    "notInControl",
    "personInControl",
    "failed",
  ]),
  /** For `failed` and `shareRefused`: what exactly, for whoever reads the log. */
  detail: Schema.optional(Schema.String),
}) {
  override get message(): string {
    switch (this.reason) {
      case "unavailable":
        return "This computer is missing something the assistants' computer needs.";
      case "notInstalled":
        return "The assistants' computer is not set up yet.";
      case "busy":
        return "The assistants' computer is being set up. Wait for it to finish.";
      case "lowMemory":
        return "Not enough free memory to open another screen. Close some programs and try again.";
      case "shareRefused":
        return "That folder cannot be shared: it holds the app's data, saved passwords or the whole disk.";
      case "noScreen":
        return "That assistant has no screen open.";
      case "notInControl":
        return "Take control of the screen first.";
      case "personInControl":
        return "The user is using this screen. Wait for them to give it back.";
      case "failed":
        return "The assistants' computer did not answer. Try again.";
    }
  }
}

const REMOTE_SCREEN = /^remote_[0-9a-f]{8}_(.+)$/;

/** Whose screen a key of `screens` is, and whether that assistant lives on another machine. */
export const screenOwner = (
  screen: string,
): { readonly assistantId: string; readonly remote: boolean } => {
  const inside = REMOTE_SCREEN.exec(screen)?.[1];
  return inside === undefined
    ? { assistantId: screen, remote: false }
    : { assistantId: inside, remote: true };
};
