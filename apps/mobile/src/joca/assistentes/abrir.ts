import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { JocaListedAssistant } from "@t3tools/client-runtime/state/joca-assistentes";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type JocaAssistant,
  type ScopedThreadRef,
  WS_METHODS,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { connectionAtomRuntime } from "../../connection/runtime";
import { useSelectWorkspaceDetail } from "../../features/layout/workspace/useSelectWorkspaceDetail";
import { appAtomRegistry } from "../../state/atom-registry";
import { readThreadShell } from "../../state/entities";
import { environmentThreadShells } from "../../state/threads";
import { correr } from "../avisos/rpc";

const garantirChat = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:assistant-chat-ensure",
  tag: WS_METHODS.jocaMainChatEnsure,
});

const PRAZO_DO_CHAT_MS = 20_000;
const PRAZO_DA_LISTA_MS = 10_000;

function esperarPeloChat(ref: ScopedThreadRef): Promise<void> {
  if (readThreadShell(ref) !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const acabar = () => {
      clearTimeout(corte);
      parar();
      resolve();
    };
    const corte = setTimeout(acabar, PRAZO_DA_LISTA_MS);
    const parar = appAtomRegistry.subscribe(
      environmentThreadShells.threadShellAtom(ref),
      (shell) => {
        if (shell !== null) acabar();
      },
    );
  });
}

/** Opens an assistant's permanent chat on the machine it lives on, and says why when it can't. */
export function useAbrirAssistente() {
  const gt = useGT();
  const selectDetail = useSelectWorkspaceDetail();
  const aAbrir = useRef(false);
  return async (input: {
    readonly environmentId: EnvironmentId;
    readonly assistant: Pick<JocaAssistant, "id" | "name" | "mainThreadId">;
    readonly connected: JocaListedAssistant["connected"];
  }): Promise<void> => {
    // Two quick taps open one chat.
    if (aAbrir.current) return;
    aAbrir.current = true;
    const { environmentId, assistant, connected } = input;
    const abrir = ({ threadId }: ScopedThreadRef) =>
      selectDetail({ name: "Thread", params: { environmentId, threadId } });
    const abrirOChat = async () => {
      const conhecido =
        assistant.mainThreadId === null
          ? null
          : scopeThreadRef(environmentId, assistant.mainThreadId);
      if (conhecido !== null && (!connected || readThreadShell(conhecido) !== null)) {
        abrir(conhecido);
        return;
      }
      const resultado = await correr(
        garantirChat,
        environmentId,
        { assistantId: assistant.id },
        PRAZO_DO_CHAT_MS,
      );
      if (resultado._tag === "Failure") {
        Dialog.alert(gt`Couldn't open ${{ name: assistant.name }}`, resultado.error);
        return;
      }
      const chat = scopeThreadRef(environmentId, resultado.value.threadId);
      await esperarPeloChat(chat);
      abrir(chat);
    };
    // Not try/finally: the React Compiler skips a hook that has one.
    await abrirOChat().finally(() => {
      aAbrir.current = false;
    });
  };
}
