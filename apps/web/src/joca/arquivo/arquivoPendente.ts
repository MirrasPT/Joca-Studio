// Joca Studio — Arquivo pendente (ARQ-P) no computador: os pedidos para máquinas desligadas ficam
// neste aparelho até elas voltarem.

import {
  criarArquivoPendente,
  lerPedidosGravados,
} from "@t3tools/client-runtime/state/joca-arquivo-pendente";

const CHAVE = "joca:arquivo-pendente";

const armazenamento = (): Storage | null =>
  typeof window === "undefined" ? null : window.localStorage;

export const arquivoPendente = criarArquivoPendente({
  ler: () => {
    try {
      return lerPedidosGravados(armazenamento()?.getItem(CHAVE) ?? null);
    } catch {
      return [];
    }
  },
  gravar: (pedidos) => {
    try {
      if (pedidos.length === 0) armazenamento()?.removeItem(CHAVE);
      else armazenamento()?.setItem(CHAVE, JSON.stringify(pedidos));
    } catch {
      // Sem armazenamento, os pedidos duram até a app fechar.
    }
  },
});
