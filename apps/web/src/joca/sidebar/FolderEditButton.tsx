// Joca Studio — A7.5: botão «Editar projeto» que aparece ao passar o rato na pasta da barra.

import { T, useGT } from "gt-react";
import { Settings2Icon } from "lucide-react";

import { Button } from "../../components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { openJocaEditProject } from "./barStore";

/** «Editar projeto» ao passar o rato na pasta, ao lado do lápis «New thread» do T3. */
export function JocaFolderEditButton(props: {
  readonly group: SidebarProjectSnapshot;
  readonly rowId: string;
}) {
  const gt = useGT();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            data-sidebar-action-for={props.rowId}
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Edit project ${{ name: props.group.displayName }}`}
            onClick={() => openJocaEditProject(props.group)}
          />
        }
      >
        <Settings2Icon aria-hidden />
      </TooltipTrigger>
      <TooltipPopup>
        <T>Edit project</T>
      </TooltipPopup>
    </Tooltip>
  );
}
