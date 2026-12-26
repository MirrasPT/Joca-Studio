import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type JocaAssistantActivity,
  jocaAssistantActivity,
  type JocaListedAssistant,
} from "@t3tools/client-runtime/state/joca-assistentes";
import { Atom } from "effect/reactivity";
import { msg } from "gt-react-native";

import { useQuietThreadShellSelector } from "../../state/entities";
import { environmentThreadShells } from "../../state/threads";
import { listaDosAssistentesAtom } from "./dados";

export const TEXTO_DO_ESTADO: Record<JocaAssistantActivity, string> = {
  preparing: msg("Getting ready"),
  off: msg("Machine off"),
  suspended: msg("Everything is stopped"),
  moved: msg("Stopped here"),
  waiting: msg("Waiting for you"),
  working: msg("Working now"),
  unread: msg("Unread reply"),
  free: msg("Free"),
};

/** The same colours as a chat's state everywhere else; the quiet states have none. */
export const COR_DO_ESTADO: Partial<Record<JocaAssistantActivity, string>> = {
  waiting: "bg-warning-foreground",
  working: "bg-adaptive-sky-600-400",
  unread: "bg-adaptive-emerald-600-400",
};

const chatDe = ({ assistant, environmentId }: JocaListedAssistant) =>
  assistant.mainThreadId === null ? null : scopeThreadRef(environmentId, assistant.mainThreadId);

export const useEstadoDoAssistente = (item: JocaListedAssistant): JocaAssistantActivity =>
  useQuietThreadShellSelector(chatDe(item), (chat) => jocaAssistantActivity(item, chat));

const algumAEsperaAtom = Atom.make((get) =>
  get(listaDosAssistentesAtom).assistants.some((item) => {
    const chat = chatDe(item);
    const shell = chat === null ? null : get(environmentThreadShells.quietThreadShellAtom(chat));
    return jocaAssistantActivity(item, shell) === "waiting";
  }),
).pipe(Atom.withLabel("joca:assistentes:algum-a-espera"));

/** Whether some assistant waits for me: the dot on the tab that is not open. */
export const useAlgumAssistenteAEspera = () => useAtomValue(algumAEsperaAtom);
