// Joca Studio — what the Bots tab shows and does about one bot, on its row and above its chat.
import {
  formatCompactRelativeTime,
  formatRelativeTimeLabel,
} from "@t3tools/client-runtime/relative-time";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { type BotDoChat, rotuloDoEstado } from "@t3tools/client-runtime/state/joca-bots";
import { desdeDoBot, fazDoBot } from "@t3tools/client-runtime/state/joca-bots-linha";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { BotIcon, EllipsisIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { toastManager } from "../../components/ui/toast";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useThreadActions } from "../../hooks/useThreadActions";
import { cn } from "../../lib/utils";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentConnected, useEnvironmentLabel } from "../../state/environments";
import { useLinkedThreadOpener } from "../../state/linkedThreadView";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { usePodePromover, usePromoverBot } from "./estado";

export const PONTO_DO_BOT = {
  new: "bg-muted-foreground",
  working: "bg-muted-foreground",
  waiting: "bg-info",
  done: "bg-success",
  failed: "bg-destructive",
  stopped: "bg-muted-foreground/45",
} as const satisfies Record<BotDoChat["state"], string>;

export function IconeDoBot({ state }: { readonly state: BotDoChat["state"] }) {
  return (
    <span aria-hidden className="relative inline-flex shrink-0 text-muted-foreground">
      <BotIcon className="size-4" />
      <span
        className={cn("absolute -top-0.5 -right-0.5 size-1.5 rounded-full", PONTO_DO_BOT[state])}
      />
    </span>
  );
}

export function useBot(bot: BotDoChat, chat: ScopedThreadRef) {
  const gt = useGT();
  const messages = useMessages();
  useNowMinute();
  const noutra = bot.environmentId !== chat.environmentId;
  const nomeDaMaquina = useEnvironmentLabel(noutra ? bot.environmentId : null);
  const maquina = noutra ? (nomeDaMaquina ?? bot.machineLabel) : null;
  const ligada = useEnvironmentConnected(bot.environmentId);
  const shell = useQuietThreadShell(bot.ref);
  const title = bot.title === "" ? gt`Bot` : bot.title;
  const opener = useLinkedThreadOpener(
    chat,
    bot.ref === null ? undefined : { ...bot.ref, label: maquina ?? "" },
    title,
  );
  const desde = shell === null ? null : desdeDoBot(bot.state, shell);
  return {
    title,
    maquina,
    ligada,
    /** A task handed over a machine link is followed there, even without a connection of this app's. */
    aoVivo: ligada || (noutra && bot.copies),
    shell,
    estado: rotuloDoEstado(bot, messages),
    /** How long it has been at work, or how long ago it got to where it is; "" when unknown. */
    tempo:
      desde === null
        ? ""
        : bot.state === "working"
          ? formatCompactRelativeTime(desde, messages)
          : formatRelativeTimeLabel(desde, messages),
    faz: shell === null ? "" : fazDoBot(bot.state, shell),
    /** Read through the chat's own machine, when this app has no connection to the bot's. */
    soLeitura: opener?.mode === "linked",
    abrirNaVistaPrincipal: opener === null ? null : () => opener.open("main"),
  };
}

type Lido = ReturnType<typeof useBot>;

export function EstadoDaLinha(props: { readonly bot: BotDoChat; readonly lido: Lido }) {
  const gt = useGT();
  const { bot, lido } = props;
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1 text-2xs text-muted-foreground tabular-nums">
      {lido.aoVivo ? null : <span>{gt`Machine off, last seen:`}</span>}
      <span
        className={cn(
          lido.aoVivo && bot.state === "waiting" && "font-medium text-info-foreground",
          lido.aoVivo && bot.state === "failed" && "text-destructive-foreground",
        )}
      >
        {lido.estado}
      </span>
      {lido.tempo === "" ? null : <span>{`· ${lido.tempo}`}</span>}
    </span>
  );
}

export function usePararBot(bot: BotDoChat, chat: ScopedThreadRef) {
  const gt = useGT();
  const [aParar, setAParar] = useState(false);
  const pode = useEnvironmentScope(
    bot.stops[0]?.environmentId ?? chat.environmentId,
    AuthOrchestrationOperateScope,
  );
  const interromper = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const pararWorkflow = useAtomCommand(orchestrationEnvironment.stopWorkflow, {
    reportFailure: false,
  });
  const parar = async () => {
    setAParar(true);
    let falhou = false;
    for (const { environmentId, target } of bot.stops) {
      const resultado =
        target.kind === "workflow"
          ? await pararWorkflow({ environmentId, input: target.input })
          : await interromper({ environmentId, input: target.input });
      if (resultado._tag === "Failure") falhou = true;
    }
    setAParar(false);
    if (falhou) toastManager.add({ type: "error", title: gt`Could not stop the bot` });
  };
  return { podeParar: pode && bot.stops.length > 0, parar, aParar };
}

export function OpcoesDoBot(props: {
  readonly bot: BotDoChat;
  readonly chat: ScopedThreadRef;
  readonly lido: Lido;
}) {
  const { bot, chat, lido } = props;
  const gt = useGT();
  const messages = useMessages();
  const podePromover = usePodePromover(bot.ref ?? chat) && bot.canPromote && bot.ref !== null;
  const podeArquivar =
    useEnvironmentScope(bot.environmentId, AuthOrchestrationOperateScope) && bot.canArchive;
  const { promover, aPromover } = usePromoverBot();
  const { podeParar, parar, aParar } = usePararBot(bot, chat);
  const { archiveThread } = useThreadActions();

  const arquivar = async () => {
    if (bot.ref === null) return;
    const resultado = await archiveThread(bot.ref);
    if (resultado._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not archive the bot`,
        description: thrownErrorMessage(squashAtomCommandFailure(resultado), messages) ?? undefined,
      });
    }
  };

  if (!podePromover && !podeParar && !podeArquivar && lido.abrirNaVistaPrincipal === null) {
    return null;
  }
  return (
    <Menu>
      <MenuTrigger
        render={<Button type="button" variant="ghost-muted" size="icon-xs" />}
        aria-label={gt`Bot options: ${{ title: lido.title }}`}
      >
        <EllipsisIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end">
        {lido.abrirNaVistaPrincipal === null ? null : (
          <MenuItem onClick={lido.abrirNaVistaPrincipal}>{gt`Open in main view`}</MenuItem>
        )}
        {podePromover ? (
          <MenuItem
            disabled={aPromover || !lido.ligada}
            onClick={() => bot.ref !== null && void promover(bot.ref)}
          >
            {gt`Make it a chat`}
          </MenuItem>
        ) : null}
        {podeParar ? (
          <MenuItem disabled={!lido.ligada || aParar} onClick={() => void parar()}>
            {bot.stops.length > 1 ? gt`Stop it and its bots` : gt`Stop`}
          </MenuItem>
        ) : null}
        {podeArquivar ? (
          <MenuItem
            disabled={!lido.ligada || bot.state === "working" || bot.state === "waiting"}
            onClick={() => void arquivar()}
          >
            {gt`Archive`}
          </MenuItem>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}
