// oxlint-disable effecttsgo/crypto-random-uuid, effecttsgo/global-timers -- Promessas chamadas de callbacks do Electron, fora do runtime do Effect.
// Joca Studio — COFRE-SRV: a app de computador pede o cofre ao seu servidor pelo canal privado do
// browser (fds 6/7). O `DesktopBrowserHost` regista o envio (evento `cofre`) e entrega as respostas
// (comando `cofreResposta`). Pedidos e respostas levam palavras-passe: nunca vão para logs.
import type { JocaCofreDesktopPedido, JocaCofreDesktopResposta } from "@t3tools/contracts";

const PRAZO_MS = 10_000;

type Envio = (requestId: string, pedido: JocaCofreDesktopPedido) => void;

let envio: Envio | undefined;
const pendentes = new Map<string, (resposta: JocaCofreDesktopResposta) => void>();

export const definirEnvio = (fn: Envio | undefined): void => {
  envio = fn;
};

/** Nunca rejeita: sem servidor, ou sem resposta em 10 s, responde `indisponivel`. */
export const pedirAoServidor = (
  pedido: JocaCofreDesktopPedido,
  prazoMs = PRAZO_MS,
): Promise<JocaCofreDesktopResposta> => {
  const enviar = envio;
  if (!enviar) return Promise.resolve({ ok: false, motivo: "indisponivel" });
  const requestId = crypto.randomUUID();
  return new Promise((resolve) => {
    const relogio = setTimeout(() => {
      pendentes.delete(requestId);
      resolve({ ok: false, motivo: "indisponivel" });
    }, prazoMs);
    pendentes.set(requestId, (resposta) => {
      clearTimeout(relogio);
      pendentes.delete(requestId);
      resolve(resposta);
    });
    try {
      enviar(requestId, pedido);
    } catch {
      pendentes.get(requestId)?.({ ok: false, motivo: "indisponivel" });
    }
  });
};

export const receberResposta = (requestId: string, resposta: JocaCofreDesktopResposta): void => {
  pendentes.get(requestId)?.(resposta);
};
