import type {
  JocaExplorerState,
  JocaFilesCopy,
} from "@t3tools/client-runtime/state/joca-ficheiros";
import type { JocaFileBreadcrumb, JocaFilesViewMode } from "@t3tools/contracts";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  ChevronRightIcon,
  EyeIcon,
  EyeOffIcon,
  FilePlus2Icon,
  FolderPlusIcon,
  FolderTreeIcon,
  LayoutGridIcon,
  ListIcon,
  PanelLeftIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupInput } from "~/components/ui/input-group";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";

function ToolbarButton(props: {
  readonly name: string;
  readonly children: ReactNode;
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="icon-xs"
          variant={props.pressed ? "secondary" : "ghost"}
          disabled={props.disabled}
          aria-pressed={props.pressed}
          aria-label={props.name}
          onClick={props.onClick}
        />
      }
      label={props.name}
    >
      {props.children}
    </SharedTooltipTrigger>
  );
}

export function ExplorerToolbar(props: {
  readonly copy: JocaFilesCopy;
  readonly state: JocaExplorerState;
  readonly canBack: boolean;
  readonly canForward: boolean;
  readonly canUp: boolean;
  readonly isPending: boolean;
  readonly breadcrumbs: ReadonlyArray<JocaFileBreadcrumb>;
  readonly onToggleSidebar: () => void;
  readonly onBack: () => void;
  readonly onForward: () => void;
  readonly onUp: () => void;
  readonly onNavigateCrumb: (path: string) => void;
  readonly onDropOnCrumb: (path: string, event: React.DragEvent) => void;
  readonly onViewModeChange: (mode: JocaFilesViewMode) => void;
  readonly onFilterChange: (value: string) => void;
  readonly onToggleHidden: () => void;
  readonly onRefresh: () => void;
  readonly onCreateFolder: () => void;
  readonly onCreateFile: () => void;
}) {
  const { copy, state } = props;
  const { viewMode, includeHidden } = state;
  const hiddenLabel = includeHidden ? copy.hideHidden : copy.showHidden;

  return (
    <div className="flex shrink-0 flex-col gap-1 border-b border-border/60 px-2 py-1.5">
      <div className="flex items-center gap-0.5">
        <ToolbarButton name={copy.places} onClick={props.onToggleSidebar}>
          <PanelLeftIcon className="size-3.5" />
        </ToolbarButton>
        <ToolbarButton name={copy.back} disabled={!props.canBack} onClick={props.onBack}>
          <ArrowLeftIcon className="size-3.5" />
        </ToolbarButton>
        <ToolbarButton name={copy.forward} disabled={!props.canForward} onClick={props.onForward}>
          <ArrowRightIcon className="size-3.5" />
        </ToolbarButton>
        <ToolbarButton name={copy.up} disabled={!props.canUp} onClick={props.onUp}>
          <ArrowUpIcon className="size-3.5" />
        </ToolbarButton>
        <div className="flex-1" />
        <ToolbarButton
          name={copy.iconView}
          pressed={viewMode === "icons"}
          onClick={() => props.onViewModeChange("icons")}
        >
          <LayoutGridIcon className="size-3.5" />
        </ToolbarButton>
        <ToolbarButton
          name={copy.listView}
          pressed={viewMode === "list"}
          onClick={() => props.onViewModeChange("list")}
        >
          <ListIcon className="size-3.5" />
        </ToolbarButton>
        <ToolbarButton
          name={copy.treeView}
          pressed={viewMode === "tree"}
          onClick={() => props.onViewModeChange("tree")}
        >
          <FolderTreeIcon className="size-3.5" />
        </ToolbarButton>
      </div>

      {viewMode === "tree" ? null : (
        <>
          <div className="flex items-center gap-0.5 overflow-x-auto text-xs">
            {props.breadcrumbs.map((crumb, index) => (
              <div key={crumb.path} className="flex shrink-0 items-center gap-0.5">
                {index > 0 ? (
                  <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                ) : null}
                <button
                  type="button"
                  dir="auto"
                  onClick={() => props.onNavigateCrumb(crumb.path)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => props.onDropOnCrumb(crumb.path, event)}
                  className={cn(
                    "max-w-44 truncate rounded px-1 py-0.5 hover:bg-accent/70",
                    index === props.breadcrumbs.length - 1
                      ? "font-medium text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  {crumb.label}
                </button>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-0.5">
            <InputGroup variant="ghost" className="h-7 min-w-0 flex-1">
              <InputGroupInput
                type="text"
                role="searchbox"
                size="sm"
                value={state.filter}
                placeholder={copy.filter}
                aria-label={copy.filter}
                spellCheck={false}
                onChange={(event) => props.onFilterChange(event.target.value)}
              />
            </InputGroup>
            <ToolbarButton name={copy.newFolder} onClick={props.onCreateFolder}>
              <FolderPlusIcon className="size-3.5" />
            </ToolbarButton>
            <ToolbarButton name={copy.newFile} onClick={props.onCreateFile}>
              <FilePlus2Icon className="size-3.5" />
            </ToolbarButton>
            <ToolbarButton
              name={hiddenLabel}
              pressed={includeHidden}
              onClick={props.onToggleHidden}
            >
              {includeHidden ? (
                <EyeIcon className="size-3.5" />
              ) : (
                <EyeOffIcon className="size-3.5" />
              )}
            </ToolbarButton>
            <ToolbarButton name={copy.refresh} onClick={props.onRefresh}>
              <RefreshIcon refreshing={props.isPending} />
            </ToolbarButton>
          </div>
        </>
      )}
    </div>
  );
}
