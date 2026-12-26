import * as Schema from "effect/Schema";

import { JocaTimeOfDay } from "./jocaDefinicoes.ts";

/** Closing the main window: keep the app working behind its icon, or stop everything. */
/** The hours with no sound or pop-up. It may run past midnight. */
export const JocaQuietHours = Schema.Struct({ start: JocaTimeOfDay, end: JocaTimeOfDay });
export type JocaQuietHours = typeof JocaQuietHours.Type;

export const JocaCloseAction = Schema.Literals(["background", "quit"]);
export type JocaCloseAction = typeof JocaCloseAction.Type;

/** `icon` false: this desktop shows no icon, so closing the window also quits the app. */
export const JocaCloseState = Schema.Struct({
  action: JocaCloseAction,
  icon: Schema.Boolean,
});
export type JocaCloseState = typeof JocaCloseState.Type;

/** What still calls the person during quiet hours. */
export const JocaQuietException = Schema.Literals(["alarm", "needsYou", "payment"]);
export type JocaQuietException = typeof JocaQuietException.Type;

/** A notice shown by the desktop system. `actions` are its buttons, the one that goes ahead first. */
export const JocaNoticeToast = Schema.Struct({
  id: Schema.String,
  /** The request it shows, handed back with the button. */
  seen: Schema.String,
  title: Schema.String,
  body: Schema.String,
  actions: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })),
  silent: Schema.Boolean,
  /** It waits for an answer, so it stays on screen. */
  stays: Schema.Boolean,
});
export type JocaNoticeToast = typeof JocaNoticeToast.Type;

/** `action` null: the person clicked the notice itself. */
export interface JocaNoticeToastAction {
  readonly id: string;
  readonly seen: string;
  readonly action: string | null;
}
