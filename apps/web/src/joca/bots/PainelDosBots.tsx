// Joca Studio — the Bots tab beside a chat: every bot by what it needs, and one bot's chat at a time.
import {
  agruparBots,
  type BotDoChat,
  contagemDosBots,
} from "@t3tools/client-runtime/state/joca-bots";
import { ordemDoPainel, ordemGuardada } from "@t3tools/client-runtime/state/joca-bots-linha";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, BotIcon } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";

import { Kbd } from "../../components/ui/kbd";
import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { useOwnerWindow } from "../../lib/ownerWindow";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { cn } from "../../lib/utils";
import { textDirection } from "../../textDirection";
import { buildThreadRouteParams } from "../../threadRoutes";
import { EstadoVazio } from "../panel/EstadoVazio";
import { EstadoDaLinha, IconeDoBot, OpcoesDoBot, useBot } from "./bot";
import { ChatDoBot } from "./ChatDoBot";
import { useBotsDoChat } from "./estado";
import { abrirBot, marcaDoBot, useBotAberto } from "./painel";

const LINHA_CLASS =
  "flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 rounded-md py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

export function PainelDosBots(props: {
  /** The chat whose bots these are. */
  readonly chat: ScopedThreadRef;
  readonly visible: boolean;
  readonly parentPanel: SideChatParentPanel;
}) {
  const { chat } = props;
  const { bots } = useBotsDoChat(chat);
  const aberto = useBotAberto(chat);
  if (aberto !== null) {
    const ordem = ordemGuardada(aberto.ordem, ordemDoPainel(bots));
    const porChave = new Map(
      bots.flatMap((bot) =>
        bot.ref === null ? [] : [[threadKey(bot.ref), { ...bot, ref: bot.ref }] as const],
      ),
    );
    const bot = porChave.get(aberto.key);
    if (bot !== undefined) {
      return (
        <ChatDoBot
          bot={bot}
          bots={ordem.flatMap((key) => porChave.get(key) ?? [])}
          chat={chat}
          visible={props.visible}
          parentPanel={props.parentPanel}
        />
      );
    }
  }
  return <Lista chat={chat} />;
}

/** ↑ and ↓ go from row to row; Enter is the row's own. */
function andarNaLista(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  const linhas = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-linha-do-bot]")];
  const i = linhas.indexOf(event.target as HTMLElement);
  if (i === -1) return;
  event.preventDefault();
  linhas[i + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
}

function Lista({ chat }: { readonly chat: ScopedThreadRef }) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const { bots, promoted } = useBotsDoChat(chat);
  if (bots.length === 0 && promoted.length === 0) {
    return (
      <EstadoVazio
        icon={BotIcon}
        titulo={gt`This chat has no bots yet`}
        texto={gt`When the work is split, each bot shows up here.`}
      />
    );
  }
  const { precisamDeTi, aTrabalhar, terminados } = agruparBots(bots);
  const grupos = [
    { titulo: gt`Need you`, bots: precisamDeTi },
    { titulo: gt`At work`, bots: aTrabalhar },
    { titulo: gt({ context: "group of bots that are done" })`Finished`, bots: terminados },
  ].filter((grupo) => grupo.bots.length > 0);
  const { total, espera } = contagemDosBots(bots, messages);
  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* The arrows belong to the rows; this only reads which one has the focus. */}
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5" onKeyDown={andarNaLista}>
        {grupos.map((grupo) => (
          <Grupo key={grupo.titulo} titulo={grupo.titulo} quantos={grupo.bots.length}>
            {grupo.bots.map((bot) => (
              <Linha key={bot.key} bot={bot} bots={bots} chat={chat} />
            ))}
          </Grupo>
        ))}
        {promoted.length === 0 ? null : (
          <Grupo titulo={gt`Now chats`} quantos={promoted.length}>
            {promoted.map(({ ref, title }) => (
              <li key={threadKey(ref)} className="flex rounded-md px-2 hover:bg-accent/60">
                <button
                  type="button"
                  data-linha-do-bot={marcaDoBot(threadKey(ref))}
                  className={LINHA_CLASS}
                  onClick={() =>
                    void navigate({
                      to: "/$environmentId/$threadId",
                      params: buildThreadRouteParams(ref),
                    })
                  }
                >
                  <span className="truncate text-sm" dir={textDirection(title)}>
                    {title}
                  </span>
                </button>
              </li>
            ))}
          </Grupo>
        )}
      </div>
      {bots.length === 0 ? null : (
        <footer className="flex shrink-0 items-center justify-between gap-3 border-border border-t px-3 py-2 text-2xs text-muted-foreground">
          <span className="truncate">{espera === null ? total : `${total}, ${espera}`}</span>
          <span className="flex shrink-0 items-center gap-1.5">
            <Kbd>
              <ArrowUpIcon aria-label={gt`Up arrow`} />
            </Kbd>
            <Kbd>
              <ArrowDownIcon aria-label={gt`Down arrow`} />
            </Kbd>
            {gt({ context: "what the arrow keys do in a list" })`choose`}
            <Kbd>Enter</Kbd>
            {gt({ context: "what the Enter key does in a list" })`open`}
          </span>
        </footer>
      )}
    </div>
  );
}

function Grupo(props: {
  readonly titulo: string;
  readonly quantos: number;
  readonly children: ReactNode;
}) {
  return (
    <section className="pb-2">
      <h2 className="px-2 pt-2 pb-1 font-medium text-muted-foreground text-xs">
        {props.titulo} <span className="tabular-nums">{props.quantos}</span>
      </h2>
      <ul className="flex flex-col">{props.children}</ul>
    </section>
  );
}

function Linha(props: {
  readonly bot: BotDoChat;
  readonly bots: ReadonlyArray<BotDoChat>;
  readonly chat: ScopedThreadRef;
}) {
  const { bot, chat } = props;
  const gt = useGT();
  const view = useOwnerWindow();
  const trigger = useSideThreadTrigger();
  const lido = useBot(bot, chat);
  const { ref } = bot;
  const texto = (
    <>
      <span className="flex h-5 items-center">
        <IconeDoBot state={bot.state} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate font-medium text-sm" dir={textDirection(lido.title)}>
            {lido.title}
          </span>
          {lido.maquina === null ? null : (
            <span className="min-w-0 shrink-[2] truncate text-2xs text-muted-foreground" dir="auto">
              {gt`on ${{ machine: lido.maquina }}`}
            </span>
          )}
          <EstadoDaLinha bot={bot} lido={lido} />
        </span>
        {lido.faz === "" ? null : (
          <span
            dir="auto"
            className={cn(
              "block text-xs leading-snug",
              bot.state === "waiting"
                ? "line-clamp-2 text-foreground"
                : "truncate text-muted-foreground",
            )}
          >
            {lido.faz}
          </span>
        )}
      </span>
    </>
  );
  return (
    <li
      className="relative flex items-center gap-1 rounded-md pr-1.5 transition-colors hover:bg-accent/60"
      style={{ paddingInlineStart: `${0.5 + bot.depth * 1.25}rem` }}
    >
      {bot.depth === 0 ? null : (
        <span
          aria-hidden
          className="pointer-events-none absolute top-0 h-1/2 w-2 rounded-bl-sm border-border border-b border-l"
          style={{ insetInlineStart: `${bot.depth * 1.25 - 0.25}rem` }}
        />
      )}
      {ref === null ? (
        <div className="flex min-w-0 flex-1 items-start gap-2.5 py-2">{texto}</div>
      ) : (
        <button
          type="button"
          data-linha-do-bot={marcaDoBot(threadKey(ref))}
          className={LINHA_CLASS}
          {...trigger((intent) => {
            // A thread pop-out shows one conversation: the bot opens in the main window.
            if (intent === "alternate" || intent === "main" || view !== window) {
              lido.abrirNaVistaPrincipal?.();
            } else {
              abrirBot(chat, threadKey(ref), props.bots);
            }
          })}
        >
          {texto}
        </button>
      )}
      <OpcoesDoBot bot={bot} chat={chat} lido={lido} />
    </li>
  );
}
