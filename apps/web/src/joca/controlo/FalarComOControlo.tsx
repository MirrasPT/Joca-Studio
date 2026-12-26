// O botão «Falar» da janela pequena abre a conversa por voz com o chat que usa o computador.
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId } from "@t3tools/contracts";
import { useEffect } from "react";

import { usePrimaryEnvironmentId } from "../../state/environments";
import { abrirConversaPorVoz, conversaPorVozAtiva } from "../conversaVoz/estado";
import { ponteDoControlo } from "./ponte";

export function FalarComOControlo() {
  // The computer being used is this one, so its chat lives on this app's own server.
  const environmentId = usePrimaryEnvironmentId();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the desktop app's button while the app is open
  useEffect(() => {
    if (environmentId === null) return;
    return ponteDoControlo()?.onTalk((threadId) => {
      if (typeof threadId !== "string") return;
      const chat = scopedThreadKey(scopeThreadRef(environmentId, ThreadId.make(threadId)));
      // Opening the same one again would read the reply from the start.
      if (conversaPorVozAtiva() !== chat) abrirConversaPorVoz(chat);
    });
  }, [environmentId]);
  return null;
}
