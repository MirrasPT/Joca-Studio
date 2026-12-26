import { ipcRenderer } from "electron";

import { channels } from "./canais.ts";

export const bridge = {
  choose: (input: { readonly mode: "list" | "region"; readonly hint?: string }): Promise<unknown> =>
    ipcRenderer.invoke(channels.choose, input),
  armSource: (sourceId: string): Promise<unknown> =>
    ipcRenderer.invoke(channels.armSource, { sourceId }),
  share: (on: boolean): Promise<unknown> => ipcRenderer.invoke(channels.share, { on }),
  look: (input: { readonly sourceId: string; readonly area: unknown }): Promise<unknown> =>
    ipcRenderer.invoke(channels.look, input),
  startSession: (input: unknown): Promise<unknown> =>
    ipcRenderer.invoke(channels.startSession, input),
  appendChunk: (input: {
    readonly sessionId: string;
    readonly kind: "video" | "audio";
    readonly dataBase64: string;
    readonly durationMs: number;
  }): Promise<unknown> => ipcRenderer.invoke(channels.chunk, input),
  command: (input: {
    readonly sessionId: string;
    readonly command: string;
    readonly atEpochMs?: number;
  }): Promise<unknown> => ipcRenderer.invoke(channels.command, input),
  finishSession: (input: {
    readonly sessionId: string;
    readonly status: "reviewing" | "finished" | "discard";
  }): Promise<unknown> => ipcRenderer.invoke(channels.finishSession, input),
  recover: (): Promise<unknown> => ipcRenderer.invoke(channels.recover),
  discardDraft: (sessionId: string): Promise<unknown> =>
    ipcRenderer.invoke(channels.discardDraft, { sessionId }),
  readDraftChunk: (input: {
    readonly sessionId: string;
    readonly kind: "video" | "audio" | "timeline";
    readonly offset: number;
    readonly length: number;
  }): Promise<unknown> => ipcRenderer.invoke(channels.readDraftChunk, input),
  onState: (listener: (state: unknown) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: unknown) => listener(state);
    ipcRenderer.on(channels.state, handler);
    return () => ipcRenderer.removeListener(channels.state, handler);
  },
};
