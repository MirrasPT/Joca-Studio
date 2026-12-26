import { useAtomValue } from "@effect/atom-react";
import {
  createJocaAssistantPlacesAtom,
  isPermanentChat,
  listedInChats,
  withoutAssistantProjects,
} from "@t3tools/client-runtime/state/joca-chats";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";

import { environmentProjects } from "../../state/projects";
import { environmentServerConfigsAtom } from "../../state/server";
import { listaDosAssistentesAtom } from "../assistentes/dados";
import { useChatsDasRotinas } from "../rotinas/chats";

const lugaresDosAssistentesAtom = createJocaAssistantPlacesAtom({
  configsAtom: environmentServerConfigsAtom,
  projectsAtom: environmentProjects.projectsAtom,
  assistantsAtom: listaDosAssistentesAtom,
});

/** The chats of the Chats tab: the bots stay out, and so do the assistants' own unless searching. */
export const useSoChats = (threads: ReadonlyArray<EnvironmentThreadShell>, searching: boolean) =>
  listedInChats(threads, useAtomValue(lugaresDosAssistentesAtom), useChatsDasRotinas(), searching);

export const useEChatPermanente = (chat: EnvironmentThreadShell) =>
  useAtomValue(lugaresDosAssistentesAtom, (places) => isPermanentChat(places, chat));

/** The chats that can be selected for a bulk action. */
export function useSemChatsPermanentes(threads: ReadonlyArray<EnvironmentThreadShell>) {
  const places = useAtomValue(lugaresDosAssistentesAtom);
  return places.permanentChats.size === 0
    ? threads
    : threads.filter((thread) => !isPermanentChat(places, thread));
}

/** The projects without the assistants' folders. */
export const useSemProjetosDosAssistentes = (projects: ReadonlyArray<EnvironmentProject>) =>
  withoutAssistantProjects(projects, useAtomValue(lugaresDosAssistentesAtom));
