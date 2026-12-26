// Joca Studio — ASSIST: na janela principal, diz ao processo principal se a janela flutuante do JOCA
// deve existir (definição `jocaAssistantWindowEnabled`) e atende os pedidos «abrir na janela
// principal» que ela faz. Sem a ponte (web, telemóvel) não faz nada.
// JOCA-OLHO: o olho pede um alvo (o chat, os avisos ou a atividade, a memória ou o fio de um trabalhador).
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { msg, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import { toastManager } from "../../components/ui/toast";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useClientSettings, useClientSettingsHydrated } from "../../hooks/useSettings";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { registerCommands } from "../../shortcuts/dispatcher";
import { buildThreadRouteParams } from "../../threadRoutes";
import { abrirUltimoAssistente } from "../assistentes/abrir";
import { listaDosAssistentesAtom } from "../assistentes/dados";
import { abrirChatDoJoca } from "./abrir";
// JOCA: ROT
import { DialogoAvisos } from "./avisos/DialogoAvisos";
import { abrirDialogoAvisos } from "./avisos/estado";
import { registarAbrirFio } from "./avisos/notificacoes";
import { ambienteDoJocaAtom } from "./casa";
import { DialogoMemoria } from "./memoria/DialogoMemoria";
import {
  type AlvoNaPrincipal,
  avisarSincronizacao,
  falhaDaPonte,
  lerAlvo,
  ponteDoAssistente,
} from "./ponte";

export function JocaAssistantMainHost() {
  const navigate = useNavigate();
  const handleNewThread = useNewThreadHandler();
  const m = useMessages();
  const hidratadas = useClientSettingsHydrated();
  const enabled = useClientSettings((settings) => settings.jocaAssistantWindowEnabled);
  const [memoriaAberta, setMemoriaAberta] = useState(false);

  const abrirNaVersaoAnterior = () => abrirChatDoJoca({ navigate, handleNewThread });
  const abrir = useEffectEvent((alvo: AlvoNaPrincipal) => {
    switch (alvo.tipo) {
      case "chat": {
        // The floating window's own assistant, if the chosen home has it: opening its chat never
        // creates it, which the older way would do anywhere else.
        const casa = appAtomRegistry.get(ambienteDoJocaAtom);
        if (
          appAtomRegistry
            .get(listaDosAssistentesAtom)
            .assistentes.some(
              ({ assistente, environmentId }) =>
                environmentId === casa &&
                assistente.origin === "legacy" &&
                assistente.state === "ready",
            )
        ) {
          void abrirNaVersaoAnterior();
        } else void abrirUltimoAssistente({ navigate, abrirNaVersaoAnterior });
        return;
      }
      case "avisos":
        abrirDialogoAvisos(alvo.aba);
        return;
      case "memoria":
        setMemoriaAberta(true);
        return;
      case "fio": {
        const environmentId = alvo.environmentId ?? appAtomRegistry.get(ambienteDoJocaAtom);
        if (environmentId === null) {
          // Lei 1: sem a máquina do JOCA ligada, o pedido não acaba em silêncio.
          toastManager.add({
            type: "error",
            title: m(msg("Couldn't open the assistant")),
            description: m(msg("The assistant isn't available on this computer yet.")),
          });
          return;
        }
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(
            scopeThreadRef(EnvironmentId.make(environmentId), ThreadId.make(alvo.threadId)),
          ),
        });
      }
    }
  });

  // JOCA-V2: o clique numa notificação do JOCA abre o fio dela (o chat do JOCA, quando é ele a falar).
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this window as the opener for system notification clicks while it is mounted
  useEffect(
    () =>
      registarAbrirFio((alvo) =>
        abrir({ tipo: "fio", environmentId: alvo.environmentId, threadId: alvo.threadId }),
      ),
    [],
  );

  // PROATIVIDADE: o atalho `joca.open` (mod+alt+j) abre o último assistente usado e põe o cursor no compositor.
  const abrirPeloAtalho = useEffectEvent(() => {
    void abrirUltimoAssistente({ navigate, abrirNaVersaoAnterior }).then(focarCompositor);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the app-wide `joca.open` shortcut with the keyboard dispatcher while the main window is mounted
  useEffect(
    () =>
      registerCommands({
        "joca.open": (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) abrirPeloAtalho();
        },
      }),
    [],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the floating-window setting to the desktop main process, which owns that window, and listens for its "open in the main window" requests
  useEffect(() => {
    const ponte = ponteDoAssistente();
    // Antes de hidratar, a definição ainda é a de omissão: abriria uma janela que o dono desligou.
    if (!ponte || !hidratadas) return;
    // O pedido «abrir» fica guardado no processo principal até ser levantado: cada sincronização lê-o.
    const sincronizar = () =>
      void ponte
        .syncAssistantWindow(enabled)
        .then((resultado) => {
          avisarSincronizacao();
          const alvo = lerAlvo(resultado);
          if (alvo !== null) abrir(alvo);
        })
        .catch(falhaDaPonte("syncAssistantWindow"));
    sincronizar();
    return ponte.onAssistantOpenRequested(sincronizar);
  }, [hidratadas, enabled]);

  return (
    <>
      {/* JOCA: ROT — o diálogo dos avisos e rotinas da janela principal (notificações e Definições abrem-no). */}
      <DialogoAvisos />
      <DialogoMemoria open={memoriaAberta} onOpenChange={setMemoriaAberta} />
    </>
  );
}

// Entering a thread already focuses its composer; this covers JOCA's chat being open already.
function focarCompositor() {
  window.requestAnimationFrame(() => {
    document.querySelector<HTMLElement>('[data-testid="composer-editor"]')?.focus();
  });
}
