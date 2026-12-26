import type { RoutineOwner } from "@t3tools/client-runtime/state/joca-rotinas";
import type { ScheduledTaskAssistantDelivery } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useId } from "react";

import { Label } from "../../components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { textDirection } from "../../textDirection";

/** Whose routine it is, and whether it speaks in the assistant's chat or works apart. */
export function CampoAssistente(props: {
  readonly assistentes: ReadonlyArray<RoutineOwner>;
  readonly assistantId: string;
  readonly delivery: ScheduledTaskAssistantDelivery;
  readonly disabled: boolean;
  readonly onAssistant: (assistantId: string) => void;
  readonly onDelivery: (delivery: ScheduledTaskAssistantDelivery) => void;
}) {
  const gt = useGT();
  const id = useId();
  const escolhido = props.assistentes.find((item) => item.id === props.assistantId);
  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor={id}>{gt`Assistant`}</Label>
        <Select
          value={props.assistantId}
          disabled={props.disabled}
          onValueChange={(value) => value !== null && props.onAssistant(value)}
        >
          <SelectTrigger size="sm" id={id}>
            <SelectValue dir={escolhido && textDirection(escolhido.name)}>
              {escolhido?.name ?? gt`Without an assistant`}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {props.assistentes.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                <span dir={textDirection(item.name)}>{item.name}</span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
      {escolhido === undefined ? null : (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label>{gt`How it works`}</Label>
            <ToggleGroup
              aria-label={gt`How it works`}
              value={[props.delivery]}
              disabled={props.disabled}
              onValueChange={([value]) => {
                if (value === "message" || value === "bot") props.onDelivery(value);
              }}
            >
              <Toggle value="message">{gt`Message in the chat`}</Toggle>
              <Toggle value="bot">{gt`Bot does it`}</Toggle>
            </ToggleGroup>
          </div>
          <p className="text-xs text-muted-foreground">
            {props.delivery === "message"
              ? gt`At that time ${{ name: escolhido.name }} gets this message and answers in its chat.`
              : gt`A bot does the work apart and ${{ name: escolhido.name }} gets only the result.`}
          </p>
        </div>
      )}
    </>
  );
}
