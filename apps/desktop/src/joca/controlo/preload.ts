import { ipcRenderer } from "electron";

import { channels } from "./canais.ts";

export const bridge = {
  stop: (): Promise<unknown> => ipcRenderer.invoke(channels.stop),
  resume: (): Promise<unknown> => ipcRenderer.invoke(channels.resume),
  /** `{ stopped }`: whether the owner pressed Stop and did not resume yet. */
  state: (): Promise<unknown> => ipcRenderer.invoke(channels.state),
  shortcutChanged: (): Promise<unknown> => ipcRenderer.invoke(channels.shortcutChanged),
  /** What the voice conversation heard: `stop`, `hold` or `release`. Answers `{ inUse }`. */
  voice: (heard: string): Promise<unknown> => ipcRenderer.invoke(channels.voice, heard),
  onTalk: (listener: (threadId: unknown) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, threadId: unknown) => listener(threadId);
    ipcRenderer.on(channels.talk, handler);
    return () => ipcRenderer.removeListener(channels.talk, handler);
  },
};
