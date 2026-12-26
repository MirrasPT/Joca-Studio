import type { EnvironmentId } from "@t3tools/contracts";
import { useState } from "react";

import { encerrarImportacao, verificarImportacao } from "./dados";

type Pedido = "check" | Parameters<typeof encerrarImportacao>[1];

/** What the person can ask of an import that stopped, one thing at a time. */
export function useImportacao(environmentId: EnvironmentId) {
  const [aPedir, setAPedir] = useState<Pedido | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const pedir = async (pedido: Pedido) => {
    setAPedir(pedido);
    setFalha(null);
    const resultado =
      pedido === "check"
        ? await verificarImportacao(environmentId)
        : await encerrarImportacao(environmentId, pedido);
    setAPedir(null);
    if (resultado._tag === "Failure") setFalha(resultado.error);
  };
  return { aPedir, falha, pedir };
}
