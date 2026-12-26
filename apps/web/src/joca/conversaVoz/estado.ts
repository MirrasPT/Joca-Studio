// JOCA: VOZ-LIVE — which chat, if any, is in the hands-free voice conversation. One at a time:
// the microphone and the speaker are one.
import { useLayoutEffect, useSyncExternalStore } from "react";

import { registarUso } from "../uso";

let chatAtivo: string | null = null;
// How much of a turn's reply was already read (or was on screen when the conversation opened). It
// lives here, not in the bar, so the bar can remount mid-turn without reading twice or skipping.
export interface Lido {
  readonly turno: string | null;
  /** Characters already read; Infinity drops the rest of the turn. */
  readonly ate: number;
}
let lido: (Lido & { readonly chat: string }) | null = null;
const ouvintes = new Set<() => void>();

const avisar = () => {
  for (const ouvinte of ouvintes) ouvinte();
};

const subscrever = (ouvinte: () => void) => {
  ouvintes.add(ouvinte);
  return () => {
    ouvintes.delete(ouvinte);
  };
};

const aoFechar = new Set<(threadKey: string) => void>();

/** Runs when the conversation of a chat ends, whatever ended it. */
export const aoFecharConversa = (fazer: (threadKey: string) => void) => {
  aoFechar.add(fazer);
};

const mudarChat = (novo: string | null) => {
  const antes = chatAtivo;
  chatAtivo = novo;
  lido = null;
  if (antes !== null && antes !== novo) for (const fazer of aoFechar) fazer(antes);
  avisar();
};

export const abrirConversaPorVoz = (threadKey: string) => {
  if (chatAtivo !== threadKey) registarUso("joca:voz-live");
  mudarChat(threadKey);
};

export const fecharConversaPorVoz = () => {
  if (chatAtivo !== null) mudarChat(null);
};

export const conversaPorVozAtiva = () => chatAtivo;

/** What was read so far; the first call of a conversation takes what is on screen. */
export const lerLido = (threadKey: string, naAbertura: Lido): Lido => {
  if (lido?.chat !== threadKey) lido = { chat: threadKey, ...naAbertura };
  return lido;
};

export const marcarLido = (threadKey: string, novo: Lido) => {
  lido = { chat: threadKey, ...novo };
};

export const alternarConversaPorVoz = (threadKey: string) =>
  chatAtivo === threadKey ? fecharConversaPorVoz() : abrirConversaPorVoz(threadKey);

export const useChatEmConversaPorVoz = () => useSyncExternalStore(subscrever, () => chatAtivo);

/** What the chat views lend the conversation while they are on screen: the newest one counts. */
function registoPorChat<T>() {
  const porChat = new Map<string, ReadonlyArray<T>>();
  const de = (threadKey: string | null): T | null =>
    (threadKey === null ? undefined : porChat.get(threadKey)?.at(-1)) ?? null;
  return {
    de,
    registar: (threadKey: string, valor: T) => {
      porChat.set(threadKey, [...(porChat.get(threadKey) ?? []), valor]);
      avisar();
      return () => {
        const resto = (porChat.get(threadKey) ?? []).filter((outro) => outro !== valor);
        if (resto.length === 0) porChat.delete(threadKey);
        else porChat.set(threadKey, resto);
        avisar();
      };
    },
  };
}

export interface VistaDaConversa {
  /** Sends the first message through the composer, which starts the chat. */
  readonly comecar: (texto: string, imagens?: ReadonlyArray<File>) => Promise<void>;
  /** A message is on its way out of the composer. */
  readonly aEnviar: boolean;
}

/** The message box of each chat on screen. */
export const vistas = registoPorChat<VistaDaConversa>();
/** Where each chat on screen wants the call box drawn. */
export const lugares = registoPorChat<HTMLElement>();

// Named as hooks, so the React Compiler never keeps a result and skips the call.
export const useCaixaDoChat = (threadKey: string) =>
  useSyncExternalStore(subscrever, () => vistas.de(threadKey));
export const useLugarDaCaixa = (threadKey: string) =>
  useSyncExternalStore(subscrever, () => lugares.de(threadKey));

export const useVistaDaConversa = (
  threadKey: string,
  comecar: VistaDaConversa["comecar"],
  aEnviar: boolean,
) => {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lends the composer of this chat to the conversation while it is mounted
  useLayoutEffect(
    () => vistas.registar(threadKey, { comecar, aEnviar }),
    [threadKey, comecar, aEnviar],
  );
};
