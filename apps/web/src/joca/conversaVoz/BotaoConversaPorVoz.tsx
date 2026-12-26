// JOCA: VOZ-LIVE — the composer's button that opens and ends the hands-free voice conversation.
import { useGT } from "gt-react";
import { AudioLinesIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { alternarConversaPorVoz, useChatEmConversaPorVoz } from "./estado";

export function BotaoConversaPorVoz(props: {
  readonly threadKey: string;
  readonly size?: "default" | "compact" | undefined;
  readonly disabled?: boolean | undefined;
}) {
  const gt = useGT();
  const ativa = useChatEmConversaPorVoz() === props.threadKey;
  const label = ativa ? gt`End voice conversation` : gt`Voice conversation (hands-free)`;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size={props.size === "compact" ? "icon-xs" : "icon-sm"}
          variant={ativa ? "secondary" : "ghost"}
          aria-label={label}
          aria-pressed={ativa}
          disabled={props.disabled && !ativa}
          onClick={() => alternarConversaPorVoz(props.threadKey)}
          className="shrink-0"
        />
      }
      label={label}
    >
      <AudioLinesIcon className={ativa ? "text-primary" : undefined} />
    </SharedTooltipTrigger>
  );
}
