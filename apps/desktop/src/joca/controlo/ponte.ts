// A ponte entre o controlo e quem lhe fala de fora: o canal do servidor (`DesktopBrowserHost`) e o
// ícone junto ao relógio. Sem importar o Electron, para não o trazer para quem só quer falar.
import type { JocaControlDesktopPedido, JocaControlDesktopResposta } from "@t3tools/contracts";

import type { Controlo } from "./controlo.ts";

let controlo: Controlo | undefined;
let responder: ((requestId: string, resposta: JocaControlDesktopResposta) => void) | undefined;

export const definirControlo = (criado: Controlo | undefined): void => {
  controlo = criado;
};
export const controloAtual = (): Controlo | undefined => controlo;
export const pararControloSeHouver = (): void => controlo?.pararSeHouver();
export const servidorDoControloSaiu = (): void => controlo?.semServidor();

export const definirRespostaDeControlo = (
  fn: (requestId: string, resposta: JocaControlDesktopResposta) => void,
): void => {
  responder = fn;
};

/** Responde sempre: sem controlo, o servidor não começa. */
export const receberDoServidor = (requestId: string, pedido: JocaControlDesktopPedido): void => {
  const indisponivel: JocaControlDesktopResposta = { ready: false, reason: "unavailable" };
  void (controlo?.receber(pedido) ?? Promise.resolve(indisponivel))
    .catch(() => indisponivel)
    .then((resposta) => responder?.(requestId, resposta));
};
