import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts";
import { useMemo } from "react";

import { listaDosAssistentesAtom } from "../assistentes/dados";

const SEM_MAQUINAS: ReadonlyArray<EnvironmentId> = [];

/** The machines still stopped because they came out of a backup. */
export function useMaquinasRestauradas(): ReadonlyArray<EnvironmentId> {
  // A string, so the chat list only renders again when the set itself changes.
  const chave = useAtomValue(listaDosAssistentesAtom, (lista) => lista.restored.join("\n"));
  return useMemo(
    () => (chave === "" ? SEM_MAQUINAS : chave.split("\n").map((id) => EnvironmentId.make(id))),
    [chave],
  );
}
