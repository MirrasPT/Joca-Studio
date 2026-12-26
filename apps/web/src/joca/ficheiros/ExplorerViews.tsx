import {
  buildThumbnailCacheKey,
  formatJocaFileDate,
  formatJocaFileSize,
  type JocaFiles,
  type JocaFilesCopy,
  rootRefKey,
} from "@t3tools/client-runtime/state/joca-ficheiros";
import type {
  EnvironmentId,
  JocaFileEntry,
  JocaFileRootRef,
  JocaFilesSortBy,
  JocaFilesSortDir,
} from "@t3tools/contracts";
import { ArrowDownIcon, ArrowUpIcon, Link2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useTheme } from "~/hooks/useTheme";
import { cn } from "~/lib/utils";
import { loadEntryThumbnail } from "./thumbnails";
import { useVirtualWindow } from "./useVirtualWindow";

export interface ExplorerViewProps {
  readonly copy: JocaFilesCopy;
  readonly entries: ReadonlyArray<JocaFileEntry>;
  readonly selectedPaths: ReadonlyArray<string>;
  readonly dropTargetPath: string | null;
  readonly onSelect: (entry: JocaFileEntry, event: React.MouseEvent) => void;
  readonly onOpen: (entry: JocaFileEntry) => void;
  readonly onMenu: (entry: JocaFileEntry, event: React.MouseEvent) => void;
  readonly onDragStart: (entry: JocaFileEntry, event: React.DragEvent) => void;
  readonly onDragEnd: () => void;
  readonly onDropTargetChange: (path: string | null) => void;
  readonly onDropInFolder: (path: string, event: React.DragEvent) => void;
}

export const isFolderEntry = (entry: JocaFileEntry) =>
  entry.kind === "directory" || entry.symlinkTargetKind === "directory";

const activeIndexOf = ({ entries, selectedPaths }: ExplorerViewProps) => {
  const active = selectedPaths.at(-1);
  return active === undefined ? -1 : entries.findIndex((entry) => entry.path === active);
};

function EntryIcon(props: { readonly entry: JocaFileEntry; readonly className: string }) {
  const { entry, className } = props;
  const { resolvedTheme } = useTheme();
  if (entry.kind === "symlink") {
    return <Link2Icon className={cn("text-muted-foreground", className)} />;
  }
  return (
    <PierreEntryIcon
      pathValue={entry.name}
      kind={entry.kind === "directory" ? "directory" : "file"}
      theme={resolvedTheme}
      className={className}
    />
  );
}

/** What a list row and an icon tile share: choosing, opening, the menu and dragging. */
function entryProps(props: ExplorerViewProps, entry: JocaFileEntry) {
  const selected = props.selectedPaths.includes(entry.path);
  const folder = isFolderEntry(entry);
  return {
    role: "option",
    "aria-selected": selected,
    draggable: true,
    onClick: (event: React.MouseEvent) => props.onSelect(entry, event),
    onDoubleClick: () => props.onOpen(entry),
    onContextMenu: (event: React.MouseEvent) => props.onMenu(entry, event),
    onDragStart: (event: React.DragEvent) => props.onDragStart(entry, event),
    onDragEnd: props.onDragEnd,
    ...(folder
      ? {
          onDragOver: (event: React.DragEvent) => {
            event.preventDefault();
            props.onDropTargetChange(entry.path);
          },
          onDragLeave: (event: React.DragEvent) => {
            // Moving over the icon or the name is still inside the folder.
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
            props.onDropTargetChange(null);
          },
          onDrop: (event: React.DragEvent) => {
            event.stopPropagation();
            props.onDropInFolder(entry.path, event);
          },
        }
      : {}),
    className: cn(
      "cursor-default select-none",
      selected ? "bg-accent text-accent-foreground" : "hover:bg-muted/50",
      folder &&
        props.dropTargetPath === entry.path &&
        "bg-primary/10 ring-2 ring-primary ring-inset",
      entry.hidden && "opacity-70",
    ),
  } as const;
}

const LIST_ROW_HEIGHT = 32;
const LIST_COLUMNS =
  "grid grid-cols-[minmax(0,1fr)] items-center gap-2 px-3 @md:grid-cols-[minmax(0,1fr)_8.5rem_5.5rem]";
const LIST_HEADINGS = [
  { column: "name", key: "name", className: "" },
  { column: "modifiedAt", key: "date", className: "hidden @md:flex" },
  { column: "size", key: "size", className: "hidden justify-end @md:flex" },
] as const;

export function ExplorerListView(
  props: ExplorerViewProps & {
    readonly locale: string | undefined;
    readonly sortBy: JocaFilesSortBy;
    readonly sortDir: JocaFilesSortDir;
    readonly onSortChange: (sortBy: JocaFilesSortBy) => void;
  },
) {
  const { copy, entries, locale } = props;
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const visible = useVirtualWindow({
    scrollRef,
    itemCount: entries.length,
    rowHeight: LIST_ROW_HEIGHT,
    overscanRows: 10,
    activeIndex: activeIndexOf(props),
  });
  const SortIcon = props.sortDir === "asc" ? ArrowUpIcon : ArrowDownIcon;

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <div
        className={cn(
          LIST_COLUMNS,
          "shrink-0 border-b border-border/60 py-1.5 text-2xs font-medium text-muted-foreground",
        )}
      >
        {LIST_HEADINGS.map(({ column, key, className }) => (
          <button
            key={column}
            type="button"
            onClick={() => props.onSortChange(column)}
            className={cn("flex items-center gap-1 hover:text-foreground", className)}
          >
            {copy[key]}
            {props.sortBy === column ? <SortIcon className="size-3 shrink-0" /> : null}
          </button>
        ))}
      </div>
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto"
        role="listbox"
        aria-label={copy.files}
        aria-multiselectable
      >
        <div className="relative w-full" style={{ height: visible.totalHeight }}>
          <div
            className="absolute inset-x-0 top-0"
            style={{ transform: `translateY(${visible.offsetTop}px)` }}
          >
            {entries.slice(visible.startIndex, visible.endIndex).map((entry) => {
              const { className, ...shared } = entryProps(props, entry);
              return (
                <div
                  key={entry.path}
                  {...shared}
                  style={{ height: LIST_ROW_HEIGHT }}
                  className={cn(LIST_COLUMNS, "text-xs", className)}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <EntryIcon entry={entry} className="size-4 shrink-0" />
                    <span className="min-w-0 truncate" dir="auto">
                      {entry.name}
                    </span>
                    {entry.appData ? (
                      <span className="shrink-0 text-2xs text-muted-foreground">
                        {copy["app-data"]}
                      </span>
                    ) : null}
                  </div>
                  <span className="hidden truncate text-2xs text-muted-foreground tabular-nums @md:block">
                    {formatJocaFileDate(entry.modifiedAtMs, locale)}
                  </span>
                  <span className="hidden truncate text-right text-2xs text-muted-foreground tabular-nums @md:block">
                    {formatJocaFileSize(entry.sizeBytes, locale)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

interface ThumbnailSource {
  readonly environmentId: EnvironmentId;
  readonly rootRef: JocaFileRootRef;
  readonly files: JocaFiles;
  readonly assetUrl: (entry: JocaFileEntry) => Promise<string | null>;
}

const THUMBNAIL_SIZE = 160;
// Tiles that only fly past while scrolling ask for nothing.
const THUMBNAIL_DELAY_MS = 120;

function TileImage(props: ThumbnailSource & { readonly entry: JocaFileEntry }) {
  const { assetUrl, entry, environmentId, files, rootRef } = props;
  // A picture counts only for the version of the file it was loaded for.
  const key = buildThumbnailCacheKey({
    environmentId,
    rootKey: rootRefKey(rootRef),
    path: entry.path,
    modifiedAtMs: entry.modifiedAtMs,
    sizeBytes: entry.sizeBytes,
    maxSize: THUMBNAIL_SIZE,
  });
  const [loaded, setLoaded] = useState<{ readonly key: string; readonly url: string } | null>(null);
  const loadAssetUrl = useRef(assetUrl);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the thumbnail while the tile is on screen
  useEffect(() => {
    loadAssetUrl.current = assetUrl;
  }, [assetUrl]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the thumbnail while the tile is on screen
  useEffect(() => {
    if (entry.thumbnailKind === "none") return;
    const leaving = new AbortController();
    const { signal } = leaving;
    const timer = setTimeout(() => {
      void loadEntryThumbnail({
        environmentId,
        rootRef,
        entry,
        maxSize: THUMBNAIL_SIZE,
        files,
        assetUrl: () => loadAssetUrl.current(entry),
        signal,
      }).then((found) => {
        if (!signal.aborted && found !== null) setLoaded({ key, url: found.url });
      });
    }, THUMBNAIL_DELAY_MS);
    return () => {
      leaving.abort();
      clearTimeout(timer);
    };
  }, [entry, environmentId, files, key, rootRef]);

  if (loaded?.key !== key || entry.thumbnailKind === "none") {
    return <EntryIcon entry={entry} className="size-9" />;
  }
  return (
    <img
      src={loaded.url}
      // The cache may have let go of the picture meanwhile.
      onError={() => setLoaded(null)}
      alt=""
      draggable={false}
      className="max-h-16 max-w-full rounded object-contain"
    />
  );
}

const TILE_ROW_HEIGHT = 116;
const TILE_MIN_WIDTH = 108;

export function ExplorerGridView(props: ExplorerViewProps & ThumbnailSource) {
  const { entries } = props;
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const visible = useVirtualWindow({
    scrollRef,
    itemCount: entries.length,
    rowHeight: TILE_ROW_HEIGHT,
    minColumnWidth: TILE_MIN_WIDTH,
    overscanRows: 3,
    activeIndex: activeIndexOf(props),
  });

  return (
    <div
      ref={scrollRef}
      data-columns={visible.columns}
      className="min-h-0 flex-1 overflow-y-auto p-2"
      role="listbox"
      aria-label={props.copy.files}
      aria-multiselectable
    >
      <div className="relative w-full" style={{ height: visible.totalHeight }}>
        <div
          className="absolute inset-x-0 top-0 grid gap-2"
          style={{
            transform: `translateY(${visible.offsetTop}px)`,
            gridTemplateColumns: `repeat(${visible.columns}, minmax(0, 1fr))`,
          }}
        >
          {entries.slice(visible.startIndex, visible.endIndex).map((entry) => {
            const { className, ...shared } = entryProps(props, entry);
            return (
              <div
                key={entry.path}
                {...shared}
                style={{ height: TILE_ROW_HEIGHT - 8 }}
                className={cn(
                  "flex flex-col items-center justify-center gap-1.5 rounded-lg p-2 text-center",
                  className,
                )}
              >
                <div className="flex h-16 w-full items-center justify-center">
                  <TileImage
                    environmentId={props.environmentId}
                    rootRef={props.rootRef}
                    files={props.files}
                    assetUrl={props.assetUrl}
                    entry={entry}
                  />
                </div>
                <SharedTooltipTrigger
                  render={<span dir="auto" className="w-full truncate text-2xs leading-tight" />}
                  label={entry.appData ? `${entry.name}: ${props.copy["app-data"]}` : entry.name}
                >
                  {entry.name}
                </SharedTooltipTrigger>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
