// O que um passo do computador pode levar e a que programas toca. Um argumento a
// mais podia abrir outro programa (`launch_app` com `path`), escrever onde o dono está (uma tecla
// sem janela) ou tirar-lhe o rato (`delivery_mode: "foreground"`, só emprestado; o ecrã inteiro, nunca).
import type { ComputerAction, JocaControlMode } from "@t3tools/contracts";

import { eExplorador, eSoUmNome, eTerminal } from "./programas.ts";

export interface Passo {
  readonly action: ComputerAction;
  readonly args: Record<string, unknown>;
}

const JANELA = ["pid", "window_id", "element_token", "ui_tree_revision", "delivery_mode"];
const PONTO = ["x", "y", "capture_id", "from_zoom"];
const CLIQUE = [...JANELA, ...PONTO, "button", "count", "action", "modifier"];
const TECLA = [...JANELA, ...PONTO];

const PERMITIDOS: Readonly<Record<ComputerAction, ReadonlyArray<string>>> = {
  launch_app: ["name", "start_minimized"],
  bring_to_front: ["pid", "window_id"],
  click: CLIQUE,
  double_click: CLIQUE,
  right_click: CLIQUE,
  type_text: [...TECLA, "text", "delay_ms", "literal"],
  press_key: [...TECLA, "key", "modifiers"],
  hotkey: [...TECLA, "keys"],
  scroll: [...TECLA, "direction", "amount", "by"],
  drag: [
    "pid",
    "window_id",
    "ui_tree_revision",
    "delivery_mode",
    "from_x",
    "from_y",
    "to_x",
    "to_y",
    "from_zoom",
    "button",
    "modifier",
    "duration_ms",
    "steps",
  ],
  set_value: [...JANELA, "value"],
  invoke_menu: ["pid", "window_id", "path", "delivery_mode"],
};

/** What may borrow the real mouse, after the owner says yes. */
const COM_RATO: ReadonlySet<ComputerAction> = new Set([
  "click",
  "double_click",
  "right_click",
  "type_text",
  "press_key",
  "hotkey",
  "scroll",
  "drag",
]);

/** On Windows the driver brings the window forward for as long as a menu takes (v0.73.0). */
const menuVemAFrente = (action: ComputerAction, platform: NodeJS.Platform | undefined) =>
  action === "invoke_menu" && platform === "win32";

export const pedeRato = ({ args }: Passo): boolean => args.delivery_mode === "foreground";

const TECLA_DO_SISTEMA = new Set([
  "win",
  "windows",
  "lwin",
  "rwin",
  "leftwin",
  "rightwin",
  "left_win",
  "right_win",
  "meta",
  "super",
  "os",
]);
/** The Command key on a Mac, where it is an everyday modifier; elsewhere it is the Windows key. */
const TECLA_DE_COMANDO = new Set(["cmd", "command"]);

/** Keys that reach the system, not the program: the Windows key, Task Manager, the Start menu. */
const atalhoDoSistema = (
  { key, keys, modifiers }: Record<string, unknown>,
  platform: NodeJS.Platform | undefined,
): boolean => {
  const teclas = new Set(
    [key, ...(Array.isArray(keys) ? keys : []), ...(Array.isArray(modifiers) ? modifiers : [])]
      .filter((tecla): tecla is string => typeof tecla === "string")
      .flatMap((tecla) => tecla.toLowerCase().split("+"))
      .map((tecla) => tecla.trim()),
  );
  if (
    [...teclas].some(
      (tecla) =>
        TECLA_DO_SISTEMA.has(tecla) || (platform !== "darwin" && TECLA_DE_COMANDO.has(tecla)),
    )
  ) {
    return true;
  }
  const um = (...nomes: ReadonlyArray<string>) => nomes.some((nome) => teclas.has(nome));
  if (!um("ctrl", "control", "lctrl", "rctrl")) return false;
  if (um("escape", "esc")) return true;
  return um("alt", "lalt", "ralt") && um("delete", "del");
};

export const SEM_TERMINAIS =
  "Computer control never drives a terminal: typing into one would walk past the user's permissions. Use your own terminal tool, which asks them when it has to.";

export const SEM_GESTORES =
  "Computer control never opens, reads or drives a password manager, in any mode: it holds every password of the user. Do not try another way. Tell them what they have to do there.";

/** Why a step is never run, whatever the mode; `undefined` when its shape is fine. */
export const refusal = (
  { action, args }: Passo,
  platform?: NodeJS.Platform,
): string | undefined => {
  const extra = Object.keys(args).find((key) => !PERMITIDOS[action].includes(key));
  if (extra !== undefined) {
    return `"${extra}" is not allowed in ${action}. Allowed: ${PERMITIDOS[action].join(", ")}.`;
  }
  if (args.delivery_mode !== undefined && args.delivery_mode !== "background") {
    if (
      args.delivery_mode !== "foreground" ||
      !(COM_RATO.has(action) || menuVemAFrente(action, platform))
    ) {
      return `delivery_mode "foreground" borrows the user's mouse and is only for click, double_click, right_click, type_text, press_key, hotkey, scroll${
        platform === "win32" ? ", drag and invoke_menu" : " and drag"
      }.`;
    }
  }
  if ((action === "press_key" || action === "hotkey") && atalhoDoSistema(args, platform)) {
    return "System shortcuts are never sent: the Windows key, Ctrl+Esc, Ctrl+Shift+Esc and Ctrl+Alt+Del.";
  }
  if (action === "launch_app") {
    if (typeof args.name !== "string" || args.name.trim() === "") {
      return "launch_app needs the program's name.";
    }
    if (!eSoUmNome(args.name)) {
      return "launch_app takes only the program's name: no path, link, script or arguments.";
    }
    if (eExplorador(args.name)) {
      return "launch_app never opens the file explorer: its address bar starts any program.";
    }
    return eTerminal(args.name) ? SEM_TERMINAIS : undefined;
  }
  return typeof args.element_token === "string" || typeof args.pid === "number"
    ? undefined
    : "Say which window: pass element_token from computer_observe, or pid. Without it the input goes wherever the user is.";
};

/** Separate mode drives programs from behind only. */
export const refusedInMode = (
  step: Passo,
  mode: JocaControlMode,
  platform?: NodeJS.Platform,
): string | undefined => {
  if (mode !== "separate") return undefined;
  if (step.action === "bring_to_front") {
    return "In separate mode windows are never brought to the front. If the user wants to work on the same screen, switch with joca_computer_session.";
  }
  return menuVemAFrente(step.action, platform) && !pedeRato(step)
    ? "Nothing was done: on Windows invoke_menu brings the window to the front, and in separate mode windows stay behind. Without the user's mouse: click the menu and then its item by element_token, reading the window in between, or use press_key if one key does it. Last, invoke_menu with delivery_mode \"foreground\", borrowing the user's mouse."
    : undefined;
};

export interface Janelas {
  /** element_token's snapshot → the window it was read from. */
  readonly snapshots: ReadonlyMap<string, { readonly app: string; readonly windowId: number }>;
  readonly windows: ReadonlyArray<{
    readonly pid: number;
    readonly windowId: number;
    readonly app: string;
    readonly onScreen: boolean;
  }>;
}

/**
 * Every program the step can touch and the window to watch. A process with several programs (the
 * Windows app host) needs them all allowed when only the pid says which. `undefined`: unknown.
 */
export const stepTargets = (
  { action, args }: Passo,
  { snapshots, windows }: Janelas,
): { readonly apps: ReadonlyArray<string>; readonly windowId: number | null } | undefined => {
  if (action === "launch_app") return { apps: [String(args.name)], windowId: null };
  const apps: Array<string> = [];
  let windowId: number | null = null;
  if (typeof args.element_token === "string") {
    const read = snapshots.get(args.element_token.split(":")[0] ?? "");
    if (read === undefined) return undefined;
    apps.push(read.app);
    windowId = read.windowId;
  }
  if (typeof args.window_id === "number") {
    const window = windows.find((w) => w.windowId === args.window_id);
    if (window === undefined || (args.pid !== undefined && window.pid !== args.pid)) {
      return undefined;
    }
    // The element was read in another window than the one named.
    if (windowId !== null && windowId !== window.windowId) return undefined;
    apps.push(window.app);
    windowId = window.windowId;
  } else if (typeof args.pid === "number") {
    const ofProcess = windows.filter((w) => w.pid === args.pid);
    if (ofProcess.length === 0) return undefined;
    apps.push(...ofProcess.map((w) => w.app));
    windowId ??= (ofProcess.find((w) => w.onScreen) ?? ofProcess[0])?.windowId ?? null;
  }
  return apps.length === 0 ? undefined : { apps: [...new Set(apps)], windowId };
};

/**
 * Whether the window a step was approved for is still the one it would reach: the same window, the
 * same programs. Asked right before each step, since a batch can take long and a pause longer.
 */
export const stillSame = (
  { action, args }: Passo,
  target: { readonly apps: ReadonlyArray<string>; readonly windowId: number | null },
  windows: Janelas["windows"],
): boolean => {
  if (action === "launch_app") return true;
  const window = windows.find((w) => w.windowId === target.windowId);
  if (target.windowId !== null && (window === undefined || !target.apps.includes(window.app))) {
    return false;
  }
  if (typeof args.pid !== "number") return true;
  if (window !== undefined && window.pid !== args.pid) return false;
  // The step names its window, so the others of that process (the Windows app host has many) do
  // not matter: it cannot reach them.
  if (typeof args.window_id === "number") return true;
  // A process that hosts several programs may have opened another one meanwhile.
  return windows.filter((w) => w.pid === args.pid).every((w) => target.apps.includes(w.app));
};
