// Joca Studio — A7.3: apagar um chat da barra em dois cliques, sem diálogo.
// 1.º clique (caixote ao passar o rato, ou «Delete» no menu de contexto) arma a linha;
// 2.º clique em «Apagar?» apaga pelo `deleteThread` do T3. Desarma sozinho, com Escape ou ao sair.

import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { Trash2Icon } from "lucide-react";
import type { SyntheticEvent } from "react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import {
  armJocaQuickDelete,
  confirmJocaQuickDelete,
  disarmJocaQuickDelete,
  useJocaCanQuickDelete,
  useJocaQuickDeleteArmed,
} from "./barStore";

// The row navigates on click and starts a drag on pointer down; the action keeps both to itself.
function keepFromRow(event: SyntheticEvent) {
  event.stopPropagation();
}

export function QuickDeleteButton(props: {
  readonly threadKey: string;
  readonly threadRef: ScopedThreadRef;
  readonly title: string;
}) {
  const gt = useGT();
  const enabled = useJocaCanQuickDelete();
  const armed = useJocaQuickDeleteArmed(props.threadKey);
  if (!enabled) return null;
  if (armed) {
    return (
      <button
        type="button"
        data-joca-quick-delete="armed"
        aria-label={gt`Delete the chat "${{ title: props.title }}"`}
        // The armed row takes focus so Escape and a click elsewhere can disarm it.
        ref={(node) => node?.focus({ preventScroll: true })}
        onPointerDown={keepFromRow}
        onClick={(event) => {
          event.stopPropagation();
          void confirmJocaQuickDelete(props.threadKey, props.threadRef);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape") disarmJocaQuickDelete();
        }}
        onBlur={() => disarmJocaQuickDelete()}
        className="me-1 inline-flex h-6 shrink-0 cursor-pointer items-center rounded-md px-1.5 text-xs font-medium text-destructive-foreground outline-none hover:bg-destructive/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <T>Delete?</T>
      </button>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-joca-quick-delete="idle"
            aria-label={gt`Delete the chat "${{ title: props.title }}"`}
            onPointerDown={keepFromRow}
            onClick={(event) => {
              event.stopPropagation();
              armJocaQuickDelete(props.threadKey, props.threadRef);
            }}
            className="me-0.5 hidden h-6 shrink-0 cursor-pointer items-center rounded-md px-1 text-muted-foreground hover:text-destructive-foreground group-any-hover/sidebar-row:inline-flex"
          />
        }
      >
        <Trash2Icon aria-hidden className="size-3.5" />
      </TooltipTrigger>
      <TooltipPopup side="top">
        <T>Delete</T>
      </TooltipPopup>
    </Tooltip>
  );
}
