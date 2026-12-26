import { useAtomValue } from "@effect/atom-react";
import {
  type BotDoChat,
  createJocaBotsAtoms,
  recusaDaPromocao,
  rotuloDosBots,
  SEM_BOTS,
} from "@t3tools/client-runtime/state/joca-bots";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { resolveThreadOrigin } from "@t3tools/client-runtime/thread-origin";
import { eChatDoBot, type EnvironmentId, type ScopedThreadRef } from "@t3tools/contracts";
import { idDaCopiaDoBot } from "@t3tools/shared/jocaBots";
import { StackActions, useNavigation } from "@react-navigation/native";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import type { AppBarAction } from "../../components/ui/AppBar.types";
import * as Dialog from "../../components/ui/Dialog";
import { connectionAtomRuntime } from "../../connection/runtime";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { useQuietThreadShell, useQuietThreadShellSelector } from "../../state/entities";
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

export const usePodePromover = (environmentId: BotDoChat["environmentId"]) =>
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

/** What a chat's header says and offers about bots: its own, or that it is one. */
export function useCabecalhoDosBots(ref: ScopedThreadRef | null): {
  readonly texto: string | null;
  readonly actions: ReadonlyArray<AppBarAction>;
} {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const shell = useQuietThreadShell(ref);
  const rotulo = rotuloDosBots(useBotsDoChat(ref), messages);
  const subagente =
    shell?.lineage.relationshipToParent === "subagent" && shell.lineage.sideChat !== true;
  const copiado = useQuietThreadShellSelector(
    ref === null || !subagente
      ? null
      : { environmentId: ref.environmentId, threadId: idDaCopiaDoBot(ref.threadId) },
    (copia) => copia !== null,
  );
  const eBot = shell !== null && (eChatDoBot(shell) || (subagente && !copiado));
  const origem =
    shell === null || !eBot ? null : resolveThreadOrigin(shell.source, shell.environmentId);
  const pai = origem === null || origem.kind === "workflow" ? null : origem.ref;
  const titulo = useQuietThreadShellSelector(pai, (chat) => chat?.title ?? null);
  const { promover, aPromover } = usePromoverBot();
  const podePromover = useAtomValue(bots.promote.permissionAtom(ref?.environmentId ?? null));

  if (ref === null) return { texto: null, actions: [] };
  const actions: AppBarAction[] = [];
  const nomeDoPai =
    titulo ?? (origem === null || origem.kind === "workflow" ? null : origem.title) ?? "";
  if (pai !== null) {
    actions.push({
      accessibilityLabel:
        nomeDoPai === "" ? gt`Back to its chat` : gt`Back to the chat ${{ title: nomeDoPai }}`,
      icon: "arrow.uturn.backward",
      onPress: () => navigation.dispatch(StackActions.push("Thread", { ...pai })),
    });
  }
  if (eBot && podePromover) {
    actions.push({
      accessibilityLabel: gt`Make it a chat`,
      icon: "arrow.up.right",
      loading: aPromover,
      disabled: aPromover,
      onPress: () => void promover(ref),
    });
  }
  if (rotulo !== null) {
    actions.push({
      accessibilityLabel: gt`Bots of this chat: ${{ summary: rotulo }}`,
      icon: "person.2",
      onPress: () => navigation.navigate("ThreadAgents", { ...ref }),
    });
  }
  const partes = [
    eBot ? (nomeDoPai === "" ? gt`Bot` : gt`Bot of ${{ title: nomeDoPai }}`) : null,
    rotulo,
  ].filter((parte) => parte !== null);
  return { texto: partes.length === 0 ? null : partes.join(" · "), actions };
}
