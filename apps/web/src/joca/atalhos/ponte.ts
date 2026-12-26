import type {
  JocaShortcutFired,
  JocaShortcutSetInput,
  JocaShortcutSetResult,
  JocaShortcutState,
} from "@t3tools/contracts";

/** Os atalhos que funcionam em qualquer programa: só na app de computador. */
export interface PonteDosAtalhos {
  readonly set: (input: JocaShortcutSetInput) => Promise<JocaShortcutSetResult>;
  readonly read: () => Promise<ReadonlyArray<JocaShortcutState>>;
  readonly suspend: (suspended: boolean) => Promise<void>;
  readonly onFired: (listener: (event: JocaShortcutFired) => void) => () => void;
}

export function ponteDosAtalhos(): PonteDosAtalhos | undefined {
  if (typeof window === "undefined") return undefined;
  const ponte = (window as unknown as { jocaDesktop?: { atalhos?: Partial<PonteDosAtalhos> } })
    .jocaDesktop?.atalhos;
  return typeof ponte?.set === "function" ? (ponte as PonteDosAtalhos) : undefined;
}
