// JOCA: COMPUTADOR — computer use embutido: as ferramentas `computer_*` sobre o Cua Driver.
import * as Schema from "effect/Schema";

import {
  JOCA_CONTROL_MAX_MARKS,
  JocaControlLabel,
  JocaControlMarkKind,
  JocaControlPoint,
} from "./jocaControlo.ts";

/** The driver actions an agent may run through `computer_act` and `computer_batch`. */
const COMPUTER_ACTIONS = [
  "launch_app",
  "bring_to_front",
  "click",
  "double_click",
  "right_click",
  "type_text",
  "press_key",
  "hotkey",
  "scroll",
  "drag",
  "set_value",
  "invoke_menu",
] as const;
export const ComputerAction = Schema.Literals(COMPUTER_ACTIONS);
export type ComputerAction = typeof ComputerAction.Type;

const ComputerArgs = Schema.Record(Schema.String, Schema.Unknown).annotate({
  description:
    "The action's arguments: element_token from computer_observe (preferred), or pid + x,y in screenshot pixels; text for type_text; key for press_key; keys (array) for hotkey; direction + amount for scroll; name for launch_app; pid for bring_to_front.",
});

export const ComputerObserveInput = Schema.Struct({
  pid: Schema.optional(
    Schema.Int.annotate({ description: "App process. None: list the open windows." }),
  ),
  windowId: Schema.optional(
    Schema.Int.annotate({ description: "Window of that app, from the list." }),
  ),
  query: Schema.optional(
    Schema.String.annotate({
      description:
        "Case-insensitive text to keep only matching elements (`a|b` for either). Cheapest read; use it when you know what you look for.",
    }),
  ),
  full: Schema.optional(
    Schema.Boolean.annotate({
      description: "Read the whole window again instead of only what changed since your last read.",
    }),
  ),
});
export type ComputerObserveInput = typeof ComputerObserveInput.Type;

export const ComputerObserveResult = Schema.Struct({
  text: Schema.String,
  snapshotId: Schema.optional(Schema.String),
});
export type ComputerObserveResult = typeof ComputerObserveResult.Type;

export const ComputerActInput = Schema.Struct({
  action: ComputerAction,
  args: ComputerArgs,
});
export type ComputerActInput = typeof ComputerActInput.Type;

export const ComputerBatchInput = Schema.Struct({
  steps: Schema.Array(Schema.Struct({ action: ComputerAction, args: ComputerArgs })).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(30),
  ),
});
export type ComputerBatchInput = typeof ComputerBatchInput.Type;

export const ComputerActResult = Schema.Struct({ text: Schema.String });
export type ComputerActResult = typeof ComputerActResult.Type;

/** Where a window goes in a monitor's free area: halves, corners, thirds or all of it. */
export const ComputerWindowSlot = Schema.Literals([
  "full",
  "left",
  "right",
  "top",
  "bottom",
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
  "left-third",
  "middle-third",
  "right-third",
  "left-two-thirds",
  "right-two-thirds",
]);
export type ComputerWindowSlot = typeof ComputerWindowSlot.Type;

export const ComputerWindowInput = Schema.Struct({
  windows: Schema.Array(
    Schema.Struct({
      pid: Schema.Int,
      windowId: Schema.optional(Schema.Int),
      slot: Schema.optional(ComputerWindowSlot),
      x: Schema.optional(Schema.Int),
      y: Schema.optional(Schema.Int),
      width: Schema.optional(Schema.Int),
      height: Schema.optional(Schema.Int),
      front: Schema.optional(Schema.Boolean),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
  monitor: Schema.optional(
    Schema.Int.annotate({ description: "Monitor for slot. Default: the one the window is on." }),
  ),
});
export type ComputerWindowInput = typeof ComputerWindowInput.Type;

export const ComputerScreenshotInput = Schema.Struct({
  pid: Schema.optional(Schema.Int.annotate({ description: "App process. None: whole screen." })),
  windowId: Schema.optional(Schema.Int),
  maxSize: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 320, maximum: 1920 })).annotate({
      description: "Longest edge in pixels. Default 1280.",
    }),
  ),
});
export type ComputerScreenshotInput = typeof ComputerScreenshotInput.Type;

export const ComputerScreenshotResult = Schema.Struct({
  pid: Schema.optional(Schema.Int),
  windowId: Schema.optional(Schema.Int),
  captureId: Schema.optional(Schema.String),
  screenshot: Schema.Struct({
    mimeType: Schema.Literal("image/png"),
    data: Schema.String,
    width: Schema.Int,
    height: Schema.Int,
  }),
});
export type ComputerScreenshotResult = typeof ComputerScreenshotResult.Type;

const ComputerMark = Schema.Struct({
  kind: JocaControlMarkKind,
  element_token: Schema.optional(Schema.String),
  points: Schema.optional(Schema.Array(JocaControlPoint).check(Schema.isMaxLength(2))),
  label: Schema.optional(JocaControlLabel),
});

export const ComputerAnnotateInput = Schema.Struct({
  pid: Schema.Int,
  windowId: Schema.optional(Schema.Int),
  marks: Schema.Array(ComputerMark).check(Schema.isMaxLength(JOCA_CONTROL_MAX_MARKS)),
  userAsked: Schema.optional(
    Schema.Boolean.annotate({ description: "The user asked you to show them on their screen." }),
  ),
});
export type ComputerAnnotateInput = typeof ComputerAnnotateInput.Type;
