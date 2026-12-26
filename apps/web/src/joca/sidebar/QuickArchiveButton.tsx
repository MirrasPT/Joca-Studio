// Joca Studio — D-PAINEL: na barra por pastas, o botão que concluía o chat («Settle») passa a
// arquivá-lo, no mesmo sítio. Usa o `archiveThread` do T3: o chat sai da barra, vai para o Arquivo
// (barra de baixo) e o aviso «Archived» deixa desfazer.

import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ArchiveIcon } from "lucide-react";
import type { SyntheticEvent } from "react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { useJocaArchiveThread } from "./barStore";

// The row navigates on click and starts a drag on pointer down; the action keeps both to itself.
function keepFromRow(event: SyntheticEvent) {
  event.stopPropagation();
}

export function QuickArchiveButton(props: {
  readonly threadRef: ScopedThreadRef;
  readonly title: string;
}) {
  const archiveThread = useJocaArchiveThread();
  const gt = useGT();
  if (archiveThread === null) return null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-joca-quick-archive
            aria-label={gt`Archive the chat "${{ title: props.title }}"`}
            onPointerDown={keepFromRow}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              void archiveThread(props.threadRef);
            }}
            className="pointer-events-none absolute inset-y-0 right-0 inline-flex h-6 cursor-pointer items-center gap-1 rounded-md bg-transparent px-2 text-xs text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:pointer-events-auto focus-visible:opacity-100 group-any-hover/sidebar-row:pointer-events-auto group-any-hover/sidebar-row:static group-any-hover/sidebar-row:opacity-100"
          />
        }
      >
        <ArchiveIcon aria-hidden className="size-3" />
      </TooltipTrigger>
      <TooltipPopup side="top">
        <T>Archive thread</T>
      </TooltipPopup>
    </Tooltip>
  );
}
