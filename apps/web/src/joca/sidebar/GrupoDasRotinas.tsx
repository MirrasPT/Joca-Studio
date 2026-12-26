import { T, useGT } from "gt-react";

import { CollapsibleSectionHeader } from "../../components/ui/collapsible-section-header";
import { mudarGrupoDasRotinas } from "./barStore";

export const LINHA_DAS_ROTINAS = "shelf:rotinas";

/** The header of the routines' chats. It says when one waits for an answer, open or closed. */
export function CabecalhoDasRotinas(props: {
  readonly aberto: boolean;
  readonly total: number;
  readonly aEspera: number;
}) {
  const gt = useGT();
  return (
    <li className="mx-0.5 mt-1 list-none">
      <CollapsibleSectionHeader
        data-sidebar-row={LINHA_DAS_ROTINAS}
        expanded={props.aberto}
        onClick={() => mudarGrupoDasRotinas(props.aberto ? "fechado" : "aberto")}
        accessory={
          <span className="flex shrink-0 items-center gap-2 font-normal tabular-nums">
            {props.aEspera === 0 ? null : (
              <span className="flex items-center gap-1.5 text-sidebar-foreground">
                <span aria-hidden className="size-1.5 rounded-full bg-warning" />
                {gt`${{ count: props.aEspera }} waiting for you`}
              </span>
            )}
            {props.total}
          </span>
        }
      >
        <T>Routines</T>
      </CollapsibleSectionHeader>
    </li>
  );
}
