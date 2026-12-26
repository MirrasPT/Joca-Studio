// JOCA: VOZ-LIVE — the conversation's line in the desktop app's small window, which stays above the
// other programs. On the web there is no such window and this does nothing.
import type { JocaOverlaySession, JocaOverlayState, JocaOverlayView } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { randomUUID } from "~/lib/utils";
import type { EstadoDaCaixa } from "./CaixaDaConversa";

interface Ponte {
  readonly sync: (session: JocaOverlaySession) => Promise<unknown>;
  readonly onState: (listener: (state: unknown) => void) => () => void;
}

const ponteDaJanela = () =>
  (globalThis as { jocaDesktop?: { janela?: Ponte } }).jocaDesktop?.janela;

/** While the screen is shared, a line of its own says so and ends it. */
export function useJanelaDaPartilha(alvo: string | null, parar: () => void) {
  const gt = useGT();
  const [sessionId] = useState(() => `partilha:${randomUUID()}`);
  const revisao = useRef(0);
  const vista: JocaOverlayView = {
    title: gt`Sharing your screen`,
    detail: (alvo ?? "").slice(0, 300),
    buttons: [{ action: "end", label: gt`Stop sharing`, tone: "danger" }],
    closeAction: "end",
  };
  const texto = ponteDaJanela() && alvo !== null ? JSON.stringify(vista) : null;
  const agir = useStableCallback((estado: unknown) => {
    const pedido = estado as JocaOverlayState;
    if (pedido.sessionId === sessionId && pedido.action === "end") parar();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shows the sharing in the desktop app's small window, outside the page, for as long as it lasts
  useEffect(() => {
    const janela = ponteDaJanela();
    if (!janela || texto === null) return;
    const enviar = (modes: JocaOverlaySession["modes"]) => {
      revisao.current += 1;
      void janela.sync({
        sessionId,
        revision: revisao.current,
        owner: "partilha",
        modes,
        target: null,
        paused: false,
        view: JSON.parse(texto) as JocaOverlayView,
      });
    };
    const largar = janela.onState(agir);
    enviar(["live"]);
    return () => {
      largar();
      enviar([]);
    };
  }, [texto, sessionId, agir]);
}

const LEGENDA_NO_MAXIMO = 300;
/** The end of a long caption is what was said last. */
const fim = (texto: string) => texto.slice(-LEGENDA_NO_MAXIMO);

export function useJanelaDaConversa(
  caixa: EstadoDaCaixa,
  chat: { readonly threadKey: string; readonly titulo: string | null; readonly abrir: () => void },
) {
  const gt = useGT();
  const ponte = ponteDaJanela();
  const [sessionId] = useState(() => `conversa:${randomUUID()}`);
  const revisao = useRef(0);

  const vista: JocaOverlayView = {
    title: caixa.titulo.slice(0, 120),
    detail: (caixa.desistiu && caixa.dica
      ? caixa.dica
      : chat.titulo === null
        ? gt`In a new chat`
        : gt`In the chat “${{ chat: chat.titulo }}”`
    ).slice(0, 300),
    level: Math.round(Math.min(1, Math.max(0, caixa.nivel)) * 10) / 10,
    captions: [
      { label: gt`You`, text: fim(caixa.disse) },
      { label: gt`Reply`, text: fim(caixa.ouve) },
    ],
    ...(caixa.podeCorrigir
      ? {
          edit: {
            action: "correct",
            label: gt`Correct`,
            save: gt`Send`,
            cancel: gt`Cancel`,
            text: caixa.disse.slice(0, 2_000),
          },
        }
      : {}),
    buttons: [
      caixa.desistiu
        ? { action: "retry", label: gt`Try again` }
        : {
            action: "mic",
            label: caixa.silenciado ? gt`Unmute` : gt`Mute`,
            ...(caixa.silenciado ? { tone: "primary" as const } : {}),
          },
      ...(caixa.podeParar ? [{ action: "stop", label: gt`Stop`, tone: "danger" as const }] : []),
      { action: "open", label: gt`Open chat`, reveal: true },
      { action: "end", label: gt`End` },
    ],
    closeAction: "end",
  };
  const texto = ponte ? JSON.stringify(vista) : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- draws the conversation in the desktop app's small window, outside the page
  useEffect(() => {
    if (texto === null) return;
    revisao.current += 1;
    void ponteDaJanela()?.sync({
      sessionId,
      revision: revisao.current,
      owner: "conversa",
      modes: ["live"],
      target: chat.threadKey.slice(0, 400),
      paused: caixa.silenciado,
      view: JSON.parse(texto) as JocaOverlayView,
    });
  }, [texto, sessionId, chat.threadKey, caixa.silenciado]);

  const agir = useStableCallback((estado: unknown) => {
    const pedido = estado as JocaOverlayState;
    if (pedido.sessionId !== sessionId) return;
    if (pedido.action === "mic") caixa.alternarMicrofone();
    else if (pedido.action === "stop") caixa.parar();
    else if (pedido.action === "retry") caixa.tentarDeNovo();
    else if (pedido.action === "open") chat.abrir();
    else if (pedido.action === "end") caixa.terminar();
    else if (pedido.action === "correct:start") caixa.comecarCorrecao();
    else if (pedido.action === "correct:cancel") caixa.largarCorrecao();
    else if (pedido.action === "correct") caixa.corrigir(pedido.text ?? "");
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the small window's buttons, and takes its line away with the conversation
  useEffect(() => {
    const janela = ponteDaJanela();
    if (!janela) return;
    const largar = janela.onState(agir);
    return () => {
      largar();
      revisao.current += 1;
      void janela.sync({
        sessionId,
        revision: revisao.current,
        owner: "conversa",
        modes: [],
        target: null,
        paused: false,
        view: { title: "" },
      });
    };
  }, [sessionId, agir]);
}
