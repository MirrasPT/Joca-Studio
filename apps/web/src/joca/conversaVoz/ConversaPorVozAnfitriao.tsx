// JOCA: VOZ-LIVE — the voice conversation lives here, once for the whole app, and not inside the
// chat view: what is on screen does not change it.
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { JOCA_VOZ_PREFIXO, type ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { ConversaPorVoz } from "./ConversaPorVoz";
import { fecharConversaPorVoz, useCaixaDoChat, useChatEmConversaPorVoz, vistas } from "./estado";
import { useJanelaDaPartilha } from "./janelaDaConversa";
import { porNaCaixa, useEnvioDaConversa } from "./pedidosPorEnviar";
import { useChatDaConversa } from "./useChatDaConversa";
import { usePartilhaDoEcra } from "./usePartilhaDoEcra";

export function ConversaPorVozAnfitriao() {
  const threadKey = useChatEmConversaPorVoz();
  const chat = threadKey === null ? null : parseScopedThreadKey(threadKey);
  return threadKey === null || chat === null ? null : (
    <ConversaDoChat key={threadKey} threadKey={threadKey} chat={chat} />
  );
}

function ConversaDoChat(props: { readonly threadKey: string; readonly chat: ScopedThreadRef }) {
  const vista = useCaixaDoChat(props.threadKey);
  const chat = useChatDaConversa(props.chat, vista?.aEnviar ?? false);
  const navigate = useNavigate();
  // A chat not yet started can only be started by its message box: leaving it ends the conversation.
  const tinhaCaixa = useRef(false);
  const semSaida = !chat.noServidor && vista === null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends the conversation when the box that would start its chat leaves the screen
  useEffect(() => {
    if (vista !== null) tinhaCaixa.current = true;
    if (!semSaida || !tinhaCaixa.current) return;
    const depois = window.setTimeout(fecharConversaPorVoz, 0);
    return () => window.clearTimeout(depois);
  }, [vista, semSaida]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends the conversation when the server says its chat was archived or deleted
  useEffect(() => {
    if (chat.acabado) fecharConversaPorVoz();
  }, [chat.acabado]);
  const enviar = useEnvioDaConversa({
    threadKey: props.threadKey,
    environmentId: props.chat.environmentId,
    threadId: props.chat.threadId,
    noServidor: chat.noServidor,
    acabado: chat.acabado,
    runtimeMode: chat.runtimeMode,
    interactionMode: chat.interactionMode,
    // Its composer is the only way to start a chat, and it leaves with the chat view.
    comecar: async (texto, imagens) => {
      const caixa = vistas.de(props.threadKey);
      if (caixa === null) throw new Error("The chat was left before it started.");
      await caixa.comecar(texto, imagens);
    },
  });
  const partilha = usePartilhaDoEcra();
  useJanelaDaPartilha(partilha.alvo, partilha.parar);
  return (
    <>
      {partilha.seletor}
      <ConversaPorVoz
        threadKey={props.threadKey}
        environmentId={props.chat.environmentId}
        projectId={chat.projectId}
        projectName={chat.projectName}
        aTrabalhar={chat.aTrabalhar}
        turno={chat.turno}
        resposta={chat.resposta}
        pergunta={chat.pergunta}
        permissao={chat.permissao}
        responderPermissao={chat.responderPermissao}
        corrida={chat.corrida}
        itens={chat.itens}
        chatTitulo={chat.titulo}
        abrirChat={() =>
          void navigate({
            to: "/$environmentId/$threadId",
            params: {
              environmentId: props.chat.environmentId,
              threadId: props.chat.threadId,
            },
          })
        }
        podeParar={chat.podeParar}
        parar={chat.parar}
        devolver={(texto) => porNaCaixa({ ...props.chat, texto })}
        ecra={
          partilha.disponivel
            ? {
                alvo: partilha.alvo,
                alternar: partilha.alvo === null ? partilha.escolher : partilha.parar,
              }
            : null
        }
        // A correction is about the words, and pictures would restart some agents' turn.
        enviar={(texto, modo) =>
          enviar(
            texto,
            modo,
            modo === "juntar" ? partilha.pedir(texto.replace(JOCA_VOZ_PREFIXO, "")) : undefined,
          )
        }
      />
    </>
  );
}
