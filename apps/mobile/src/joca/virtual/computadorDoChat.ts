// Joca Studio — the computer of the assistant a chat answers to, as that chat shows it.
import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import { jocaAssistantOfChat } from "@t3tools/client-runtime/state/joca-assistentes";
import { paiDoBot } from "@t3tools/client-runtime/state/joca-bots";
import type { AssistantId, EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { Platform } from "react-native";

import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useListaDosAssistentes } from "../assistentes/dados";
import { virtualAtoms, virtualComandos } from "./dados";

export interface ComputadorDoChat {
  readonly environmentId: EnvironmentId;
  readonly screenId: AssistantId;
  readonly nome: string;
  /** The person holds the mouse and keyboard of its screen. */
  readonly inControl: boolean;
  readonly podeOperar: boolean;
  readonly refresh: () => void;
}

/** Null on a chat with no assistant, on a bot's chat, and outside Android. */
export function useComputadorDoChat(ref: ScopedThreadRef | null): ComputadorDoChat | null {
  const shell = useQuietThreadShell(ref);
  const { assistants } = useListaDosAssistentes();
  const item =
    Platform.OS !== "android" || ref === null || shell === null || paiDoBot(shell) !== null
      ? null
      : jocaAssistantOfChat(assistants, {
          environmentId: ref.environmentId,
          threadId: ref.threadId,
          projectId: shell.projectId,
          launcher: null,
        });
  // Asked only by the chat on screen: those under it stay mounted.
  const focused = useIsFocused();
  const estado = useEnvironmentQuery(
    item !== null && focused
      ? virtualAtoms.presence({ environmentId: item.environmentId, input: {} })
      : null,
  );
  const podeOperar = useAtomValue(
    virtualComandos.session.permissionAtom(item?.environmentId ?? null),
  );
  if (item === null) return null;
  return {
    environmentId: item.environmentId,
    screenId: item.assistant.id,
    nome: item.assistant.name,
    inControl: estado.data?.inControl.includes(item.assistant.id) ?? false,
    podeOperar,
    refresh: estado.refresh,
  };
}
