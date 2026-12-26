// JOCA: VOZ-LIVE — the requests of this window on their way to a chat; the rules of the retries
// are shared with the phone. Kept in the tab's session, so a reload sends them again.
import { criarFilaDePedidos } from "@t3tools/client-runtime/joca/conversa-voz/fila-de-pedidos";

export { pausa, type PedidoDeVoz } from "@t3tools/client-runtime/joca/conversa-voz/fila-de-pedidos";

const CHAVE = "joca:voz:pedidos";

export const { enviarPedido, enviarSemRepetir, recolherPedidos, largarPedidos, pedidosPorEnviar } =
  criarFilaDePedidos({
    ler: () => window.sessionStorage.getItem(CHAVE),
    gravar: (valor) => {
      if (valor === null) window.sessionStorage.removeItem(CHAVE);
      else window.sessionStorage.setItem(CHAVE, valor);
    },
  });
