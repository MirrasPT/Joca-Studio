import { useAtomValue } from "@effect/atom-react";
import {
  type BotDoChat,
  createJocaBotsAtoms,
  recusaDaPromocao,
  SEM_BOTS,
} from "@t3tools/client-runtime/state/joca-bots";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { StackActions, useNavigation } from "@react-navigation/native";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { connectionAtomRuntime } from "../../connection/runtime";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { environmentShell } from "../../state/shell";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadFamilies,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

const bots = createJocaBotsAtoms(connectionAtomRuntime, {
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
const SEM_BOTS_ATOM = Atom.make(SEM_BOTS).pipe(Atom.withLabel("mobile-joca-bots:empty"));

export const useBotsDoChat = (ref: ScopedThreadRef | null) =>
  useAtomValue(ref === null ? SEM_BOTS_ATOM : bots.botsAtom(ref));

export const usePodePromover = (environmentId: BotDoChat["environmentId"] | null) =>
  useAtomValue(bots.promote.permissionAtom(environmentId));

export const podePromoverEm = (environmentId: BotDoChat["environmentId"]) =>
  appAtomRegistry.get(bots.promote.permissionAtom(environmentId));

export const useMaquinaLigada = (environmentId: BotDoChat["environmentId"]) =>
  useAtomValue(
    environmentPresentations.connectionPhaseAtom(environmentId),
    (phase) => phase === "connected",
  );

export function usePromoverBot() {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const promote = useAtomCommand(bots.promote, { reportFailure: false });
  const [aPromover, setAPromover] = useState(false);
  const promover = async (ref: ScopedThreadRef) => {
    setAPromover(true);
    const resultado = await promote({
      environmentId: ref.environmentId,
      input: { threadId: ref.threadId, requestId: uuidv4() },
    }).finally(() => setAPromover(false));
    if (resultado._tag === "Failure") {
      Dialog.confirm({
        title: gt`The bot is still a bot`,
        message: recusaDaPromocao(squashAtomCommandFailure(resultado), messages),
        confirmText: gt`Try again`,
        onConfirm: () => void promover(ref),
      });
      return;
    }
    const { threadId, copied } = resultado.value;
    Dialog.alert(
      copied ? gt`I made a new chat from this bot` : gt`This bot is now a chat`,
      gt`You can find it in the chat list.`,
    );
    if (copied) {
      navigation.dispatch(
        StackActions.push("Thread", { environmentId: ref.environmentId, threadId }),
      );
    }
  };
  return { promover, aPromover };
}
