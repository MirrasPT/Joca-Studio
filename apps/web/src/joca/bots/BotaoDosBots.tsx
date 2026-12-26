import {
  type BotDoChat,
  rotuloDoEstado,
  rotuloDosBots,
} from "@t3tools/client-runtime/state/joca-bots";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { EllipsisIcon } from "lucide-react";
import { useState } from "react";

import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../components/ui/popover";
import { ScrollArea } from "../../components/ui/scroll-area";
import { toastManager } from "../../components/ui/toast";
import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { useThreadActions } from "../../hooks/useThreadActions";
import { cn } from "../../lib/utils";
import { useEnvironmentConnected, useEnvironmentLabel } from "../../state/environments";
import { useLinkedThreadOpener } from "../../state/linkedThreadView";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { textDirection } from "../../textDirection";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useBotsDoChat, usePodePromover, usePromoverBot } from "./estado";

const LINHA_CLASS =
  "flex min-w-0 flex-1 cursor-pointer flex-col rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** The bots of this chat, at the top of it. Not there while it has none. */
export function BotaoDosBots({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const lista = useBotsDoChat(threadRef);
  const [aberto, setAberto] = useState(false);
  const rotulo = rotuloDosBots(lista, messages);
  if (rotulo === null) return null;
  return (
    <Popover open={aberto} onOpenChange={setAberto}>
      <PopoverTrigger
        render={<Button type="button" variant="outline" size="compact" className="shrink-0" />}
        aria-label={gt`Bots of this chat: ${{ summary: rotulo }}`}
      >
        {rotulo}
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="end" width="sm">
        <div className="flex flex-col gap-2">
          <PopoverTitle>{gt`Bots of this chat`}</PopoverTitle>
          <ScrollArea className="max-h-96">
            <ul className="flex flex-col gap-1">
              {lista.bots.map((bot) => (
                <LinhaDoBot
                  key={bot.key}
                  bot={bot}
                  chat={threadRef}
                  aoAbrir={() => setAberto(false)}
                />
              ))}
              {lista.promoted.map(({ ref, title }) => (
                <li key={`${ref.environmentId}:${ref.threadId}`} className="flex">
                  <button
                    type="button"
                    className={LINHA_CLASS}
                    onClick={() => {
                      setAberto(false);
                      void navigate({
                        to: "/$environmentId/$threadId",
                        params: buildThreadRouteParams(ref),
                      });
                    }}
                  >
                    <span className="truncate text-sm font-medium" dir={textDirection(title)}>
                      {title}
                    </span>
                    <span className="truncate text-muted-foreground text-xs">
                      {gt`Left: it is now a chat`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </ScrollArea>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function LinhaDoBot(props: {
  readonly bot: BotDoChat;
  readonly chat: ScopedThreadRef;
  readonly aoAbrir: () => void;
}) {
  const { bot, chat } = props;
  const gt = useGT();
  const messages = useMessages();
  const trigger = useSideThreadTrigger();
  const noutra = bot.environmentId !== chat.environmentId;
  const nomeDaMaquina = useEnvironmentLabel(noutra ? bot.environmentId : null);
  const maquina = noutra ? (nomeDaMaquina ?? bot.machineLabel) : null;
  const ligada = useEnvironmentConnected(bot.environmentId);
  // A task handed over a machine link is followed there, even without a connection of this app's.
  const aoVivo = ligada || (noutra && bot.copies);
  const title = bot.title === "" ? gt`Bot` : bot.title;
  const opener = useLinkedThreadOpener(
    chat,
    bot.ref === null ? undefined : { ...bot.ref, label: maquina ?? "" },
    title,
  );
  const estado = rotuloDoEstado(bot, messages);
  const podePromover = usePodePromover(bot.ref ?? chat) && bot.canPromote && bot.ref !== null;
  const podeParar = useEnvironmentScope(
    bot.stops[0]?.environmentId ?? chat.environmentId,
    AuthOrchestrationOperateScope,
  );
  const podeArquivar = useEnvironmentScope(bot.environmentId, AuthOrchestrationOperateScope);
  const { promover, aPromover } = usePromoverBot();
  const interromper = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const { archiveThread } = useThreadActions();
  const pararWorkflow = useAtomCommand(orchestrationEnvironment.stopWorkflow, {
    reportFailure: false,
  });

  const parar = async () => {
    let falhou = false;
    for (const { environmentId, target } of bot.stops) {
      const resultado =
        target.kind === "workflow"
          ? await pararWorkflow({ environmentId, input: target.input })
          : await interromper({ environmentId, input: target.input });
      if (resultado._tag === "Failure") falhou = true;
    }
    if (falhou) toastManager.add({ type: "error", title: gt`Could not stop the bot` });
  };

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

  const texto = (
    <>
      <span className="truncate text-sm font-medium" dir={textDirection(title)}>
        {title}
      </span>
      <span className="flex min-w-0 gap-1 text-muted-foreground text-xs">
        <span
          className={cn(
            "shrink-0",
            aoVivo && bot.state === "waiting" && "text-info",
            aoVivo && bot.state === "failed" && "text-destructive",
          )}
        >
          {aoVivo ? estado : gt`Machine off, last seen:`}
        </span>
        {aoVivo ? null : <span className="shrink-0">{estado}</span>}
        {maquina === null ? null : (
          <>
            <span aria-hidden>·</span>
            <span className="min-w-0 truncate" dir="auto">
              {maquina}
            </span>
          </>
        )}
      </span>
    </>
  );
  return (
    <li
      className="flex items-center gap-1"
      style={bot.depth === 0 ? undefined : { paddingInlineStart: `${bot.depth}rem` }}
    >
      {opener === null ? (
        <div className="flex min-w-0 flex-1 flex-col px-2 py-1.5">{texto}</div>
      ) : (
        <button
          type="button"
          className={LINHA_CLASS}
          {...trigger(
            (intent) => {
              props.aoAbrir();
              opener.open(intent);
            },
            { panel: opener.mode === "linked" },
          )}
        >
          {texto}
        </button>
      )}
      {podePromover || (podeParar && bot.stops.length > 0) || (podeArquivar && bot.canArchive) ? (
        <Menu>
          <MenuTrigger
            render={<Button type="button" variant="ghost" size="icon-xs" />}
            aria-label={gt`Bot options: ${{ title }}`}
          >
            <EllipsisIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            {podePromover && bot.ref !== null ? (
              <MenuItem
                disabled={aPromover || !ligada}
                onClick={() => bot.ref !== null && void promover(bot.ref)}
              >
                {gt`Make it a chat`}
              </MenuItem>
            ) : null}
            {podeParar && bot.stops.length > 0 ? (
              <MenuItem disabled={!ligada} onClick={() => void parar()}>
                {bot.stops.length > 1 ? gt`Stop it and its bots` : gt`Stop`}
              </MenuItem>
            ) : null}
            {podeArquivar && bot.canArchive ? (
              <MenuItem
                disabled={!ligada || bot.state === "working" || bot.state === "waiting"}
                onClick={() => void arquivar()}
              >
                {gt`Archive`}
              </MenuItem>
            ) : null}
          </MenuPopup>
        </Menu>
      ) : null}
    </li>
  );
}
