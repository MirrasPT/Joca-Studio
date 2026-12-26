import type { JocaCloseState, JocaNoticeToast, JocaNoticeToastAction } from "@t3tools/contracts";
import { ipcRenderer } from "electron";

import { channels } from "./canais.ts";

export const bridge = {
  closeState: (): Promise<JocaCloseState> => ipcRenderer.invoke(channels.closeState),
  showNotice: (aviso: JocaNoticeToast): Promise<boolean> =>
    ipcRenderer.invoke(channels.noticeShow, aviso),
  closeNotices: (ids: ReadonlyArray<string>): Promise<void> =>
    ipcRenderer.invoke(channels.noticeClose, ids),
  // The channels only say there is something to take; asking for it also covers what came before.
  onNoticeAction: (ouvinte: (resposta: JocaNoticeToastAction) => void): (() => void) => {
    const buscar = () =>
      void ipcRenderer
        .invoke(channels.noticePending)
        .then((respostas: ReadonlyArray<JocaNoticeToastAction>) => respostas.forEach(ouvinte))
        .catch(() => undefined);
    ipcRenderer.on(channels.noticeAction, buscar);
    buscar();
    return () => ipcRenderer.removeListener(channels.noticeAction, buscar);
  },
  /** «Travar tudo» no ícone. */
  onStopAll: (ouvinte: () => void): (() => void) => {
    const buscar = () =>
      void ipcRenderer
        .invoke(channels.stopPending)
        .then((pedida: boolean) => (pedida ? ouvinte() : undefined))
        .catch(() => undefined);
    ipcRenderer.on(channels.stopAll, buscar);
    buscar();
    return () => ipcRenderer.removeListener(channels.stopAll, buscar);
  },
};
