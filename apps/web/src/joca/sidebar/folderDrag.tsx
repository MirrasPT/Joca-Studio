// Joca Studio — frente «barra» (A1): arrastar pastas para mudar a ordem manual, como no JOCA OS.
// Usa o dnd-kit e o sensor que a barra do T3 já tem: o cabeçalho da pasta é arrastável e alvo dentro
// do mesmo `DndContext` dos chats, com ids próprios (`joca-folder:`), e a largada grava a ordem pela
// ação do T3 (`uiStateStore.reorderProjects`, persistida em `projectOrder`). Só com a ordem manual.

import {
  closestCenter,
  useDraggable,
  useDroppable,
  type AutoScrollOptions,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";

import { cn } from "~/lib/utils";

import { useClientSettings } from "../../hooks/useSettings";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useUiStateStore } from "../../uiStateStore";

const FOLDER_DRAG_PREFIX = "joca-folder:";

function folderKeyOf(id: unknown): string | null {
  return typeof id === "string" && id.startsWith(FOLDER_DRAG_PREFIX)
    ? id.slice(FOLDER_DRAG_PREFIX.length)
    : null;
}

let folderDragging = false;

/** While a folder drags, the thread drag code (context drag to the composer) stays out of it. */
export function isJocaFolderDragging(): boolean {
  return folderDragging;
}

/** Called first in the T3 drag start: true when the drag is a folder, so the T3 code skips it. */
export function startJocaFolderDrag(activeId: unknown): boolean {
  if (folderKeyOf(activeId) === null) return false;
  folderDragging = true;
  return true;
}

/** The sensor's finish runs on drop and on cancel alike. */
export function finishJocaFolderDrag() {
  folderDragging = false;
}

const folderAutoScroll = new WeakMap<AutoScrollOptions, AutoScrollOptions>();

/**
 * The folder sidebar turns dnd-kit's edge scrolling off (thread rows there only drag out to the
 * composer). A folder drag needs it to reach headers out of view: same options as the T3's list,
 * scrolling only while a folder drags. One object per input, so dnd-kit sees stable options.
 */
export function withJocaFolderAutoScroll(options: AutoScrollOptions): AutoScrollOptions {
  let folderOptions = folderAutoScroll.get(options);
  if (folderOptions === undefined) {
    folderOptions = {
      ...options,
      canScroll: (element) => folderDragging && (options.canScroll?.(element) ?? true),
    };
    folderAutoScroll.set(options, folderOptions);
  }
  return folderOptions;
}

/** A dragged folder only lands on another folder header; thread drags keep the T3 detection. */
export function withJocaFolderCollision(fallback: CollisionDetection): CollisionDetection {
  return (args) =>
    folderKeyOf(args.active.id) === null
      ? fallback(args)
      : closestCenter({
          ...args,
          droppableContainers: args.droppableContainers.filter(
            (container) => folderKeyOf(container.id) !== null,
          ),
        });
}

/**
 * Called first in the T3 drag end: true when the drag was a folder. Moves the folder's projects
 * before the target folder (dragging up) or after it (dragging down), in the order of every
 * project group, so projects outside the current filter keep their place.
 */
export function dropJocaFolder(
  event: Pick<DragEndEvent, "active" | "over">,
  groups: readonly SidebarProjectSnapshot[],
): boolean {
  const activeKey = folderKeyOf(event.active.id);
  if (activeKey === null) return false;
  folderDragging = false;
  const overKey = event.over === null ? null : folderKeyOf(event.over.id);
  if (overKey === null || overKey === activeKey) return true;
  const indexOf = (projectKey: string) =>
    groups.findIndex((group) => group.projectKey === projectKey);
  useUiStateStore.getState().reorderProjects(groups, indexOf(activeKey), indexOf(overKey));
  return true;
}

/** Drag handle and drop target for one folder header; off unless projects sort manually. */
export function useJocaFolderDrag(projectKey: string) {
  const manual = useClientSettings((settings) => settings.sidebarProjectSortOrder === "manual");
  const id = `${FOLDER_DRAG_PREFIX}${projectKey}`;
  const drag = useDraggable({ id, disabled: !manual });
  const drop = useDroppable({ id, disabled: !manual });
  const activeTop = drop.active?.rect.current.initial?.top;
  const ownTop = drop.rect.current?.top;
  const dropEdge =
    drop.isOver && !drag.isDragging && activeTop !== undefined && ownTop !== undefined
      ? activeTop < ownTop
        ? ("after" as const)
        : ("before" as const)
      : null;
  return {
    setNodeRef: (node: HTMLElement | null) => {
      drag.setNodeRef(node);
      drop.setNodeRef(node);
    },
    listeners: manual ? drag.listeners : undefined,
    // Lifted over the rows it passes, on the sidebar's own background.
    style: drag.isDragging
      ? {
          transform: CSS.Translate.toString(drag.transform),
          zIndex: 10,
          backgroundColor: "var(--sidebar)",
        }
      : undefined,
    dropEdge,
  };
}

/** Where the dragged folder will land: the T3's drag boundary line, above or below the header. */
export function JocaFolderDropLine(props: { edge: "before" | "after" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-x-2 h-px bg-primary/50",
        props.edge === "before" ? "-top-1" : "-bottom-1",
      )}
    />
  );
}
