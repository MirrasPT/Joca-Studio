// Joca Studio — one bot's chat in the Bots tab, with the other bots always in sight above it.
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  type BotDoChat,
  rotuloDoEstado,
  vizinhosDoBot,
} from "@t3tools/client-runtime/state/joca-bots";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ArrowLeftIcon, ChevronLeftIcon, ChevronRightIcon, SquareIcon } from "lucide-react";
import { useEffect, useEffectEvent } from "react";

import { LinkedThread } from "../../components/chat/LinkedThreadPane";
import SideThreadPane from "../../components/chat/SideThreadPane";
import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { useDiffPanelStore } from "../../diffPanelStore";
import { useOwnerWindow } from "../../lib/ownerWindow";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { cn } from "../../lib/utils";
import { linkedThreadSurface } from "../../linkedThreadSurface";
import { useRightPanelStore } from "../../rightPanelStore";
import { textDirection } from "../../textDirection";
import { EstadoDaLinha, IconeDoBot, OpcoesDoBot, PONTO_DO_BOT, useBot, usePararBot } from "./bot";
import { abrirBot, marcaDoBot, verTodosOsBots } from "./painel";

type BotComChat = BotDoChat & { readonly ref: ScopedThreadRef };

interface Props {
  readonly bot: BotComChat;
  /** Every bot with a chat, in the order kept while going through them. */
  readonly bots: ReadonlyArray<BotComChat>;
  readonly chat: ScopedThreadRef;
  readonly visible: boolean;
  readonly parentPanel: SideChatParentPanel;
}

export function ChatDoBot(props: Props) {
  const { bot, chat } = props;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Troca {...props} />
      <CabecalhoDoChat key={`cabecalho:${bot.key}`} bot={bot} chat={chat} />
      <div className="min-h-0 flex-1">
        <Corpo key={bot.key} {...props} />
      </div>
    </div>
  );
}

const aVista = (node: HTMLElement | null) => {
  node?.scrollIntoView({ block: "nearest", inline: "nearest" });
};

function Troca({ bot, bots, chat, visible }: Props) {
  const gt = useGT();
  const messages = useMessages();
  const view = useOwnerWindow();
  const { anterior, seguinte, posicao, total } = vizinhosDoBot(
    bots.map(({ ref }) => threadKey(ref)),
    threadKey(bot.ref),
  );
  const ir = (key: string | null, focar?: boolean) => {
    if (key !== null) abrirBot(chat, key, bots, focar);
  };
  const tecla = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    if (!event.ctrlKey || !event.altKey || event.shiftKey || event.metaKey) return;
    if (event.defaultPrevented) return;
    event.preventDefault();
    ir(event.key === "ArrowUp" ? anterior : seguinte);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the window's keys, so the shortcut works from anywhere in the chat
  useEffect(() => {
    if (!visible) return;
    view.addEventListener("keydown", tecla);
    return () => view.removeEventListener("keydown", tecla);
  }, [view, visible]);
  return (
    <div className="flex h-10 shrink-0 items-center gap-1.5 border-border border-b px-2">
      <Button
        size="xs"
        variant="ghost"
        aria-label={gt`All bots`}
        onClick={() => verTodosOsBots(chat)}
      >
        <ArrowLeftIcon aria-hidden />
        {gt({ context: "all the bots" })`All`}
      </Button>
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
        {bots.map((outro) => {
          const key = threadKey(outro.ref);
          const atual = outro.key === bot.key;
          const title = outro.title === "" ? gt`Bot` : outro.title;
          return (
            <Tooltip key={key}>
              <TooltipTrigger
                render={
                  <button
                    ref={atual ? aVista : undefined}
                    type="button"
                    data-joca-sem-traducao="atributos"
                    data-ficha-do-bot={marcaDoBot(key)}
                    aria-pressed={atual}
                    aria-label={`${title}, ${rotuloDoEstado(outro, messages)}`}
                    onClick={() => ir(key, false)}
                    className={cn(
                      "flex h-6 max-w-36 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      atual
                        ? "bg-accent text-foreground"
                        : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                    )}
                  />
                }
              >
                <span
                  aria-hidden
                  className={cn("size-1.5 shrink-0 rounded-full", PONTO_DO_BOT[outro.state])}
                />
                <span className="truncate" dir={textDirection(title)} data-joca-sem-traducao>
                  {title}
                </span>
              </TooltipTrigger>
              <TooltipPopup side="bottom" data-joca-sem-traducao>
                {title}
              </TooltipPopup>
            </Tooltip>
          );
        })}
      </div>
      <span className="flex shrink-0 items-center">
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`Previous bot`}
          title={gt`Previous bot (${{ shortcut: "Ctrl+Alt+↑" }})`}
          disabled={anterior === null}
          onClick={() => ir(anterior, false)}
        >
          <ChevronLeftIcon className="rtl:-scale-x-100" />
        </Button>
        <span className="px-0.5 text-2xs text-muted-foreground tabular-nums">
          {gt`${{ position: posicao }} of ${{ total }}`}
        </span>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`Next bot`}
          title={gt`Next bot (${{ shortcut: "Ctrl+Alt+↓" }})`}
          disabled={seguinte === null}
          onClick={() => ir(seguinte, false)}
        >
          <ChevronRightIcon className="rtl:-scale-x-100" />
        </Button>
      </span>
    </div>
  );
}

function CabecalhoDoChat({ bot, chat }: Pick<Props, "bot" | "chat">) {
  const gt = useGT();
  const lido = useBot(bot, chat);
  const { podeParar, parar, aParar } = usePararBot(bot, chat);
  return (
    <div className="flex h-9 shrink-0 items-center gap-1.5 pr-1.5 pl-3">
      <IconeDoBot state={bot.state} />
      <h2 className="min-w-0 truncate font-medium text-xs" dir={textDirection(lido.title)}>
        {lido.title}
      </h2>
      {lido.maquina === null ? null : (
        <span className="min-w-0 shrink-[2] truncate text-2xs text-muted-foreground" dir="auto">
          {gt`on ${{ machine: lido.maquina }}`}
        </span>
      )}
      <EstadoDaLinha bot={bot} lido={lido} />
      {podeParar ? (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`Stop the bot`}
          title={gt`Stop the bot`}
          disabled={aParar || !lido.ligada}
          onClick={() => void parar()}
        >
          {aParar ? (
            <Spinner size="xs" />
          ) : (
            <SquareIcon className="size-3 fill-current text-destructive" />
          )}
        </Button>
      ) : null}
      <OpcoesDoBot bot={bot} chat={chat} lido={lido} />
    </div>
  );
}

function Corpo({ bot, chat, visible, parentPanel }: Props) {
  const gt = useGT();
  const lido = useBot(bot, chat);
  if (lido.soLeitura) {
    return (
      <LinkedThread
        panelRef={null}
        surface={linkedThreadSurface({
          viaEnvironmentId: chat.environmentId,
          environmentId: bot.ref.environmentId,
          threadId: bot.ref.threadId,
          label: lido.maquina ?? "",
          title: lido.title,
        })}
        visible={visible}
      />
    );
  }
  if (!lido.ligada && lido.shell === null) {
    return <p className="p-3 text-muted-foreground text-xs">{gt`Its machine is off`}</p>;
  }
  const surface = {
    id: `thread:${bot.ref.threadId}`,
    kind: "thread",
    threadId: bot.ref.threadId,
  } as const;
  return bot.ref.environmentId === chat.environmentId ? (
    <SideThreadPane
      parentRef={chat}
      surface={surface}
      parentPanel={parentPanel}
      onClose={() => verTodosOsBots(chat)}
      header={null}
    />
  ) : (
    <DeOutraMaquina bot={bot} abrir={lido.abrirNaVistaPrincipal} surface={surface} />
  );
}

/**
 * This chat's panel and terminal are on another machine than the bot's files. What the bot's chat
 * opens beside itself goes to the bot's own panel, and the bot to the main view to show it.
 */
function DeOutraMaquina(props: {
  readonly bot: BotComChat;
  readonly abrir: (() => void) | null;
  readonly surface: Parameters<typeof SideThreadPane>[0]["surface"];
}) {
  const { ref } = props.bot;
  const abrir = useEffectEvent(() => props.abrir?.());
  const chave = scopedThreadKey(ref);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the panel store, which is where a click on a file or link in the bot's chat lands
  useEffect(
    () =>
      useRightPanelStore.subscribe((agora, antes) => {
        if (
          agora.userActionRevisionByThreadKey[chave] !==
            antes.userActionRevisionByThreadKey[chave] &&
          agora.byThreadKey[chave]?.isOpen
        ) {
          abrir();
        }
      }),
    [chave],
  );
  return (
    <SideThreadPane
      parentRef={ref}
      surface={props.surface}
      parentPanel={{
        hostRef: ref,
        openToolDiff: (target) => {
          useDiffPanelStore.getState().selectToolCall(ref, target);
          useRightPanelStore.getState().open(ref, "diff");
        },
        runShellCommand: () => props.abrir?.(),
      }}
      onClose={() => undefined}
      header={null}
    />
  );
}
