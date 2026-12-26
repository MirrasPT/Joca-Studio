// JOCA: arquivo-pcs
import { useGT } from "gt-react";
import { BotIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/** Tells a chat another chat opened for a task (`delegatedFrom`) apart from the user's own. */
export function CreatedByChatMark(props: { parentTitle: string; className?: string }) {
  const gt = useGT();
  const label = gt`Created by the chat ${{ title: props.parentTitle }}`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={label}
            className={cn(
              "inline-flex shrink-0 items-center text-muted-foreground",
              props.className,
            )}
          />
        }
      >
        <BotIcon aria-hidden className="size-3" />
      </TooltipTrigger>
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}
