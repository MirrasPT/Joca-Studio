import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { Atom } from "effect/reactivity";
import { msg } from "gt-react";

import { useQuietThreadShellSelector } from "../../state/entities";
import { environmentThreadShells } from "../../state/threads";
import type { SidebarThreadSummary } from "../../types";
import { estadoDoChat } from "../navegacao/navegacao.logic";
import { listaDosAssistentesAtom } from "./dados";
import { type EstadoDoAssistente, estadoAntesDeDesligar, estadoDoAssistente } from "./estado";
import type { AssistenteNaLista } from "./lista";

export const TEXTO_DO_ESTADO: Record<EstadoDoAssistente, string> = {
  preparar: msg("Getting ready"),
  aApagar: msg("Deleting…"),
  porApagar: msg("Not fully deleted"),
  desligada: msg("Machine off"),
  suspenso: msg("Everything is stopped"),
  mudou: msg("Stopped here"),
  espera: msg("Waiting for you"),
  trabalhar: msg("Working now"),
  porLer: msg("Unread reply"),
  livre: msg("Free"),
};

/** Of a machine that is off, nobody knows what is going on now. */
export const TEXTO_DE_ANTES = { ...TEXTO_DO_ESTADO, trabalhar: msg("Was working") };

/** The same colours as a chat's state everywhere else; the quiet states have none. */
export const COR_DO_ESTADO: Partial<Record<EstadoDoAssistente, string>> = {
  porApagar: "bg-warning",
  espera: "bg-warning",
  trabalhar: "bg-info",
  porLer: "bg-success",
};

const chatDe = ({ assistente, environmentId }: AssistenteNaLista) =>
  assistente.mainThreadId === null ? null : scopeThreadRef(environmentId, assistente.mainThreadId);

const sinais = (item: AssistenteNaLista, chat: SidebarThreadSummary | null) => ({
  state: item.assistente.state,
  ligada: item.ligada,
  suspenso: item.suspenso,
  mudou: item.assistente.moved !== undefined,
  aApagar: item.aApagar,
  pedidos: item.pedidos,
  chat: chat === null ? null : estadoDoChat(chat),
});

export function useEstadoDoAssistente(item: AssistenteNaLista): EstadoDoAssistente {
  return useQuietThreadShellSelector(chatDe(item), (chat) =>
    estadoDoAssistente(sinais(item, chat)),
  );
}

export function useEstadoAntesDeDesligar(item: AssistenteNaLista): EstadoDoAssistente | null {
  return useQuietThreadShellSelector(chatDe(item), (chat) =>
    estadoAntesDeDesligar(sinais(item, chat)),
  );
}

const algumAEsperaAtom = Atom.make((get) =>
  get(listaDosAssistentesAtom).assistentes.some((item) => {
    const chat = chatDe(item);
    return (
      estadoDoAssistente(
        sinais(
          item,
          chat === null ? null : get(environmentThreadShells.quietThreadShellAtom(chat)),
        ),
      ) === "espera"
    );
  }),
).pipe(Atom.withLabel("joca:assistentes:algum-a-espera"));

/** Whether some assistant waits for me: the dot on the tab that is not open. */
export const useAlgumAssistenteAEspera = () => useAtomValue(algumAEsperaAtom);
