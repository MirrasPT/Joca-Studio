// JOCA: VOZ-LIVE — a conversa por voz vive aqui, fora do chat, para continuar ao mudar de ecrã.
import { useAtomValue } from "@effect/atom-react";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { ConversaNoTelemovel } from "./ConversaNoTelemovel";
import { conversaAtivaAtom } from "./estado";
import { moduloConversaAudio } from "./moduloConversaAudio";

/** Mounted once outside the chat, so a live session survives changing chats. */
export function JocaLiveHost() {
  const chat = useAtomValue(conversaAtivaAtom);
  if (chat === null || moduloConversaAudio === null) return null;
  return (
    // Outro chat é outra conversa: a anterior fecha e devolve o que não seguiu à sua caixa.
    <ConversaNoTelemovel
      key={scopedThreadKey(chat.environmentId, chat.threadId)}
      chat={chat}
      modulo={moduloConversaAudio}
    />
  );
}
