import { ipcRenderer } from "electron";
import type { JocaVoiceDelivery, JocaVoicePicture } from "@t3tools/contracts";
import { channels } from "./canais.ts";

export const bridge = {
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Electron exposes the platform in the sandboxed preload.
  supported: process.platform === "win32" || process.platform === "darwin",
  focus: (sessionId: string): Promise<unknown> => ipcRenderer.invoke(channels.focus, sessionId),
  deliver: (input: JocaVoiceDelivery): Promise<unknown> =>
    ipcRenderer.invoke(channels.deliver, input),
  picture: (input: JocaVoicePicture): Promise<unknown> =>
    ipcRenderer.invoke(channels.picture, input),
  pastes: (): Promise<unknown> => ipcRenderer.invoke(channels.pastes, undefined),
  release: (focusToken: string): Promise<unknown> =>
    ipcRenderer.invoke(channels.release, focusToken),
  onStop: (listener: () => void) => {
    const stop = () => listener();
    ipcRenderer.on(channels.stopped, stop);
    return () => ipcRenderer.removeListener(channels.stopped, stop);
  },
};
