// Joca Studio — what a chat's header says and offers about bots: its own, or that it is one.
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  estadoDoBot,
  rotuloDoEstado,
  rotuloDosBots,
} from "@t3tools/client-runtime/state/joca-bots";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Platform } from "react-native";

import type { AppBarAction } from "../../components/ui/AppBar.types";
import { useThreadListActions } from "../../features/home/useThreadListActions";
import { useQuietThreadShellSelector } from "../../state/entities";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import { useParagemDoBot, useTempoDoBot } from "./acoes";
import { useBotsDoChat, usePodePromover, usePromoverBot } from "./estado";
import { FolhaDosBots } from "./FolhaDosBots";
import { guardarOrdem, useOrigemDoBot } from "./troca";

export function useCabecalhoDosBots(ref: ScopedThreadRef | null): {
  readonly texto: string | null;
  /** The text takes the place of the chat's usual line, instead of going before it. */
  readonly soTexto: boolean;
  readonly actions: ReadonlyArray<AppBarAction>;
  readonly folha: ReactNode;
} {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const android = Platform.OS === "android";
  const { shell, eBot, origem, pai } = useOrigemDoBot(ref);
  const lista = useBotsDoChat(ref);
  const rotulo = rotuloDosBots(lista, messages);
  const doPai = useBotsDoChat(android ? pai : null);
  const titulo = useQuietThreadShellSelector(pai, (chat) => chat?.title ?? null);
  const { promover, aPromover } = usePromoverBot();
  const podePromover = usePodePromover(ref?.environmentId ?? null);
  const { presentation } = useEnvironmentPresentation(ref?.environmentId ?? null);
  const podeOperar =
    useEnvironmentScope(ref?.environmentId ?? null, AuthOrchestrationOperateScope) &&
    presentation?.connection.phase === "connected";
  const { pedirParagem, aParar } = useParagemDoBot();
  const { archiveThread } = useThreadListActions();
  const tempo = useTempoDoBot();
  const [aberta, setAberta] = useState(false);
  // Going back from a bot finds the panel it was opened from still up.
  const focused = useIsFocused();

  if (ref === null) return { texto: null, soTexto: false, actions: [], folha: null };
  const eu =
    doPai.bots.find((bot) => bot.ref !== null && threadKey(bot.ref) === threadKey(ref)) ?? null;
  const actions: AppBarAction[] = [];
  const nomeDoPai =
    titulo ?? (origem === null || origem.kind === "workflow" ? null : origem.title) ?? "";

  if (eBot && android && eu !== null && eu.stops.length > 0 && podeOperar) {
    actions.push({
      accessibilityLabel: gt`Stop agent ${{ label: eu.title }}`,
      icon: "stop.fill",
      pinned: true,
      disabled: aParar,
      onPress: () => pedirParagem(eu),
    });
  }
  if (eBot && podePromover) {
    actions.push({
      accessibilityLabel: gt`Make it a chat`,
      icon: "arrow.up.right",
      pinned: true,
      loading: aPromover,
      disabled: aPromover,
      onPress: () => void promover(ref),
    });
  }
  if (pai !== null) {
    actions.push({
      accessibilityLabel:
        nomeDoPai === "" ? gt`Back to its chat` : gt`Back to the chat ${{ title: nomeDoPai }}`,
      icon: "arrow.uturn.backward",
      // Back already leads there when the bot was opened from its chat.
      overflowOnly: android,
      onPress: () => navigation.dispatch(StackActions.push("Thread", { ...pai })),
    });
  }
  if (
    android &&
    eu !== null &&
    shell !== null &&
    podeOperar &&
    eu.canArchive &&
    eu.state !== "working" &&
    eu.state !== "waiting"
  ) {
    actions.push({
      accessibilityLabel: gt`Archive`,
      icon: "archivebox",
      overflowOnly: true,
      onPress: () => void archiveThread(shell),
    });
  }
  const esperam = lista.bots.filter((bot) => bot.state === "waiting").length;
  if (rotulo !== null) {
    actions.push({
      accessibilityLabel: gt`Bots of this chat: ${{ summary: rotulo }}`,
      icon: android ? "robot" : "person.2",
      pinned: true,
      dot: esperam > 0,
      onPress: () => (android ? setAberta(true) : navigation.navigate("ThreadAgents", { ...ref })),
    });
  }

  const doChat =
    rotulo !== null && esperam > 0 && android
      ? // With one waiting, the label says only that; the total goes after it.
        `${rotulo} · ${rotuloDosBots(
          { ...lista, bots: lista.bots.map((bot) => ({ ...bot, state: "done" as const })) },
          messages,
        )}`
      : rotulo;
  const soTexto = android && eBot && shell !== null;
  let texto: string | null;
  if (soTexto) {
    const state = eu?.state ?? estadoDoBot(shell.source);
    texto = [
      rotuloDoEstado(eu ?? { state, held: null, leftRunning: false }, messages),
      tempo(state, shell),
      doChat,
    ]
      .filter(Boolean)
      .join(" · ");
  } else {
    const partes = [
      eBot ? (nomeDoPai === "" ? gt`Bot` : gt`Bot of ${{ title: nomeDoPai }}`) : null,
      doChat,
    ].filter((parte) => parte !== null);
    texto = partes.length === 0 ? null : partes.join(" · ");
  }

  const folha =
    aberta && focused ? (
      <FolhaDosBots
        chat={ref}
        lista={lista}
        onFechar={() => setAberta(false)}
        onOpen={(alvo, ordem) => {
          guardarOrdem(ref, ordem);
          navigation.dispatch(StackActions.push("Thread", { ...alvo }));
        }}
      />
    ) : null;
  return { texto, soTexto, actions, folha };
}
