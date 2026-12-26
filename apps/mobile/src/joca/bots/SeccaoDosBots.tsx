import {
  type BotDoChat,
  type BotsDoChat,
  rotuloDoEstado,
} from "@t3tools/client-runtime/state/joca-bots";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { IconButton } from "../../components/ui/IconButton";
import { ListSection } from "../../components/ui/ListSection";
import { TreeRow } from "../../components/ui/TreeRow";
import { cn } from "../../lib/cn";
import {
  SUBAGENT_TONE_TEXT_CLASS,
  SubagentStatusDot,
} from "../../features/threads/SubagentStatusDot";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import { useThreadListActions } from "../../features/home/useThreadListActions";
import { useQuietThreadShell } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMaquinaLigada, usePodePromover, usePromoverBot } from "./estado";

const TOM = {
  working: "working",
  waiting: "working",
  new: "working",
  done: "completed",
  failed: "failed",
  stopped: "stopped",
} as const;

/** The chats this one launched, above its subagents, and those that left to be chats. */
export function SeccaoDosBots(props: {
  readonly chat: ScopedThreadRef;
  readonly lista: BotsDoChat;
  readonly onOpen: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const lancados = props.lista.bots.filter((bot) => !bot.copies);
  if (lancados.length === 0 && props.lista.promoted.length === 0) return null;
  return (
    <View className="pb-4">
      <ListSection separated>
        {lancados.map((bot) => (
          <LinhaDoBot key={bot.key} bot={bot} chat={props.chat} onOpen={props.onOpen} />
        ))}
        {props.lista.promoted.map(({ ref, title }) => (
          <TreeRow
            key={`${ref.environmentId}:${ref.threadId}`}
            level={0}
            leading={<SubagentStatusDot tone="completed" placement="sheet" halo />}
            title={title}
            meta={
              <Text textRole="label" className="text-foreground-muted">
                {gt`Left: it is now a chat`}
              </Text>
            }
            onPress={() => props.onOpen(ref)}
          />
        ))}
      </ListSection>
    </View>
  );
}

function LinhaDoBot(props: {
  readonly bot: BotDoChat;
  readonly chat: ScopedThreadRef;
  readonly onOpen: (ref: ScopedThreadRef) => void;
}) {
  const { bot } = props;
  const gt = useGT();
  const messages = useMessages();
  const { presentation } = useEnvironmentPresentation(bot.environmentId);
  const maquina =
    bot.environmentId === props.chat.environmentId
      ? null
      : (presentation?.entry.target.label ?? null);
  const ligada = useMaquinaLigada(bot.environmentId);
  const podePromover = usePodePromover(bot.environmentId) && ligada && bot.ref !== null;
  const podeOperar =
    useEnvironmentScope(bot.environmentId, AuthOrchestrationOperateScope) && ligada;
  const { promover, aPromover } = usePromoverBot();
  const interromper = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const [aParar, setAParar] = useState(false);
  const shell = useQuietThreadShell(bot.ref);
  const { archiveThread } = useThreadListActions();
  const podeArquivar =
    podeOperar &&
    shell !== null &&
    bot.canArchive &&
    bot.state !== "working" &&
    bot.state !== "waiting";
  const title = bot.title === "" ? gt`Bot` : bot.title;
  const estado = rotuloDoEstado(bot, messages);
  const parar = async () => {
    setAParar(true);
    let falhou = false;
    for (const { environmentId, target } of bot.stops) {
      if (target.kind === "workflow") continue;
      const resultado = await interromper({ environmentId, input: target.input });
      if (resultado._tag === "Failure") falhou = true;
    }
    setAParar(false);
    if (falhou) Dialog.alert(gt`Could not stop the bot`);
  };
  return (
    <View className="flex-row items-center">
      <View className="min-w-0 flex-1">
        <TreeRow
          level={bot.depth}
          leading={<SubagentStatusDot tone={TOM[bot.state]} placement="sheet" halo />}
          title={title}
          meta={
            <>
              <Text
                textRole="label"
                className={cn(
                  "shrink-0 font-t3-medium",
                  ligada ? SUBAGENT_TONE_TEXT_CLASS[TOM[bot.state]] : "text-foreground-muted",
                )}
              >
                {ligada ? estado : `${gt`Machine off, last seen:`} ${estado}`}
              </Text>
              {maquina === null ? null : (
                <Text textRole="label" numberOfLines={1} className="shrink text-foreground-muted">
                  {`· ${maquina}`}
                </Text>
              )}
            </>
          }
          onPress={bot.ref === null ? undefined : () => props.onOpen(bot.ref!)}
          stop={
            bot.stops.length === 0 || !podeOperar
              ? null
              : {
                  accessibilityLabel: gt`Stop agent ${{ label: title }}`,
                  disabled: aParar,
                  onPress: () =>
                    Dialog.confirm({
                      title: gt`Stop agent?`,
                      message:
                        bot.stops.length > 1
                          ? gt`Stop ${{ label: title }} and the bots under it?`
                          : gt`Stop ${{ label: title }}?`,
                      confirmText: gt`Stop`,
                      destructive: true,
                      onConfirm: () => void parar(),
                    }),
                }
          }
        />
      </View>
      {podePromover || podeArquivar ? (
        <IconButton
          accessibilityLabel={gt`Bot options: ${{ title }}`}
          icon="ellipsis"
          disabled={aPromover}
          onPress={() =>
            void Dialog.choose(title, [
              ...(podePromover
                ? [
                    {
                      text: gt`Make it a chat`,
                      onPress: () => bot.ref !== null && void promover(bot.ref),
                    },
                  ]
                : []),
              ...(podeArquivar
                ? [{ text: gt`Archive`, onPress: () => void archiveThread(shell) }]
                : []),
            ])
          }
        />
      ) : null}
    </View>
  );
}
