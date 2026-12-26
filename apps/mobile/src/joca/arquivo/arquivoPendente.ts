// Joca Studio — Arquivo pendente (ARQ-P) no telemóvel: os pedidos para máquinas desligadas ficam
// neste aparelho até elas voltarem.

import {
  criarArquivoPendente,
  lerPedidosGravados,
} from "@t3tools/client-runtime/state/joca-arquivo-pendente";
import Storage from "expo-sqlite/kv-store";

const CHAVE = "joca:arquivo-pendente";

export const arquivoPendente = criarArquivoPendente({
  ler: () => {
    try {
      return lerPedidosGravados(Storage.getItemSync(CHAVE));
    } catch {
      return [];
    }
  },
  gravar: (pedidos) => {
    try {
      if (pedidos.length === 0) Storage.removeItemSync(CHAVE);
      else Storage.setItemSync(CHAVE, JSON.stringify(pedidos));
    } catch {
      // Sem armazenamento, os pedidos duram até a app fechar.
    }
  },
});
