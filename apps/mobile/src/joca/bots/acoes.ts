// Joca Studio — what the phone does to one bot, and what it says about it.
import type { BotDoChat } from "@t3tools/client-runtime/state/joca-bots";
import { desdeDoBot } from "@t3tools/client-runtime/state/joca-bots-linha";
import {
  formatCompactRelativeTime,
  formatRelativeTimeLabel,
} from "@t3tools/client-runtime/relative-time";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { useNowMinuteMs } from "../../lib/clock";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

/** Asks first, then stops the bot and those under it. */
export function useParagemDoBot() {
  const gt = useGT();
  const interromper = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const [aParar, setAParar] = useState(false);
  const parar = async (bot: BotDoChat) => {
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
  const pedirParagem = (bot: BotDoChat) => {
    const label = bot.title === "" ? gt`Bot` : bot.title;
    Dialog.confirm({
      title: gt`Stop agent?`,
      message:
        bot.stops.length > 1
          ? gt`Stop ${{ label }} and the bots under it?`
          : gt`Stop ${{ label }}?`,
      confirmText: gt`Stop`,
      destructive: true,
      onConfirm: () => void parar(bot),
    });
  };
  return { pedirParagem, aParar };
}

/** How long it has been at work, or how long ago it got to where it is; "" when not started. */
export function useTempoDoBot() {
  const messages = useMessages();
  const now = useNowMinuteMs();
  return (estado: BotDoChat["state"], shell: EnvironmentThreadShell | null) => {
    const desde = shell === null ? null : desdeDoBot(estado, shell);
    if (desde === null) return "";
    return estado === "working"
      ? formatCompactRelativeTime(desde, messages, now)
      : formatRelativeTimeLabel(desde, messages, now);
  };
}
