import { ipcRenderer } from "electron";
import type { JocaShortcutSetInput } from "@t3tools/contracts";

import { channels } from "./canais.ts";

export const bridge = {
  set: (input: JocaShortcutSetInput): Promise<unknown> => ipcRenderer.invoke(channels.set, input),
  read: (): Promise<unknown> => ipcRenderer.invoke(channels.read),
  /** While a new combination is being typed, so the current one reaches the page. */
  suspend: (suspended: boolean): Promise<unknown> =>
    ipcRenderer.invoke(channels.suspend, suspended),
  onFired: (listener: (event: unknown) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, fired: unknown) => listener(fired);
    ipcRenderer.on(channels.fired, handler);
    return () => ipcRenderer.removeListener(channels.fired, handler);
  },
};
