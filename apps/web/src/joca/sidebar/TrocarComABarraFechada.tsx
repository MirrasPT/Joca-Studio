// Joca Studio — with the sidebar closed, one button at the top still reaches the two tabs: the chats,
// last used first, and the assistants.

import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import { useNavigate, useParams } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { MessagesSquareIcon } from "lucide-react";
import { useState } from "react";

import { useProjectLookups } from "../../components/CommandPaletteLookups";
import { RelativeTime } from "../../components/RelativeTime";
import {
  ThreadRowLeadingStatus,
  ThreadRowTrailingStatus,
} from "../../components/ThreadStatusIndicators";
import { Button } from "../../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../../components/ui/sidebar";
import {
  useDelegatedUnderParent,
  useHiddenThreadKeys,
  useQuietThreadShells,
} from "../../state/entities";
import { buildThreadRouteParams, resolveThreadRouteRef } from "../../threadRoutes";
import { useAlgumAssistenteAEspera } from "../assistentes/estadoAoVivo";
import { ListaDeAssistentes } from "../assistentes/ListaDeAssistentes";
import { SeparadoresDaBarra } from "../assistentes/SeparadoresDaBarra";
import { useChatsDasRotinas } from "../rotinas/chats";
import { useSeparadorDaBarra } from "./barStore";
import { algumChatAEspera, arrumarChats, useDosAssistentes } from "./foraDosChats";

/** Enough to go back to what is being worked on; the rest is in the sidebar and the search. */
const CHATS_NO_PAINEL = 30;

function useChatsDaBarra() {
  const delegatedUnderParent = useDelegatedUnderParent();
  const hidden = useHiddenThreadKeys();
  const { chats } = arrumarChats(useQuietThreadShells(), useDosAssistentes(), useChatsDasRotinas());
  const visible = filterVisibleThreadListThreads(chats, { delegatedUnderParent }).filter(
    (chat) =>
      chat.archivedAt === null &&
      !hidden.has(threadKey(scopeThreadRef(chat.environmentId, chat.id))),
  );
  return { chats: visible, waiting: algumChatAEspera(visible, delegatedUnderParent) };
}

export function TrocarComABarraFechada() {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const { chats, waiting } = useChatsDaBarra();
  const assistantWaiting = useAlgumAssistenteAEspera();
  const separador = useSeparadorDaBarra();
  const name = gt`Chats and assistants`;
  const label = waiting || assistantWaiting ? `${name}, ${gt`Something is waiting for you`}` : name;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            aria-label={label}
            title={label}
            className="relative [-webkit-app-region:no-drag]"
            size="icon-sm"
            variant="ghost"
          />
        }
      >
        <MessagesSquareIcon className="size-4" />
        {waiting || assistantWaiting ? (
          <span aria-hidden className="absolute top-0.5 right-0.5 size-2 rounded-full bg-warning" />
        ) : null}
      </PopoverTrigger>
      <PopoverPopup aria-label={name} align="start" side="bottom" width="lg" padding="none">
        <div
          className="flex max-h-[min(36rem,var(--available-height))] flex-col p-2"
          // A row or an assistant's menu item goes somewhere; the tabs and the notices don't.
          onClick={({ target }) => {
            const chosen =
              target instanceof Element
                ? target.closest(
                    '[data-sidebar-row], [role="menuitem"], [data-slot="empty-content"] button',
                  )
                : null;
            if (chosen !== null && chosen.getAttribute("aria-disabled") !== "true") setOpen(false);
          }}
        >
          <SeparadoresDaBarra aberto={separador} chatsAEspera={waiting} />
          <div className="min-h-0 flex-1 overflow-y-auto">
            {separador === "chats" ? <ListaDeChats chats={chats} /> : <ListaDeAssistentes />}
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function ListaDeChats(props: { readonly chats: ReturnType<typeof useChatsDaBarra>["chats"] }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { projectByKey } = useProjectLookups();
  const openRef = useParams({ strict: false, select: resolveThreadRouteRef });
  const openKey = openRef === null ? null : scopedThreadKey(openRef);
  const chats = props.chats
    .map((chat) => ({ chat, at: resolveThreadActivityTimestamp(chat) ?? chat.createdAt }))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, CHATS_NO_PAINEL);

  if (chats.length === 0) {
    return (
      <p className="px-2 py-6 text-center text-muted-foreground text-sm">
        <T>No chats yet.</T>
      </p>
    );
  }
  return (
    <SidebarMenu aria-label={gt`Chats`}>
      {chats.map(({ chat, at }) => {
        const ref = scopeThreadRef(chat.environmentId, chat.id);
        const key = scopedThreadKey(ref);
        const project = projectByKey.get(`${chat.environmentId}:${chat.projectId}`);
        return (
          <SidebarMenuItem key={key}>
            <SidebarMenuButton
              type="button"
              size="lg"
              isActive={key === openKey}
              aria-current={key === openKey ? "page" : undefined}
              data-sidebar-row={`trocar:${key}`}
              onClick={() =>
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: buildThreadRouteParams(ref),
                })
              }
            >
              <ThreadRowLeadingStatus thread={chat} />
              <span className="flex min-w-0 flex-1 flex-col leading-tight" data-joca-sem-traducao>
                <span className="truncate text-foreground" dir="auto">
                  {chat.title}
                </span>
                {project === undefined ? null : (
                  <span className="truncate font-normal text-muted-foreground text-xs" dir="auto">
                    {project.title}
                  </span>
                )}
              </span>
              <span className="flex shrink-0 items-center gap-1.5 font-normal text-muted-foreground text-xs">
                <ThreadRowTrailingStatus thread={chat} />
                <RelativeTime timestamp={at} />
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        );
      })}
    </SidebarMenu>
  );
}
