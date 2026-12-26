// Joca Studio — ASSIST: a janela flutuante do JOCA carrega esta mesma app na rota nua `/joca`
// (`apps/desktop/src/joca/assistente/janela.ts`). É um segundo renderer: o que só a janela principal
// deve fazer (notificações, browser interno, relatórios) pergunta aqui primeiro.
import { isElectron } from "../../env";

export const JOCA_ASSISTANT_ROUTE = "/joca";

/** Lido uma vez: uma janela não muda de papel sem recarregar. No Electron a rota vive no hash. */
export const isJocaAssistantWindow =
  typeof window !== "undefined" &&
  (isElectron
    ? window.location.hash.startsWith(`#${JOCA_ASSISTANT_ROUTE}`)
    : window.location.pathname === JOCA_ASSISTANT_ROUTE);

/** JOCA-OLHO: a janela do JOCA não sai da rota dela; o resto abre-se na janela principal. */
export function deveBloquearNavegacao(pathname: string): boolean {
  return pathname !== JOCA_ASSISTANT_ROUTE;
}
