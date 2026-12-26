import { useGT } from "gt-react";

import { toastManager } from "../../components/ui/toast";
import { useAbrirPaginaDosAssistentes } from "./abrir";
import { apagarAssistente, mostrarApagado } from "./dados";
import type { AssistenteNaLista } from "./lista";
import { textoDoEcra } from "~/joca/i18n/texto";

/** Takes a deletion that stopped halfway from where it was. Its name was confirmed the first time. */
export function useAcabarDeApagar() {
  const gt = useGT();
  const abrirPagina = useAbrirPaginaDosAssistentes();
  return async ({ assistente, environmentId, maquina }: AssistenteNaLista): Promise<void> => {
    const resultado = await apagarAssistente(environmentId, {
      assistantId: assistente.id,
      confirmName: assistente.name,
    });
    if (resultado._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`${{ name: assistente.name }} isn't fully deleted yet`,
        description: textoDoEcra(resultado.error),
      });
      return;
    }
    mostrarApagado({ name: assistente.name, maquina, pasta: resultado.value.keptFolder });
    abrirPagina();
  };
}
