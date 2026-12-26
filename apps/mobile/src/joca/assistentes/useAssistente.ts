import {
  jocaAssistantsRefusal,
  type JocaListedAssistant,
} from "@t3tools/client-runtime/state/joca-assistentes";
import type { JocaAssistantPatch } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { mudarAssistente, useListaDosAssistentes, usePodeGerir } from "./dados";

export function useAssistente(alvo: {
  readonly environmentId: string;
  readonly assistantId: string;
}) {
  const { assistants, loading } = useListaDosAssistentes();
  return {
    loading,
    item:
      assistants.find(
        ({ assistant, environmentId }) =>
          environmentId === alvo.environmentId && assistant.id === alvo.assistantId,
      ) ?? null,
  };
}

/** Why the assistant can be looked at but not changed right now; null when it can. */
export function useMotivo({ assistant, connected, environmentId, machine }: JocaListedAssistant) {
  const gt = useGT();
  const podeGerir = usePodeGerir(environmentId);
  if (!connected) {
    return gt`${{ machine }} is off. You can look, and change things when it is back.`;
  }
  if (assistant.state !== "ready") {
    return gt`It is still being prepared. You can change it in a moment.`;
  }
  return podeGerir ? null : gt`This device can look at this assistant, but not change it.`;
}

interface Tentativa {
  readonly patch: JocaAssistantPatch;
  readonly falha: string | null;
  /** Another device changed the assistant first: there is nothing to send again. */
  readonly conflito?: boolean;
  /** Once saved: the choice shown holds until the live list reaches this revision. */
  readonly revision: number | null;
}

/** Saves one choice at a time, keeping it on screen while it is saved and after a failure. */
export function useGravar({ assistant, environmentId }: JocaListedAssistant) {
  const [tentativa, setTentativa] = useState<Tentativa | null>(null);
  const [aGravar, setAGravar] = useState(false);
  const gravar = async (patch: JocaAssistantPatch) => {
    setAGravar(true);
    setTentativa({ patch, falha: null, revision: null });
    const resultado = await mudarAssistente(environmentId, {
      assistantId: assistant.id,
      baseRevision: assistant.revision,
      patch,
    });
    setAGravar(false);
    setTentativa(
      resultado._tag === "Success"
        ? { patch, falha: null, revision: resultado.value.assistant.revision }
        : jocaAssistantsRefusal(resultado.cause) === "conflict"
          ? // What the other device chose shows, instead of the refused choice.
            { patch: {}, falha: resultado.error, revision: null, conflito: true }
          : { patch, falha: resultado.error, revision: null },
    );
  };
  return {
    escolhido:
      tentativa !== null && (tentativa.revision === null || assistant.revision < tentativa.revision)
        ? { ...assistant, ...tentativa.patch }
        : assistant,
    aGravar,
    falha: tentativa?.falha ?? null,
    gravar,
    /** For the name and the image, which save on their own: the choices wait for them. */
    ocupar: setAGravar,
    repetir:
      tentativa === null || tentativa.conflito === true
        ? undefined
        : () => void gravar(tentativa.patch),
    desistir: () => setTentativa(null),
  };
}
