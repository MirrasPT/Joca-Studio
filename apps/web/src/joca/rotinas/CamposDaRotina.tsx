import { ROUTINE_ASKS_FIRST } from "@t3tools/client-runtime/state/joca-rotinas";
import type { RuntimeMode } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import {
  resolveRuntimeModeOption,
  runtimeModeOptions,
} from "../../components/chat/runtimeModeConfig";
import { Button } from "../../components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../../components/ui/collapsible";
import { Label } from "../../components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { cn } from "../../lib/utils";

/**
 * What a bot may do alone. It works with nobody watching, so this is always on screen.
 */
export function CampoPermissao(props: {
  readonly mode: RuntimeMode;
  readonly choice: "fixed" | "new" | "chosen";
  readonly disabled: boolean;
  readonly onChange: (mode: RuntimeMode) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const id = useId();
  const escolhido = resolveRuntimeModeOption(props.mode, messages);
  if (props.choice === "fixed") {
    return (
      <div className="space-y-1.5">
        <p className="text-sm font-medium">{gt`What it can do alone`}</p>
        <p className="text-sm text-muted-foreground">{ROUTINE_ASKS_FIRST}</p>
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{gt`What it can do alone`}</Label>
      <Select
        value={props.mode}
        disabled={props.disabled || props.choice === "new"}
        onValueChange={(value) => value !== null && props.onChange(value)}
      >
        <SelectTrigger size="sm" id={id}>
          <SelectValue>{escolhido.label}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {runtimeModeOptions.map((mode) => (
            <SelectItem key={mode} value={mode}>
              {resolveRuntimeModeOption(mode, messages).label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      <p className="text-xs text-muted-foreground">
        {props.choice === "new"
          ? gt`It starts by asking before it changes anything. Once saved, you can change this here.`
          : escolhido.description}
      </p>
    </div>
  );
}

/** What most routines never need, closed until asked for. */
export function Avancadas(props: { readonly defaultOpen: boolean; readonly children: ReactNode }) {
  const [aberto, setAberto] = useState(props.defaultOpen);
  return (
    <Collapsible open={aberto} onOpenChange={setAberto}>
      <CollapsibleTrigger render={<Button size="sm" variant="ghost" />}>
        <ChevronRightIcon className={cn("size-4 transition-transform", aberto && "rotate-90")} />
        <T>Advanced</T>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="space-y-5 px-px pt-3 pb-px">{props.children}</div>
      </CollapsiblePanel>
    </Collapsible>
  );
}
