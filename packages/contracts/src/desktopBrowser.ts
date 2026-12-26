import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
// JOCA: COFRE-SRV
import { JocaCofreDesktopPedido, JocaCofreDesktopResposta } from "./jocaCofre.ts";
import { JocaControlDesktopPedido, JocaControlDesktopResposta } from "./jocaControlo.ts";

const TabKey = {
  threadId: TrimmedNonEmptyString,
  tabId: TrimmedNonEmptyString,
};

// JOCA: U3 — never carries the password; only who was filled in, or why not.
export const DesktopFillLoginResult = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), username: Schema.String }),
  Schema.Struct({
    ok: Schema.Literal(false),
    reason: Schema.Literals([
      "unavailable",
      "noTab",
      "noPage",
      "noLogin",
      "ambiguous",
      "noField",
      "timeout",
    ]),
    usernames: Schema.optional(Schema.Array(Schema.String)),
  }),
]);
// JOCA: U3
export type DesktopFillLoginResult = typeof DesktopFillLoginResult.Type;

export const DesktopBrowserEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("attached"), ...TabKey }),
  /** Its `<webview>` went away: closed, crashed, swapped, or devtools took the debugger. */
  Schema.Struct({ type: Schema.Literal("detached"), ...TabKey }),
  Schema.Struct({ type: Schema.Literal("cdp"), ...TabKey, message: Schema.String }),
  /**
   * The tab's page failed to load. The desktop starts a tab's first load before
   * the server connects, so the server cannot always observe the failure itself.
   */
  Schema.Struct({
    type: Schema.Literal("loadFailed"),
    ...TabKey,
    url: Schema.String,
    code: Schema.Int,
    description: Schema.String,
  }),
  /** Its `<webview>` started or stopped being on screen in a desktop window. */
  Schema.Struct({ type: Schema.Literal("shown"), ...TabKey, shown: Schema.Boolean }),
  // JOCA: U3
  Schema.Struct({
    type: Schema.Literal("fillLoginResult"),
    ...TabKey,
    requestId: TrimmedNonEmptyString,
    result: DesktopFillLoginResult,
  }),
  // JOCA: COFRE-SRV — the desktop app asks its server's vault; answered by `cofreResposta`.
  Schema.Struct({
    // JOCA: COFRE-SRV
    type: Schema.Literal("cofre"),
    // JOCA: COFRE-SRV
    requestId: TrimmedNonEmptyString,
    // JOCA: COFRE-SRV
    pedido: JocaCofreDesktopPedido,
    // JOCA: COFRE-SRV
  }),
  /** The desktop app's own recorder, which can film a tab that is not on screen, started or stopped. */
  Schema.Struct({ type: Schema.Literal("recording"), ...TabKey, recording: Schema.Boolean }),
  /** Whether the desktop can offer the Stop shortcut for the sessions just sent. */
  Schema.Struct({
    type: Schema.Literal("control"),
    requestId: TrimmedNonEmptyString,
    resposta: JocaControlDesktopResposta,
  }),
]);
export type DesktopBrowserEvent = typeof DesktopBrowserEvent.Type;

export const DesktopBrowserCommand = Schema.Union([
  Schema.Struct({ type: Schema.Literal("cdp"), ...TabKey, message: Schema.String }),
  Schema.Struct({ type: Schema.Literal("release"), ...TabKey }),
  Schema.Struct({
    type: Schema.Literal("pointer"),
    ...TabKey,
    phase: Schema.Literals(["move", "click"]),
    x: Schema.Finite,
    y: Schema.Finite,
  }),
  // JOCA: U3 — fill the tab's page with a login saved for its origin; answered by `fillLoginResult`.
  Schema.Struct({
    type: Schema.Literal("fillLogin"),
    ...TabKey,
    requestId: TrimmedNonEmptyString,
    username: Schema.optional(Schema.String),
  }),
  // JOCA: COFRE-SRV
  Schema.Struct({
    // JOCA: COFRE-SRV
    type: Schema.Literal("cofreResposta"),
    // JOCA: COFRE-SRV
    requestId: TrimmedNonEmptyString,
    // JOCA: COFRE-SRV
    resposta: JocaCofreDesktopResposta,
    // JOCA: COFRE-SRV
  }),
  /** Who is driving this computer, so the desktop offers Stop; answered by `control`. */
  Schema.Struct({
    type: Schema.Literal("control"),
    requestId: TrimmedNonEmptyString,
    pedido: JocaControlDesktopPedido,
  }),
  /** The size a streamed viewer asks for; the page takes it only while no desktop window shows it. */
  Schema.Struct({
    type: Schema.Literal("viewerSize"),
    ...TabKey,
    size: Schema.NullOr(Schema.Struct({ width: Schema.Int, height: Schema.Int })),
  }),
  /** Whether an agent turn runs on the thread, so the tabs it uses stay focused between steps. */
  Schema.Struct({
    type: Schema.Literal("turn"),
    threadId: TrimmedNonEmptyString,
    active: Schema.Boolean,
  }),
]);
export type DesktopBrowserCommand = typeof DesktopBrowserCommand.Type;
