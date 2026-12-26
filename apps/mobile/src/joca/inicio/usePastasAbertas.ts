// Joca Studio (M-INICIO): que pastas do Início estão abertas. Fechadas por omissão (há dezenas de
// projetos); a escolha fica neste telemóvel, como a língua (`joca/i18n`), lida de forma síncrona.
import Storage from "expo-sqlite/kv-store";
import { useState } from "react";

const CHAVE = "joca.inicio.pastasAbertas";

function lerAbertas(): ReadonlySet<string> {
  try {
    const valor: unknown = JSON.parse(Storage.getItemSync(CHAVE) ?? "[]");
    return new Set(Array.isArray(valor) ? valor.filter((key) => typeof key === "string") : []);
  } catch {
    return new Set();
  }
}

export function usePastasAbertas() {
  const [abertas, setAbertas] = useState(lerAbertas);
  const alternar = (scopeKey: string) => {
    const seguinte = new Set(abertas);
    if (!seguinte.delete(scopeKey)) seguinte.add(scopeKey);
    setAbertas(seguinte);
    try {
      Storage.setItemSync(CHAVE, JSON.stringify([...seguinte]));
    } catch (error) {
      // The folder still toggles for this session; only the memory of it is lost.
      console.warn("[joca] could not save the open folders", error);
    }
  };
  return { abertas, alternar } as const;
}
