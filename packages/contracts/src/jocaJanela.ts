/** The small always-on-top window shared by voice, recording, live and computer control. */
import * as Schema from "effect/Schema";

import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

const OverlayId = TrimmedNonEmptyString.check(Schema.isMaxLength(200));

export const JocaOverlayMode = Schema.Literals(["voice", "recording", "live", "control"]);
export type JocaOverlayMode = typeof JocaOverlayMode.Type;

export const JocaOverlayButton = Schema.Struct({
  action: TrimmedNonEmptyString.check(Schema.isMaxLength(60)),
  /** Already in the person's language. */
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(40)),
  tone: Schema.optionalKey(Schema.Literals(["plain", "primary", "danger"])),
  /** Pressing it also brings the app's main window to the front. */
  reveal: Schema.optionalKey(Schema.Boolean),
});
export type JocaOverlayButton = typeof JocaOverlayButton.Type;

/** What a session shows. Texts arrive translated; without buttons the row lets the mouse through. */
const JocaOverlayEdit = Schema.Struct({
  /** Sent with the new text; `<action>:start` and `<action>:cancel` say the rewriting began or ended. */
  action: JocaOverlayButton.fields.action,
  label: JocaOverlayButton.fields.label,
  save: JocaOverlayButton.fields.label,
  cancel: JocaOverlayButton.fields.label,
  /** What the field starts with. */
  text: Schema.String.check(Schema.isMaxLength(2_000)),
});

export const JocaOverlayView = Schema.Struct({
  title: Schema.String.check(Schema.isMaxLength(120)),
  detail: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(300))),
  /** Time already counted, in ms. It keeps counting in the window until `paused`. */
  elapsedMs: Schema.optionalKey(NonNegativeInt),
  /** Sound level, 0 to 1. */
  level: Schema.optionalKey(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
  buttons: Schema.optionalKey(Schema.Array(JocaOverlayButton).check(Schema.isMaxLength(4))),
  /** Live captions. A row with them is taller and keeps its height while they change. */
  captions: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        label: Schema.String.check(Schema.isMaxLength(40)),
        text: Schema.String.check(Schema.isMaxLength(300)),
      }),
    ).check(Schema.isMaxLength(2)),
  ),
  /** Lets the person rewrite a text of the row; only while typing does the window take the keyboard. */
  edit: Schema.optionalKey(JocaOverlayEdit),
  /** What closing the window means for this row, sent like a button. */
  closeAction: Schema.optionalKey(JocaOverlayButton.fields.action),
  /** Closes the session by itself after this long, for "Pasted" or "Copied". */
  closeAfterMs: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60_000 })),
  ),
});
export type JocaOverlayView = typeof JocaOverlayView.Type;

export const JocaOverlaySession = Schema.Struct({
  sessionId: OverlayId,
  /** Grows with each change; an older one is ignored. */
  revision: NonNegativeInt,
  /** The area that opened it. */
  owner: TrimmedNonEmptyString.check(Schema.isMaxLength(40)),
  /** Empty ends the session. Dropping one mode keeps the others. */
  modes: Schema.Array(JocaOverlayMode).check(Schema.isMaxLength(4)),
  /** Opaque to the window: a chat, a program or a screen area. */
  target: Schema.NullOr(Schema.String.check(Schema.isMaxLength(400))),
  paused: Schema.Boolean,
  view: JocaOverlayView,
});
export type JocaOverlaySession = typeof JocaOverlaySession.Type;

export const JocaOverlaySyncResult = Schema.Struct({
  /** False: nothing is on screen for this session, and `reason` says why unless it just ended. */
  shown: Schema.Boolean,
  revision: NonNegativeInt,
  reason: Schema.optionalKey(Schema.Literals(["stale", "unavailable"])),
});
export type JocaOverlaySyncResult = typeof JocaOverlaySyncResult.Type;

/** A session changed, ended (`modes` empty) or had a button pressed (`action`). */
export const JocaOverlayState = Schema.Struct({
  sessionId: OverlayId,
  revision: NonNegativeInt,
  owner: JocaOverlaySession.fields.owner,
  modes: JocaOverlaySession.fields.modes,
  target: JocaOverlaySession.fields.target,
  paused: Schema.Boolean,
  action: Schema.optionalKey(JocaOverlayButton.fields.action),
  /** With the action of an `edit`: the new text. */
  text: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2_000))),
});
export type JocaOverlayState = typeof JocaOverlayState.Type;

export const JocaOverlayAction = Schema.Struct({
  sessionId: OverlayId,
  action: JocaOverlayButton.fields.action,
  text: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2_000))),
});
export type JocaOverlayAction = typeof JocaOverlayAction.Type;
