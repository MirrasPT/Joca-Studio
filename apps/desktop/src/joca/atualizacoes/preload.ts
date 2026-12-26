import { ipcRenderer } from "electron";

import { channels } from "./canais.ts";

export const bridge = {
  previous: (): Promise<unknown> => ipcRenderer.invoke(channels.previous),
  goBack: (version: string): Promise<unknown> => ipcRenderer.invoke(channels.goBack, version),
};
