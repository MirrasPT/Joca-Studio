// O aviso do sistema feito pela própria app: só assim leva botões, que a página não consegue pôr.
import type { JocaNoticeToast, JocaNoticeToastAction } from "@t3tools/contracts";
import * as Electron from "electron";

export interface Notificacoes {
  readonly mostrar: (aviso: JocaNoticeToast) => boolean;
  readonly fechar: (ids: ReadonlyArray<string>) => void;
  readonly fecharTudo: () => void;
}

export function criarNotificacoes(
  responder: (resposta: JocaNoticeToastAction) => void,
): Notificacoes {
  // Sem esta referência a notificação é apagada da memória e o clique perde-se.
  const abertas = new Map<string, Electron.Notification>();

  const fecharUma = (id: string) => {
    const notificacao = abertas.get(id);
    abertas.delete(id);
    notificacao?.close();
  };

  return {
    mostrar: (aviso) => {
      if (!Electron.Notification.isSupported()) return false;
      fecharUma(aviso.id);
      const notificacao = new Electron.Notification({
        title: aviso.title,
        body: aviso.body,
        silent: aviso.silent,
        actions: aviso.actions.map(({ label }) => ({ type: "button", text: label })),
        // O que espera por uma resposta fica no ecrã até ela vir.
        ...(aviso.stays ? { timeoutType: "never" } : {}),
      });
      let respondido = false;
      const uma = (action: string | null) => {
        if (respondido) return;
        respondido = true;
        fecharUma(aviso.id);
        responder({ id: aviso.id, seen: aviso.seen, action });
      };
      notificacao.on("click", () => uma(null));
      notificacao.on("action", ({ actionIndex }) => {
        const escolhida = aviso.actions[actionIndex];
        if (escolhida !== undefined) uma(escolhida.id);
      });
      // O Windows dá «close» ao arrumar o aviso no centro de notificações, onde ainda se pode carregar.
      notificacao.on("failed", () => abertas.delete(aviso.id));
      abertas.set(aviso.id, notificacao);
      notificacao.show();
      return true;
    },
    fechar: (ids) => {
      for (const id of ids) fecharUma(id);
    },
    fecharTudo: () => {
      for (const id of abertas.keys()) fecharUma(id);
    },
  };
}
