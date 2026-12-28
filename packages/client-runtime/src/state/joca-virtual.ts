// Joca Studio — the assistants' computer as web and mobile read it: its status and screens, the
// commands, and which screens to show for one machine.
import {
  type JocaAssistant,
  type JocaVirtualAction,
  type JocaVirtualStatus,
  screenOwner,
  WS_METHODS,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

/** Each app builds them once, beside its connection runtime. */
export const createJocaVirtualAtoms = <R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) => ({
  status: createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:joca:virtual-status",
    tag: WS_METHODS.jocaVirtualStatus,
    refreshIntervalMs: 2_000,
    idleTtlMs: 10_000,
  }),
  /** The same, asked rarely: enough to say in a chat who has the mouse. */
  presence: createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:joca:virtual-presence",
    tag: WS_METHODS.jocaVirtualStatus,
    refreshIntervalMs: 10_000,
    idleTtlMs: 10_000,
  }),
  /** A picture of one screen, for the screens laid side by side. */
  screen: createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:joca:virtual-screen",
    tag: WS_METHODS.jocaVirtualScreen,
    refreshIntervalMs: 3_000,
    idleTtlMs: 5_000,
  }),
  /** The same, for the one screen the person opened. */
  openScreen: createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:joca:virtual-open-screen",
    tag: WS_METHODS.jocaVirtualScreen,
    refreshIntervalMs: 800,
    idleTtlMs: 1_000,
  }),
});

export const createJocaVirtualCommands = <R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) => ({
  computer: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:virtual-computer",
    tag: WS_METHODS.jocaVirtualComputer,
  }),
  shares: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:virtual-shares",
    tag: WS_METHODS.jocaVirtualShares,
  }),
  session: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:virtual-session",
    tag: WS_METHODS.jocaVirtualSession,
  }),
  input: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:virtual-input",
    tag: WS_METHODS.jocaVirtualInput,
  }),
});

export interface JocaScreenEntry {
  /** What the server calls the screen: the assistant's id, or `remote_…` for one from elsewhere. */
  readonly screenId: JocaAssistant["id"];
  /** Null: it lives on another machine. */
  readonly assistant: JocaAssistant | null;
  readonly open: boolean;
  readonly inControl: boolean;
}

/** One entry per assistant of the machine, then the screens open for assistants of other machines. */
export const jocaScreenEntries = (
  status: JocaVirtualStatus,
  assistants: ReadonlyArray<JocaAssistant>,
): ReadonlyArray<JocaScreenEntry> => {
  const open = new Set(status.screens);
  const inControl = new Set(status.inControl);
  const entry = (
    screenId: JocaAssistant["id"],
    assistant: JocaAssistant | null,
  ): JocaScreenEntry => ({
    screenId,
    assistant,
    open: open.has(screenId),
    inControl: inControl.has(screenId),
  });
  return [
    ...assistants
      .filter((assistant) => assistant.state === "ready")
      .map((assistant) => entry(assistant.id, assistant)),
    ...status.screens
      .filter((screenId) => screenOwner(screenId).remote)
      .map((screenId) => entry(screenId, null)),
  ];
};

/** `1.4 GB`, `320 MB`: what the computer takes, in words a person reads. */
export const jocaSize = (bytes: number): string =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
    : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;

/** What an address bar takes: a full address, with `https://` when the person left it out. */
export const jocaAddress = (typed: string): string | null => {
  const url = typed.trim();
  if (url === "" || /\s/.test(url)) return null;
  return /^(https?|file):\/\//.test(url) ? url : `https://${url}`;
};

// As the screen's keyboard names them.
const NAMED_KEYS: Readonly<Record<string, string>> = {
  Enter: "Return",
  Backspace: "BackSpace",
  Delete: "Delete",
  Tab: "Tab",
  Escape: "Escape",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Home: "Home",
  End: "End",
  PageUp: "Prior",
  PageDown: "Next",
};

/**
 * What a key press sends to a screen. Null when it is nothing of the screen's, and for paste, which
 * arrives with its text on its own.
 */
export const jocaKeyAction = (event: {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}): JocaVirtualAction | null => {
  const { key } = event;
  const single = [...key].length === 1;
  // AltGr arrives as Ctrl with Alt: what it makes is a character, like any other.
  if (single && event.ctrlKey && event.altKey) return { op: "type", text: key };
  const command = event.ctrlKey || event.metaKey;
  const named = NAMED_KEYS[key];
  if (single) {
    if (!command && !event.altKey) return { op: "type", text: key };
    if (!/^[a-z0-9]$/i.test(key) || (command && key.toLowerCase() === "v")) return null;
  } else if (!named) {
    return null;
  }
  const held = [
    command ? "ctrl" : null,
    event.altKey ? "alt" : null,
    event.shiftKey ? "shift" : null,
  ].filter((modifier) => modifier !== null);
  return { op: "key", keys: [...held, named ?? key.toLowerCase()].join("+") };
};

/** Turns of a wheel, in pixels, added up into notches of the screen's own. */
export const createJocaWheel = () => {
  let left = 0;
  return (pixels: number): number => {
    left += pixels;
    const notches = Math.trunc(left / 100);
    left -= notches * 100;
    return Math.max(-10, Math.min(10, notches));
  };
};

const MAX_TYPED = 5_000;

/**
 * Sends what the person does on one screen one thing at a time, in order. What piles up while one
 * is on its way goes together: the letters typed, the turns of the wheel.
 */
export const createJocaInputQueue = (send: (action: JocaVirtualAction) => Promise<unknown>) => {
  const waiting: Array<JocaVirtualAction> = [];
  let running = false;
  const drain = async () => {
    running = true;
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      // The caller says what failed; what comes after still goes.
      await send(next).catch(() => undefined);
    }
    running = false;
  };
  return (action: JocaVirtualAction) => {
    const last = waiting.at(-1);
    if (action.op === "type" && last?.op === "type" && last.text.length < MAX_TYPED) {
      const text = `${last.text}${action.text}`;
      waiting[waiting.length - 1] = { op: "type", text: text.slice(0, MAX_TYPED) };
    } else if (action.op === "scroll" && last?.op === "scroll") {
      waiting[waiting.length - 1] = { ...action, down: last.down + action.down };
    } else {
      waiting.push(
        action.op === "type" ? { ...action, text: action.text.slice(0, MAX_TYPED) } : action,
      );
    }
    if (!running) void drain();
  };
};

/** Where on a screen a touch or click on its picture lands, in the screen's own pixels. */
export const jocaScreenPoint = (
  at: { readonly x: number; readonly y: number },
  shown: { readonly width: number; readonly height: number },
  screen: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number } => {
  const scale = Math.min(shown.width / screen.width, shown.height / screen.height) || 1;
  // The picture is fitted and centred in the space it has.
  const left = (shown.width - screen.width * scale) / 2;
  const top = (shown.height - screen.height * scale) / 2;
  const clamp = (value: number, max: number) => Math.min(max - 1, Math.max(0, Math.round(value)));
  return {
    x: clamp((at.x - left) / scale, screen.width),
    y: clamp((at.y - top) / scale, screen.height),
  };
};
