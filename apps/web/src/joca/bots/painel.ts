// Joca Studio — which bot the Bots tab of a chat shows, and the order kept while going through them.
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { parseThreadKey } from "@t3tools/client-runtime/state/entities";
import { ordemDoPainel, ordemGuardada } from "@t3tools/client-runtime/state/joca-bots-linha";
import type { BotDoChat } from "@t3tools/client-runtime/state/joca-bots";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";

import {
  selectActiveRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "../../rightPanelStore";
import { requestWorkspaceFocus } from "../../lib/workspaceFocus";

interface BotAberto {
  /** `threadKey` of the bot's own chat. */
  readonly key: string;
  readonly ordem: ReadonlyArray<string>;
}

const useBotsAbertos = create<{ readonly porChat: Readonly<Record<string, BotAberto>> }>(() => ({
  porChat: {},
}));

/** A bot's mark on the page. `threadKey` holds a character that no CSS selector can match. */
export const marcaDoBot = (key: string): string => scopedThreadKey(parseThreadKey(key));

export const useBotAberto = (chat: ScopedThreadRef): BotAberto | null =>
  useBotsAbertos((state) => state.porChat[scopedThreadKey(chat)] ?? null);

export function abrirBot(
  chat: ScopedThreadRef,
  key: string,
  bots: ReadonlyArray<BotDoChat>,
  /** Where the focus goes; nowhere when it is left where it is. */
  focar = true,
): void {
  const chave = scopedThreadKey(chat);
  const guardada = useBotsAbertos.getState().porChat[chave]?.ordem ?? [];
  const ordem = ordemGuardada(guardada, ordemDoPainel(bots));
  useBotsAbertos.setState((state) => ({
    porChat: { ...state.porChat, [chave]: { key, ordem } },
  }));
  if (focar) {
    requestWorkspaceFocus({
      area: "panel",
      selector: `[data-ficha-do-bot="${CSS.escape(marcaDoBot(key))}"]`,
    });
  }
}

/** Back to the list, on the row of the bot that was open. */
export function verTodosOsBots(chat: ScopedThreadRef): void {
  const chave = scopedThreadKey(chat);
  const { [chave]: aberto, ...porChat } = useBotsAbertos.getState().porChat;
  useBotsAbertos.setState({ porChat });
  requestWorkspaceFocus({
    area: "panel",
    selector:
      aberto === undefined
        ? "[data-linha-do-bot]"
        : `[data-linha-do-bot="${CSS.escape(marcaDoBot(aberto.key))}"]`,
  });
}

export const useBotsAVista = (chat: ScopedThreadRef): boolean =>
  useRightPanelStore(
    (state) => selectActiveRightPanelSurface(state.byThreadKey, chat)?.kind === "bots",
  );

/** The button at the top of the chat: opens the list, or closes the panel that shows it. */
export function alternarBots(chat: ScopedThreadRef): void {
  const { byThreadKey, open, close } = useRightPanelStore.getState();
  if (
    selectThreadRightPanelState(byThreadKey, chat).isOpen &&
    selectActiveRightPanelSurface(byThreadKey, chat)?.kind === "bots"
  ) {
    close(chat);
    return;
  }
  open(chat, "bots");
  verTodosOsBots(chat);
}
