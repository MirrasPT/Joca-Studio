import { ipcRenderer } from "electron";
import type { JocaOverlaySession } from "@t3tools/contracts";

import { channels } from "./canais.ts";

export const bridge = {
  /** Opens, updates or (with no `modes`) ends a session in the small window. */
  sync: (session: JocaOverlaySession): Promise<unknown> =>
    ipcRenderer.invoke(channels.sync, session),
  onState: (listener: (state: unknown) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: unknown) => listener(state);
    ipcRenderer.on(channels.state, handler);
    return () => ipcRenderer.removeListener(channels.state, handler);
  },
};
