import { useAtomValue } from "@effect/atom-react";
import { createJocaBotsAtoms, recusaDaPromocao } from "@t3tools/client-runtime/state/joca-bots";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { eChatDoBot, type EnvironmentId, type ScopedThreadRef } from "@t3tools/contracts";
import { idDaCopiaDoBot } from "@t3tools/shared/jocaBots";
import { useNavigate } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { toastManager } from "../../components/ui/toast";
import { connectionAtomRuntime } from "../../connection/runtime";
import { randomUUID } from "../../lib/utils";
import { useQuietThreadShellSelector } from "../../state/entities";
import { environmentPresentations } from "../../state/presentation";
import { environmentShell } from "../../state/shell";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadFamilies,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";

export const bots = createJocaBotsAtoms(connectionAtomRuntime, {
  shells: environmentThreadShells,
  details: environmentThreadDetails,
  familyAtom: threadFamilies.familyAtom,
  arrivingAtom: Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      if (get(environmentShell.hasSnapshotAtom(environmentId))) return false;
      const fase = get(environmentPresentations.connectionPhaseAtom(environmentId));
      return fase === "connecting" || fase === "connected";
    }),
  ),
});

export const useBotsDoChat = (ref: ScopedThreadRef) => useAtomValue(bots.botsAtom(ref));

export const usePodePromover = (ref: ScopedThreadRef) =>
  useAtomValue(bots.promote.permissionAtom(ref.environmentId));

/** Whether this thread is still a bot of another chat, a subagent included. */
export function useEBot(ref: ScopedThreadRef | null): boolean {
  const tipo = useQuietThreadShellSelector(ref, (shell) =>
    shell === null
      ? null
      : eChatDoBot(shell)
        ? "bot"
        : shell.lineage.relationshipToParent === "subagent" && shell.lineage.sideChat !== true
          ? "subagente"
          : null,
  );
  const copiado = useQuietThreadShellSelector(
    ref === null || tipo !== "subagente"
      ? null
      : { environmentId: ref.environmentId, threadId: idDaCopiaDoBot(ref.threadId) },
    (shell) => shell !== null,
  );
  return tipo === "bot" || (tipo === "subagente" && !copiado);
}

export function usePromoverBot() {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const promote = useAtomCommand(bots.promote, { reportFailure: false });
  const [aPromover, setAPromover] = useState(false);

  const promover = async (ref: ScopedThreadRef) => {
    setAPromover(true);
    const resultado = await promote({
      environmentId: ref.environmentId,
      input: { threadId: ref.threadId, requestId: randomUUID() },
    }).finally(() => setAPromover(false));
    if (resultado._tag === "Failure") {
      const id = toastManager.add({
        type: "error",
        title: gt`The bot is still a bot`,
        description: recusaDaPromocao(squashAtomCommandFailure(resultado), messages),
        actionProps: {
          children: gt`Try again`,
          onClick: () => {
            toastManager.close(id);
            void promover(ref);
          },
        },
      });
      return;
    }
    const { threadId, copied } = resultado.value;
    toastManager.add({
      type: "success",
      title: copied ? gt`I made a new chat from this bot` : gt`This bot is now a chat`,
      description: gt`You can find it in the sidebar.`,
    });
    if (copied) {
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams({ environmentId: ref.environmentId, threadId }),
      });
    }
  };
  return { promover, aPromover };
}
