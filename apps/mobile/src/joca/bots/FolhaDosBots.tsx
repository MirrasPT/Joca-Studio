// Joca Studio — the bots of a chat, in the groups that say what each one needs.
import {
  agruparBots,
  type BotDoChat,
  type BotsDoChat,
  rotuloDoEstado,
} from "@t3tools/client-runtime/state/joca-bots";
import { fazDoBot, ordemDoPainel } from "@t3tools/client-runtime/state/joca-bots-linha";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { IconButton } from "../../components/ui/IconButton";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { cn } from "../../lib/cn";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import { jocaDaApp } from "../i18n/daApp";
import { useParagemDoBot, useTempoDoBot } from "./acoes";
import { useMaquinaLigada } from "./estado";

export const PONTO_DO_BOT = {
  new: "bg-foreground-muted",
  working: "bg-foreground-muted",
  waiting: "bg-adaptive-sky-600-400",
  done: "bg-adaptive-emerald-600-400",
  failed: "bg-adaptive-rose-600-400",
  stopped: "bg-foreground-muted opacity-50",
} as const satisfies Record<BotDoChat["state"], string>;

export const TINTA_DO_BOT = {
  new: "text-foreground-muted",
  working: "text-foreground-muted",
  waiting: "font-t3-medium text-adaptive-sky-600-400",
  done: "text-foreground-muted",
  failed: "text-adaptive-rose-600-400",
  stopped: "text-foreground-muted",
} as const satisfies Record<BotDoChat["state"], string>;

export function FolhaDosBots(props: {
  readonly chat: ScopedThreadRef;
  readonly lista: BotsDoChat;
  /** `ordem` is the order to keep while going from bot to bot. */
  readonly onOpen: (ref: ScopedThreadRef, ordem: ReadonlyArray<string>) => void;
  readonly onFechar: () => void;
}) {
  const gt = useGT();
  const { precisamDeTi, aTrabalhar, terminados } = agruparBots(props.lista.bots);
  const grupos = [
    { titulo: gt`Need you`, bots: precisamDeTi },
    { titulo: gt`At work`, bots: aTrabalhar },
    { titulo: gt`Finished`, bots: terminados },
  ].filter((grupo) => grupo.bots.length > 0);
  const abrir = (ref: ScopedThreadRef) => props.onOpen(ref, ordemDoPainel(props.lista.bots));

  return (
    <Sheet title={gt`Bots of this chat`} onClose={props.onFechar} fullHeight>
      <SheetScrollView contentContainerClassName="grow gap-5 p-4">
        {grupos.map((grupo) => (
          <ListSection key={grupo.titulo} title={`${grupo.titulo} ${grupo.bots.length}`} separated>
            {grupo.bots.map((bot) => (
              <Linha key={bot.key} bot={bot} chat={props.chat} onOpen={abrir} />
            ))}
          </ListSection>
        ))}
        {props.lista.promoted.length > 0 ? (
          <ListSection title={gt`Now chats`} separated>
            {props.lista.promoted.map(({ ref, title }) => (
              <Pressable
                key={`${ref.environmentId}:${ref.threadId}`}
                accessibilityRole="button"
                onPress={() => props.onOpen(ref, [])}
                className="min-h-12 justify-center px-4 py-3 active:opacity-70"
              >
                <Text textRole="footnote" numberOfLines={1} className="text-foreground">
                  {title}
                </Text>
              </Pressable>
            ))}
          </ListSection>
        ) : null}
        {grupos.length === 0 && props.lista.promoted.length === 0 ? (
          <View className="flex-1 items-center justify-center gap-2 p-6">
            <SymbolView name="robot" size={28} tintColorClassName="accent-icon-muted" />
            <Text textRole="body" className="text-center font-t3-bold text-foreground">
              {gt`This chat has no bots yet`}
            </Text>
            <Text textRole="footnote" className="text-center text-foreground-muted">
              {gt`When the work is split, each bot shows up here.`}
            </Text>
          </View>
        ) : null}
      </SheetScrollView>
    </Sheet>
  );
}

function Linha(props: {
  readonly bot: BotDoChat;
  readonly chat: ScopedThreadRef;
  readonly onOpen: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { bot } = props;
  const shell = useQuietThreadShell(bot.ref);
  const tempo = useTempoDoBot();
  const ligada = useMaquinaLigada(bot.environmentId);
  const { presentation } = useEnvironmentPresentation(bot.environmentId);
  const podeOperar =
    useEnvironmentScope(bot.environmentId, AuthOrchestrationOperateScope) && ligada;
  const { pedirParagem, aParar } = useParagemDoBot();
  const maquina =
    bot.environmentId === props.chat.environmentId
      ? null
      : (presentation?.entry.target.label ?? bot.machineLabel);
  const estado = rotuloDoEstado(bot, messages);
  const quando = tempo(bot.state, shell);
  const linha = shell === null ? "" : fazDoBot(bot.state, shell);
  // Only the computer's own error is translated, never what the bot wrote.
  const faz = bot.state === "failed" && shell?.source.lastError ? jocaDaApp(linha) : linha;
  const title = bot.title === "" ? gt`Bot` : bot.title;

  const texto = (
    <View
      className="flex-row items-start gap-2 px-4 py-3"
      style={{ paddingLeft: 16 + bot.depth * 20 }}
    >
      <View className="h-5 w-4 items-center justify-center">
        <View className={cn("size-2 rounded-full", PONTO_DO_BOT[bot.state])} />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="footnote" numberOfLines={1} className="font-t3-medium text-foreground">
          {title}
        </Text>
        <Text textRole="label" numberOfLines={2} className="text-foreground-muted">
          <Text textRole="label" className={ligada ? TINTA_DO_BOT[bot.state] : undefined}>
            {ligada ? estado : `${gt`Machine off, last seen:`} ${estado}`}
          </Text>
          {[quando, maquina]
            .filter(Boolean)
            .map((parte) => ` · ${parte}`)
            .join("")}
        </Text>
        {faz === "" ? null : (
          <Text
            textRole="label"
            numberOfLines={2}
            className={bot.state === "waiting" ? "text-foreground" : "text-foreground-muted"}
          >
            {faz}
          </Text>
        )}
      </View>
      {bot.ref === null ? null : (
        <View className="self-center">
          <SymbolView name="chevron.right" size={14} tintColorClassName="accent-icon-muted" />
        </View>
      )}
    </View>
  );
  if (bot.ref !== null) {
    const { ref } = bot;
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => props.onOpen(ref)}
        className="active:opacity-70"
      >
        {texto}
      </Pressable>
    );
  }
  // An agent with no chat of its own can only be stopped from here.
  return (
    <View className="flex-row items-center">
      <View className="min-w-0 flex-1">{texto}</View>
      {bot.stops.length === 0 || !podeOperar ? null : (
        <IconButton
          accessibilityLabel={gt`Stop agent ${{ label: title }}`}
          icon="stop.fill"
          disabled={aParar}
          onPress={() => pedirParagem(bot)}
        />
      )}
    </View>
  );
}
