import { contagemDosBots } from "@t3tools/client-runtime/state/joca-bots";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { BotIcon } from "lucide-react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { cn } from "../../lib/utils";
import { useBotsDoChat } from "./estado";
import { alternarBots, useBotsAVista } from "./painel";

/** How many bots this chat has, and how many wait for the person. Not there while it has none. */
export function BotaoDosBots({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const messages = useMessages();
  const { bots } = useBotsDoChat(threadRef);
  const aVista = useBotsAVista(threadRef);
  if (bots.length === 0) return null;
  const { total, espera } = contagemDosBots(bots, messages);
  const summary = espera === null ? total : `${total}, ${espera}`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-expanded={aVista}
            aria-label={gt`Bots of this chat: ${{ summary }}`}
            onClick={() => alternarBots(threadRef)}
            className={cn(
              "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs tabular-nums transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              aVista ? "bg-accent text-foreground" : "text-muted-foreground",
            )}
          />
        }
      >
        <BotIcon className="size-3.5 shrink-0" aria-hidden />
        <span className="@max-[520px]/chat-header:hidden">{total}</span>
        <span className="hidden @max-[520px]/chat-header:inline">{bots.length}</span>
        {espera === null ? null : (
          <span className="flex items-center gap-1.5 font-medium text-info-foreground">
            <span aria-hidden className="size-1.5 rounded-full bg-info" />
            <span className="@max-[520px]/chat-header:hidden">{espera}</span>
          </span>
        )}
      </TooltipTrigger>
      <TooltipPopup side="bottom">{gt`Bots of this chat`}</TooltipPopup>
    </Tooltip>
  );
}
