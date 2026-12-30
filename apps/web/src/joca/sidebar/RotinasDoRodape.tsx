// Joca Studio — the routines' chats, reached from an icon in the sidebar's footer instead of a group
// at the foot of the chats list.

import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import { useNavigate, useParams } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { CalendarClockIcon } from "lucide-react";

import { RelativeTime } from "../../components/RelativeTime";
import {
  ThreadRowLeadingStatus,
  ThreadRowTrailingStatus,
} from "../../components/ThreadStatusIndicators";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuPopup,
  MenuTrigger,
} from "../../components/ui/menu";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "../../components/ui/sidebar";
import { useDelegatedUnderParent, useQuietThreadShells } from "../../state/entities";
import { buildThreadRouteParams, resolveThreadRouteRef } from "../../threadRoutes";
import { estadoDoChat } from "../navegacao/navegacao.logic";
import { useChatsDasRotinas } from "../rotinas/chats";
import { arrumarChats, useDosAssistentes } from "./foraDosChats";

export function RotinasDoRodape() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const delegatedUnderParent = useDelegatedUnderParent();
  const openRef = useParams({ strict: false, select: resolveThreadRouteRef });
  const openKey = openRef === null ? null : scopedThreadKey(openRef);
  const { rotinas } = arrumarChats(
    useQuietThreadShells(),
    useDosAssistentes(),
    useChatsDasRotinas(),
  );
  // The last to have done something first: a routine often runs again in the same chat.
  const chats = filterVisibleThreadListThreads(rotinas, { delegatedUnderParent })
    .map((chat) => ({ chat, at: resolveThreadActivityTimestamp(chat) ?? chat.createdAt }))
    .sort((a, b) => b.at.localeCompare(a.at));
  const waiting = chats.filter(({ chat }) => estadoDoChat(chat) === "espera").length;
  const name = gt`Routines`;
  const label = waiting === 0 ? name : `${name}, ${gt`${{ count: waiting }} waiting for you`}`;

  return (
    <SidebarMenuItem className="shrink-0">
      <Menu>
        <SharedTooltipTrigger
          render={
            <MenuTrigger render={<SidebarMenuButton aria-label={label} size="icon" />}>
              <CalendarClockIcon />
              {waiting === 0 ? null : (
                <span
                  aria-hidden
                  data-routines-waiting
                  className="absolute right-1 top-1 size-2 rounded-full bg-warning ring-2 ring-sidebar"
                />
              )}
            </MenuTrigger>
          }
          label={label}
        />
        <MenuPopup side="top" align="start" className="w-80">
          <MenuGroup>
            <MenuGroupLabel>{name}</MenuGroupLabel>
            {chats.length === 0 ? (
              <MenuItem disabled>
                <T>No routine chats yet.</T>
              </MenuItem>
            ) : (
              chats.map(({ chat, at }) => {
                const key = scopedThreadKey(scopeThreadRef(chat.environmentId, chat.id));
                return (
                  <MenuItem
                    key={key}
                    aria-current={key === openKey ? "page" : undefined}
                    onClick={() => {
                      if (isMobile) setOpenMobile(false);
                      void navigate({
                        to: "/$environmentId/$threadId",
                        params: buildThreadRouteParams(scopeThreadRef(chat.environmentId, chat.id)),
                      });
                    }}
                  >
                    <ThreadRowLeadingStatus thread={chat} />
                    <MenuItemLabel data-joca-sem-traducao>{chat.title}</MenuItemLabel>
                    <MenuItemDetail>
                      <span className="flex items-center gap-1.5">
                        <ThreadRowTrailingStatus thread={chat} />
                        <RelativeTime timestamp={at} />
                      </span>
                    </MenuItemDetail>
                  </MenuItem>
                );
              })
            )}
          </MenuGroup>
        </MenuPopup>
      </Menu>
    </SidebarMenuItem>
  );
}
