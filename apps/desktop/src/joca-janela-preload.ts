import { contextBridge, ipcRenderer } from "electron";

import { channels } from "./joca/janela/canais.ts";

contextBridge.exposeInMainWorld("jocaJanela", {
  onRows: (listener: (rows: unknown) => void) => {
    ipcRenderer.on(channels.rows, (_event, rows: unknown) => listener(rows));
  },
  act: (sessionId: string, action: string, text?: string) =>
    ipcRenderer.send(channels.action, {
      sessionId,
      action,
      ...(text === undefined ? {} : { text }),
    }),
});
