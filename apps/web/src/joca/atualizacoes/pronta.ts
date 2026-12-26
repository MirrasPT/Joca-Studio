// Joca Studio — ATUALIZAR: o desktop descarrega sozinho; quando a versão está pronta, um aviso fica
// aberto com «Atualizar e reiniciar» e um clique instala (sem diálogo). A cápsula do T3 fica como está.
// O toast e a instalação carregam-se só quando há versão pronta, para não pesar no arranque.
import type { DesktopBridge, DesktopUpdateState } from "@t3tools/contracts";
import { getMessages, msg } from "gt-react";

import { isElectron } from "../../env";
import { versaoProntaAMostrar } from "./pronta.logic";

// No Electron a rota vive no hash (`../assistente/janela.ts`).
const caminhoAtual = () =>
  isElectron ? window.location.hash.replace(/^#/, "") : window.location.pathname;

async function oferecer(bridge: DesktopBridge, version: string): Promise<void> {
  const { toastManager } = await import("../../components/ui/toast");
  const m = await getMessages();
  const id = toastManager.add({
    type: "info",
    title: m(msg`Version ${{ version }} is ready`),
    timeout: 0,
    actionProps: {
      children: m(msg`Update and restart`),
      onClick: () => {
        toastManager.close(id);
        const aviso = toastManager.add({
          type: "loading",
          title: m(msg`Saving a copy of your data and installing. The app restarts by itself.`),
          timeout: 0,
        });
        // Uma falha já chega num aviso de erro do T3 (`installLocalUpdate`); aqui só se fecha o «a instalar».
        void import("../../components/sidebar/SidebarUpdatePill")
          .then(({ installLocalUpdate }) => installLocalUpdate(bridge, version))
          .then(
            (instalou) => {
              if (!instalou) toastManager.close(aviso);
            },
            (erro: unknown) => {
              toastManager.close(aviso);
              console.error("[joca-atualizar] install failed to start", erro);
            },
          );
      },
    },
  });
}

function iniciar(bridge: DesktopBridge): void {
  const mostradas = new Set<string>();
  const ver = (state: DesktopUpdateState | null) => {
    const versao = versaoProntaAMostrar(state, mostradas, caminhoAtual());
    if (versao === null) return;
    mostradas.add(versao);
    void oferecer(bridge, versao).catch((erro: unknown) =>
      console.error("[joca-atualizar] could not show the update notice", erro),
    );
  };
  bridge.onUpdateState(ver);
  bridge
    .getUpdateState()
    .then(ver, (erro: unknown) =>
      console.warn("[joca-atualizar] could not read the update state", erro),
    );
}

if (typeof window !== "undefined" && window.desktopBridge !== undefined) {
  iniciar(window.desktopBridge);
}
