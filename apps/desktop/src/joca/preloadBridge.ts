// Joca Studio — V1.2: ponte `window.jocaDesktop`, separada da `desktopBridge` do T3 para não mexer no contrato dele.
import { contextBridge, ipcRenderer } from "electron";

import {
  JOCA_ASSISTANT_DRAG_CHANNEL,
  JOCA_ASSISTANT_HOTKEY_CHANNEL,
  JOCA_ASSISTANT_LAYOUT_CHANNEL,
  JOCA_ASSISTANT_MENU_CHANNEL,
  JOCA_ASSISTANT_MOUSE_CHANNEL,
  JOCA_ASSISTANT_OPEN_MAIN_CHANNEL,
  JOCA_ASSISTANT_OPEN_REQUESTED_CHANNEL,
  JOCA_ASSISTANT_SYNC_CHANNEL,
  JOCA_ASSISTANT_TALK_CHANNEL,
} from "./assistente/janelaChannel.ts";
import { JOCA_CAPTURE_CHAT_IMAGE_CHANNEL } from "./chatCaptureChannel.ts";
import {
  JOCA_GET_OPEN_AT_LOGIN_CHANNEL,
  JOCA_SET_OPEN_AT_LOGIN_CHANNEL,
} from "./openAtLoginChannel.ts";
import {
  JOCA_HISTORICO_CLEAR_CHANNEL,
  JOCA_HISTORICO_RECENT_CHANNEL,
  JOCA_HISTORICO_REMOVE_CHANNEL,
  JOCA_HISTORICO_SEARCH_CHANNEL,
} from "./historico/historicoChannel.ts";
import {
  JOCA_ADD_BOOKMARK_CHANNEL,
  JOCA_EDIT_BOOKMARK_CHANNEL,
  JOCA_LIST_BOOKMARKS_CHANNEL,
  JOCA_MOVE_BOOKMARK_CHANNEL,
  JOCA_REMOVE_BOOKMARK_CHANNEL,
} from "./marcadores/marcadoresChannel.ts";
import { JOCA_IMPORT_BROWSER_EXTRAS_CHANNEL } from "../preview/BrowserImport/jocaImportChannel.ts";
import {
  JOCA_COFRE_APAGAR_CHANNEL,
  JOCA_COFRE_ASSINAR_CHANNEL,
  JOCA_COFRE_BIOMETRIA_CHANNEL,
  JOCA_COFRE_EDITAR_CHANNEL,
  JOCA_COFRE_ESQUECER_NUNCA_CHANNEL,
  JOCA_COFRE_APAGAR_FICHEIRO_CHANNEL,
  JOCA_COFRE_ESCOLHER_FICHEIRO_CHANNEL,
  JOCA_COFRE_LISTAR_CHANNEL,
  JOCA_COFRE_MOSTRAR_CHANNEL,
  JOCA_COFRE_OFERTA_CHANNEL,
  JOCA_COFRE_PREENCHER_PEDIDO_CHANNEL,
  JOCA_COFRE_RESPONDER_OFERTA_CHANNEL,
  JOCA_COFRE_SUGESTAO_CHANNEL,
} from "./cofre/cofreChannel.ts";
import { JOCA_SET_SYSTEM_AUDIO_MUTED_CHANNEL } from "./systemAudioChannel.ts";
import { jocaAreaBridges } from "./registo/preload.ts";
import {
  JOCA_READ_VOICE_PAUSE_STATUS_CHANNEL,
  JOCA_SET_VOICE_PAUSE_MEDIA_CHANNEL,
} from "./pausarSom/pausarSomChannel.ts";

export function exposeJocaDesktopBridge(): void {
  contextBridge.exposeInMainWorld("jocaDesktop", {
    ...jocaAreaBridges,
    captureChatImage: (input: {
      readonly rect: {
        readonly x: number;
        readonly y: number;
        readonly width: number;
        readonly height: number;
      };
      readonly devicePixelRatio: number;
    }): Promise<unknown> => ipcRenderer.invoke(JOCA_CAPTURE_CHAT_IMAGE_CHANNEL, input),
    // C14: interruptor «abrir ao iniciar sessão» (Definições → Acerca de).
    getOpenAtLogin: (): Promise<unknown> => ipcRenderer.invoke(JOCA_GET_OPEN_AT_LOGIN_CHANNEL),
    setOpenAtLogin: (enabled: boolean): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_SET_OPEN_AT_LOGIN_CHANNEL, enabled),
    // U2: som do sistema sem som enquanto se grava voz.
    setSystemAudioMuted: (muted: boolean): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_SET_SYSTEM_AUDIO_MUTED_CHANNEL, muted),
    // VOZ-PAUSA: pausar o que está a tocar enquanto se grava voz e retomar só o que se pausou.
    setVoicePauseMedia: (active: boolean): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_SET_VOICE_PAUSE_MEDIA_CHANNEL, active),
    readVoicePauseStatus: (): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_READ_VOICE_PAUSE_STATUS_CHANNEL),
    // U3: histórico do browser interno.
    searchHistorico: (text: string, limit: number): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_HISTORICO_SEARCH_CHANNEL, { text, limit }),
    listRecentHistorico: (limit: number): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_HISTORICO_RECENT_CHANNEL, limit),
    removeHistoricoEntry: (url: string): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_HISTORICO_REMOVE_CHANNEL, url),
    clearHistorico: (): Promise<unknown> => ipcRenderer.invoke(JOCA_HISTORICO_CLEAR_CHANNEL),
    // U3: marcadores do browser interno.
    listBookmarks: (): Promise<unknown> => ipcRenderer.invoke(JOCA_LIST_BOOKMARKS_CHANNEL),
    addBookmark: (input: unknown): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_ADD_BOOKMARK_CHANNEL, input),
    editBookmark: (input: unknown): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_EDIT_BOOKMARK_CHANNEL, input),
    removeBookmark: (input: unknown): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_REMOVE_BOOKMARK_CHANNEL, input),
    moveBookmark: (input: unknown): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_MOVE_BOOKMARK_CHANNEL, input),
    // U3: «Import from» de marcadores e histórico.
    importBrowserExtras: (input: unknown): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_IMPORT_BROWSER_EXTRAS_CHANNEL, input),
    // U3: cofre de palavras-passe (só `showSavedPassword` devolve uma, depois do Touch ID).
    listSavedPasswords: (): Promise<unknown> => ipcRenderer.invoke(JOCA_COFRE_LISTAR_CHANNEL),
    showSavedPassword: (input: unknown): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_COFRE_MOSTRAR_CHANNEL, input),
    editSavedPassword: (input: unknown): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_COFRE_EDITAR_CHANNEL, input),
    removeSavedPassword: (input: unknown): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_COFRE_APAGAR_CHANNEL, input),
    forgetNeverSaveSite: (input: unknown): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_COFRE_ESQUECER_NUNCA_CHANNEL, input),
    chooseImportFile: (): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_COFRE_ESCOLHER_FICHEIRO_CHANNEL),
    deleteImportFile: (input: unknown): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_COFRE_APAGAR_FICHEIRO_CHANNEL, input),
    answerPasswordOffer: (input: unknown): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_COFRE_RESPONDER_OFERTA_CHANNEL, input),
    fillSavedPassword: (input: unknown): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_COFRE_PREENCHER_PEDIDO_CHANNEL, input),
    onPasswordOffer: (listener: (offer: unknown) => void): (() => void) => {
      const handler = (_event: Electron.IpcRendererEvent, offer: unknown) => listener(offer);
      ipcRenderer.on(JOCA_COFRE_OFERTA_CHANNEL, handler);
      return () => ipcRenderer.removeListener(JOCA_COFRE_OFERTA_CHANNEL, handler);
    },
    onPasswordSuggestion: (listener: (suggestion: unknown) => void): (() => void) => {
      const handler = (_event: Electron.IpcRendererEvent, suggestion: unknown) =>
        listener(suggestion);
      ipcRenderer.on(JOCA_COFRE_SUGESTAO_CHANNEL, handler);
      return () => ipcRenderer.removeListener(JOCA_COFRE_SUGESTAO_CHANNEL, handler);
    },
    // COFRE-SRV: aprovar pagamentos e aparelhos; só assina depois do Touch ID / Windows Hello.
    signJocaApproval: (input: { readonly challenge: string }): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_COFRE_ASSINAR_CHANNEL, input),
    jocaBiometrics: (): Promise<unknown> => ipcRenderer.invoke(JOCA_COFRE_BIOMETRIA_CHANNEL),
    // ASSIST, JOCA-OLHO: janela flutuante do JOCA. `sync`, `onAssistantOpenRequested` e
    // `readAssistantHotkey` servem a principal; o resto é da janela do JOCA.
    syncAssistantWindow: (enabled: boolean): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_ASSISTANT_SYNC_CHANNEL, { enabled }),
    setAssistantLayout: (input: {
      readonly width: number;
      readonly height: number;
      readonly aberto: boolean;
    }): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_ASSISTANT_LAYOUT_CHANNEL, {
        width: input.width,
        height: input.height,
        aberto: input.aberto,
      }),
    dragAssistantWindow: (
      phase: "start" | "move" | "end",
      dx: number,
      dy: number,
    ): Promise<unknown> => ipcRenderer.invoke(JOCA_ASSISTANT_DRAG_CHANNEL, { phase, dx, dy }),
    setAssistantMouseThrough: (atravessar: boolean): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_ASSISTANT_MOUSE_CHANNEL, { atravessar }),
    showAssistantMenu: (
      items: ReadonlyArray<{
        readonly id: string;
        readonly label: string;
        readonly enabled: boolean;
      }>,
    ): Promise<unknown> => ipcRenderer.invoke(JOCA_ASSISTANT_MENU_CHANNEL, { items }),
    readAssistantHotkey: (): Promise<unknown> => ipcRenderer.invoke(JOCA_ASSISTANT_HOTKEY_CHANNEL),
    openAssistantInMain: (alvo?: unknown): Promise<unknown> =>
      ipcRenderer.invoke(JOCA_ASSISTANT_OPEN_MAIN_CHANNEL, alvo),
    onAssistantOpenRequested: (listener: () => void): (() => void) => {
      const handler = () => listener();
      ipcRenderer.on(JOCA_ASSISTANT_OPEN_REQUESTED_CHANNEL, handler);
      return () => ipcRenderer.removeListener(JOCA_ASSISTANT_OPEN_REQUESTED_CHANNEL, handler);
    },
    onAssistantTalk: (listener: () => void): (() => void) => {
      const handler = () => listener();
      ipcRenderer.on(JOCA_ASSISTANT_TALK_CHANNEL, handler);
      return () => ipcRenderer.removeListener(JOCA_ASSISTANT_TALK_CHANNEL, handler);
    },
  });
}
