// Joca Studio — ASSIST, JOCA-OLHO: a janela flutuante do JOCA (rota nua `/joca`), direção B «Olho e balões».
// Nunca monta o chat nem o marcador de visita: a conversa e o detalhe abrem na janela principal, por isso
// esta janela nunca marca o chat do JOCA como visto. Os avisos e a memória abrem-se também na principal.
import { useBlocker, useRouteContext } from "@tanstack/react-router";

import { ConfirmDialogHost } from "../../components/ConfirmDialogHost";
import { Flutuante } from "./flutuante/Flutuante";
import { deveBloquearNavegacao } from "./janela";
import { falhaDaPonte, ponteDoAssistente } from "./ponte";

export function JanelaDoJoca() {
  const comSessao = useRouteContext({
    from: "__root__",
    select: (context) => context.authGateState.status === "authenticated",
  });
  // Noutra página a janela ficava presa: uma ligação que navega abre antes o JOCA na janela principal.
  useBlocker({
    shouldBlockFn: ({ next }) => {
      if (!deveBloquearNavegacao(next.pathname)) return false;
      void ponteDoAssistente()
        ?.openAssistantInMain({ tipo: "chat" })
        .catch(falhaDaPonte("openAssistantInMain"));
      return true;
    },
    // Electron cancela o «Sair» em silêncio quando o unload é bloqueado.
    enableBeforeUnload: false,
  });
  return <JanelaDoJocaVista comSessao={comSessao} />;
}

/** À parte da rota para os testes a montarem sem o contexto de autenticação da raiz. */
export function JanelaDoJocaVista(props: { readonly comSessao: boolean }) {
  return (
    <>
      {/* A rota nua não tem os hosts da raiz; sem este, um pedido de confirmação era recusado em silêncio. */}
      <ConfirmDialogHost />
      <Flutuante comSessao={props.comSessao} />
    </>
  );
}
