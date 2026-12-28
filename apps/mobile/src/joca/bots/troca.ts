// Joca Studio — on a bot's chat: which chat launched it, and going from it to the others.
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { type BotDoChat, vizinhosDoBot } from "@t3tools/client-runtime/state/joca-bots";
import {
  chatDoBot,
  ordemDoPainel,
  ordemGuardada,
} from "@t3tools/client-runtime/state/joca-bots-linha";
import { resolveThreadOrigin } from "@t3tools/client-runtime/thread-origin";
import { eChatDoBot, type ScopedThreadRef } from "@t3tools/contracts";
import { idDaCopiaDoBot } from "@t3tools/shared/jocaBots";
import { Atom } from "effect/reactivity";
import { Platform } from "react-native";

import { appAtomRegistry } from "../../state/atom-registry";
import { useQuietThreadShell, useQuietThreadShellSelector } from "../../state/entities";
import { useBotsDoChat } from "./estado";

/** Whether this chat is a bot's, and of which chat. */
export function useOrigemDoBot(ref: ScopedThreadRef | null) {
  const shell = useQuietThreadShell(ref);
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
  const pai = shell === null || !eBot ? null : chatDoBot(shell);
  return { shell, eBot, origem, pai };
}

interface Volta {
  /** The chat whose panel the first bot was opened from. */
  readonly chat: ScopedThreadRef;
  readonly ordem: ReadonlyArray<string>;
}

const voltaAtom = Atom.make<Volta | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-joca-bots:order"),
);

export const guardarOrdem = (chat: ScopedThreadRef, ordem: ReadonlyArray<string>) =>
  appAtomRegistry.set(voltaAtom, { chat, ordem });

export interface TrocaDeBots {
  /** In the order to show them. */
  readonly bots: ReadonlyArray<BotDoChat & { readonly ref: ScopedThreadRef }>;
  readonly atual: BotDoChat | null;
  readonly anterior: ScopedThreadRef | null;
  readonly seguinte: ScopedThreadRef | null;
  readonly ir: (ref: ScopedThreadRef) => void;
}

/** Null outside a bot's chat, and outside Android. */
export function useTrocaDeBots(ref: ScopedThreadRef | null): TrocaDeBots | null {
  const navigation = useNavigation();
  const { pai } = useOrigemDoBot(ref);
  const volta = useAtomValue(voltaAtom);
  const chave = ref === null ? "" : threadKey(ref);
  const guardada = volta !== null && volta.ordem.includes(chave) ? volta : null;
  const chat = Platform.OS !== "android" || pai === null ? null : (guardada?.chat ?? pai);
  const lista = useBotsDoChat(chat);
  if (chat === null) return null;
  const porChave = new Map(
    lista.bots.flatMap((bot) =>
      bot.ref === null ? [] : [[threadKey(bot.ref), { ...bot, ref: bot.ref }] as const],
    ),
  );
  const ordem = ordemGuardada(guardada?.ordem ?? [], ordemDoPainel(lista.bots));
  const { anterior, seguinte } = vizinhosDoBot(ordem, chave);
  const refDe = (key: string | null) => (key === null ? null : (porChave.get(key)?.ref ?? null));
  return {
    bots: ordem.flatMap((key) => porChave.get(key) ?? []),
    atual: porChave.get(chave) ?? null,
    anterior: refDe(anterior),
    seguinte: refDe(seguinte),
    ir: (alvo) => {
      if (threadKey(alvo) === chave) return;
      guardarOrdem(chat, ordem);
      navigation.dispatch(StackActions.replace("Thread", { ...alvo }));
    },
  };
}
