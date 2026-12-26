import { useState } from "react";

import type { Edicao } from "./edicao";

// Outlives the page: leaving it with unsaved text, or by mistake, never loses what was written.
const porGuardar = new Map<string, Edicao>();

/** The unsaved text of one field, still there when the person comes back to its page. */
export function useEdicao(chave: string) {
  const [edicao, setEdicao] = useState(() => porGuardar.get(chave) ?? null);
  const mudar = (seguinte: (anterior: Edicao | null) => Edicao | null) => {
    const nova = seguinte(porGuardar.get(chave) ?? null);
    if (nova === null) porGuardar.delete(chave);
    else porGuardar.set(chave, nova);
    setEdicao(nova);
  };
  return [edicao, mudar] as const;
}
