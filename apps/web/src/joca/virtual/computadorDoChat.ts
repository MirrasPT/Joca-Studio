// Joca Studio — the assistant a chat answers to, whose computer the chat's panel shows.
import { useAtomValue } from "@effect/atom-react";
import { jocaAssistantOfChat } from "@t3tools/client-runtime/state/joca-assistentes";
import { paiDoBot } from "@t3tools/client-runtime/state/joca-bots";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentId, JocaAssistant, ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { environmentThreadShells } from "../../state/threads";
import { listaDosAssistentesAtom } from "../assistentes/dados";

interface AssistenteDoChat {
  readonly environmentId: EnvironmentId;
  readonly assistant: JocaAssistant;
}

const assistenteDoChatAtom = Atom.family((key: string) => {
  const ref = parseThreadKey(key);
  return Atom.make((get): AssistenteDoChat | null => {
    const shell = get(environmentThreadShells.quietThreadShellAtom(ref));
    if (shell === null) return null;
    return jocaAssistantOfChat(
      get(listaDosAssistentesAtom).assistentes.map((item) => ({
        environmentId: item.environmentId,
        assistant: item.assistente,
      })),
      { ...ref, projectId: shell.projectId, launcher: paiDoBot(shell) },
    );
  }).pipe(
    // The list is new on every reading of a machine; the assistant is not.
    Atom.withEquality<AssistenteDoChat | null>((a, b) => a?.assistant === b?.assistant),
    Atom.withLabel(`joca-virtual:assistant-of:${key}`),
  );
});

const SEM_CHAT = Atom.make<AssistenteDoChat | null>(null);
const atomDe = (ref: ScopedThreadRef | null | undefined) =>
  ref ? assistenteDoChatAtom(threadKey(ref)) : SEM_CHAT;

/** Null on a chat that answers to no assistant. */
export const useAssistenteDoChat = (ref: ScopedThreadRef | null | undefined) =>
  useAtomValue(atomDe(ref));

export const useTemAssistente = (ref: ScopedThreadRef | null) =>
  useAtomValue(atomDe(ref), (assistente) => assistente !== null);
