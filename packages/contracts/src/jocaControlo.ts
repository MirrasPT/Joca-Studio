/** Computer control: who is driving this computer, and what the owner told it. */
import * as Schema from "effect/Schema";

import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import type { KeybindingShortcut } from "./keybindings.ts";

/** `separate`: programs driven from behind, never brought to the front. `together`: same screen. */
export const JocaControlMode = Schema.Literals(["separate", "together"]);
export type JocaControlMode = typeof JocaControlMode.Type;

export const JocaControlSession = Schema.Struct({
  sessionId: TrimmedNonEmptyString,
  threadId: TrimmedNonEmptyString,
  /** The assistant's name, or the chat's title. */
  name: Schema.String,
  /** What the agent last asked for, and how often the owner had picked by then. */
  asked: Schema.NullOr(Schema.Struct({ mode: JocaControlMode, clicks: NonNegativeInt })),
  /** The window the last action touched; the desktop watches it for the owner's own input. */
  target: Schema.NullOr(Schema.Struct({ app: Schema.String, windowId: Schema.NullOr(Schema.Int) })),
});
export type JocaControlSession = typeof JocaControlSession.Type;

/**
 * Written only by the desktop app and read by the server before every driver call, so the owner
 * stops it even while the server is stuck.
 */
export const JocaControlOwner = Schema.Struct({
  /** Grows with each Stop: a call that started before one never runs. */
  stops: NonNegativeInt,
  stopped: Schema.Boolean,
  /** The owner is using the window an agent is working on. */
  paused: Schema.Boolean,
  /** By chat: the mode the owner picked. Forgotten when the chat's turn ends. */
  modes: Schema.Record(Schema.String, JocaControlMode),
  /** By chat: grows with each click on its mode button, so a later click beats the agent. */
  clicks: Schema.optionalKey(Schema.Record(Schema.String, NonNegativeInt)),
  /** The real mouse, lent to one chat for one window until `until` (epoch ms). */
  mouse: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({ threadId: Schema.String, windowId: Schema.Int, until: Schema.Finite }),
    ),
  ),
});
export type JocaControlOwner = typeof JocaControlOwner.Type;

/**
 * The mode in force. Only the owner can turn «together» on: an agent asking for it changes nothing,
 * while its asking to stay apart counts until the owner presses the button again.
 */
export const jocaControlMode = (
  owner: JocaControlOwner,
  { threadId, asked }: JocaControlSession,
): JocaControlMode =>
  asked?.mode === "separate" && asked.clicks === (owner.clicks?.[threadId] ?? 0)
    ? "separate"
    : (owner.modes[threadId] ?? "separate");

/** The agent asked to work together and the owner has not picked since. */
export const jocaControlAsksTogether = (
  owner: JocaControlOwner,
  session: JocaControlSession,
): boolean =>
  jocaControlMode(owner, session) === "separate" &&
  session.asked?.mode === "together" &&
  session.asked.clicks === (owner.clicks?.[session.threadId] ?? 0);

export const JOCA_CONTROL_OWNER_FILE = "joca-controlo.json";

/** The emergency stop until the person picks another. */
export const JOCA_CONTROL_DEFAULT_STOP_SHORTCUT: KeybindingShortcut = {
  key: "escape",
  ctrlKey: true,
  altKey: true,
  shiftKey: true,
  metaKey: false,
  modKey: false,
};

/** How long the owner lends the mouse for, at most. */
export const JOCA_CONTROL_MOUSE_MS = 30_000;

/** `take` it once approved, then `act` and `rest` around each action, then `release`. */
export const JocaControlMouseStep = Schema.Struct({
  step: Schema.Literals(["take", "act", "rest", "release"]),
  threadId: TrimmedNonEmptyString,
  windowId: Schema.optionalKey(Schema.Int),
});
export type JocaControlMouseStep = typeof JocaControlMouseStep.Type;

/** A spot on the screen, in the coordinates the driver uses (physical pixels on Windows). */
export const JocaControlPoint = Schema.Struct({ x: Schema.Finite, y: Schema.Finite });
export type JocaControlPoint = typeof JocaControlPoint.Type;

/** A window's place on the screen, in the same coordinates. */
export const JocaControlRect = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});
export type JocaControlRect = typeof JocaControlRect.Type;

/** A monitor's area free of taskbars, in the driver's coordinates, and how much it is scaled. */
export const JocaControlMonitor = Schema.Struct({
  ...JocaControlRect.fields,
  scale: Schema.Finite,
  primary: Schema.Boolean,
});
export type JocaControlMonitor = typeof JocaControlMonitor.Type;

/** `arrow`: from, to. `circle`, `box`: two opposite corners. `note`: where it goes. */
export const JocaControlMarkKind = Schema.Literals(["arrow", "circle", "box", "note"]);
export type JocaControlMarkKind = typeof JocaControlMarkKind.Type;

export const JocaControlLabel = Schema.String.check(Schema.isMaxLength(120));
export const JOCA_CONTROL_MAX_MARKS = 12;

/** Something the agent drew over a window to show the person. */
export const JocaControlMark = Schema.Struct({
  kind: JocaControlMarkKind,
  points: Schema.Array(JocaControlPoint),
  label: Schema.optionalKey(JocaControlLabel),
});
export type JocaControlMark = typeof JocaControlMark.Type;

/**
 * What a chat shows on the screen. The cursor goes when the turn ends, a pause or Stop; the marks
 * stay a while after the turn, until the person is done with them.
 */
export const JocaControlDraw = Schema.Struct({
  threadId: TrimmedNonEmptyString,
  /** Where the next action lands. */
  cursor: Schema.optionalKey(JocaControlPoint),
  /** Replaces what the chat drew before. */
  marks: Schema.optionalKey(Schema.Array(JocaControlMark)),
  /** The person asked to be shown, so the marks also appear in «separate» mode. */
  asked: Schema.optionalKey(Schema.Boolean),
  /** The window the marks are on: their labels stay over it, and they go if it moves or closes. */
  bounds: Schema.optionalKey(JocaControlRect),
  windowId: Schema.optionalKey(Schema.Int),
});
export type JocaControlDraw = typeof JocaControlDraw.Type;

/** The server's full list of sessions, sent on each change. */
export const JocaControlDesktopPedido = Schema.Struct({
  ownerFile: TrimmedNonEmptyString,
  sessions: Schema.Array(JocaControlSession),
  /** «Travar tudo»: cut the action in flight and drop the ones waiting, without latching Stop. */
  halt: Schema.optionalKey(Schema.Boolean),
  /** Chats whose turn ended: what the owner picked for them is over. */
  ended: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  /** Chats whose drawings come down: the person wrote to them, or the agent took them down. */
  clear: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  mouse: Schema.optionalKey(JocaControlMouseStep),
  draw: Schema.optionalKey(JocaControlDraw),
  /** A window about to be moved: remember where it was and take it out of minimised or maximised. */
  arrange: Schema.optionalKey(
    Schema.Struct({ threadId: TrimmedNonEmptyString, windowId: Schema.Int, pid: Schema.Int }),
  ),
  /** That window was moved: where it is now is where the agent left it. */
  arranged: Schema.optionalKey(
    Schema.Struct({ threadId: TrimmedNonEmptyString, windowId: Schema.Int }),
  ),
});
export type JocaControlDesktopPedido = typeof JocaControlDesktopPedido.Type;

export const JocaControlDesktopResposta = Schema.Struct({
  /** False: the desktop cannot offer the Stop shortcut, so control must not start. */
  ready: Schema.Boolean,
  /**
   * `busy`: the owner is still moving the mouse. `mouse`: it is not lent. `window`: it cannot be
   * remembered, so it is not moved.
   */
  reason: Schema.optionalKey(
    Schema.Literals(["shortcut", "unavailable", "file", "busy", "mouse", "window"]),
  ),
  /** The combination that was refused, as the person reads it. */
  shortcut: Schema.optionalKey(Schema.String),
  /** The desktop app's own processes, which no agent may drive or read. */
  pids: Schema.optionalKey(Schema.Array(Schema.Int)),
  /** Where windows may go. Only where the app can put them back as they were. */
  monitors: Schema.optionalKey(Schema.Array(JocaControlMonitor)),
});
export type JocaControlDesktopResposta = typeof JocaControlDesktopResposta.Type;

/** What `joca_computer_session` takes and answers. */
export const JocaComputerSessionInput = Schema.Struct({
  action: Schema.Literals(["open", "switch", "close"]),
  mode: Schema.optional(
    JocaControlMode.annotate({
      description:
        "separate (default): programs driven from behind, never brought to the front. together: the user's screen; only they turn it on, asking just shows them the request.",
    }),
  ),
});
export type JocaComputerSessionInput = typeof JocaComputerSessionInput.Type;

export const JocaComputerSessionResult = Schema.Struct({
  text: Schema.String,
  mode: Schema.optional(JocaControlMode),
});
export type JocaComputerSessionResult = typeof JocaComputerSessionResult.Type;
