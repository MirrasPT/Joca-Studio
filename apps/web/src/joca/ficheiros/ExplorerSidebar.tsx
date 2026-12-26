import {
  type JocaFilesCopy,
  jocaFilesRootLabel,
  rootRefKey,
} from "@t3tools/client-runtime/state/joca-ficheiros";
import type { EnvironmentId, JocaFileRootInfo, JocaFileRootRef } from "@t3tools/contracts";
import {
  BotIcon,
  DownloadIcon,
  FileTextIcon,
  FolderIcon,
  HardDriveIcon,
  LockIcon,
  type LucideIcon,
  MonitorIcon,
  ServerIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import type { EnvironmentPresentation } from "~/state/environments";

const PLACE_ICONS = { desktop: MonitorIcon, downloads: DownloadIcon, documents: FileTextIcon };
const ROOT_ICONS = {
  project: FolderIcon,
  place: FolderIcon,
  drive: HardDriveIcon,
  virtual: BotIcon,
};

function SidebarRow(props: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly selected: boolean;
  readonly disabled?: boolean;
  readonly note?: ReactNode;
  readonly onClick: () => void;
  readonly onContextMenu?: (event: React.MouseEvent) => void;
}) {
  const Icon = props.icon;
  return (
    <button
      type="button"
      disabled={props.disabled}
      onClick={props.onClick}
      onContextMenu={props.onContextMenu}
      aria-current={props.selected ? "location" : undefined}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs disabled:opacity-60",
        props.selected ? "bg-accent font-medium text-accent-foreground" : "hover:bg-muted/70",
      )}
    >
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate" dir="auto">
        {props.label}
      </span>
      {props.note}
    </button>
  );
}

function SidebarSection(props: { readonly name: string; readonly children: ReactNode }) {
  return (
    <section className="flex flex-col gap-0.5">
      <div className="px-2 pb-1 text-2xs font-medium text-muted-foreground">{props.name}</div>
      {props.children}
    </section>
  );
}

export function ExplorerSidebar(props: {
  readonly copy: JocaFilesCopy;
  /** On a narrow panel it takes the place of the folder, so it opens only when asked. */
  readonly opened: boolean;
  readonly roots: ReadonlyArray<JocaFileRootInfo>;
  readonly activeEnvironmentId: EnvironmentId;
  readonly activeRootRef: JocaFileRootRef;
  readonly environments: ReadonlyArray<EnvironmentPresentation>;
  readonly onSelectRoot: (root: JocaFileRootInfo) => void;
  readonly onRootMenu: (root: JocaFileRootInfo, event: React.MouseEvent) => void;
  readonly onSelectEnvironment: (environmentId: EnvironmentId) => void;
}) {
  const { copy, roots } = props;
  const activeKey = rootRefKey(props.activeRootRef);
  const rows = (kind: JocaFileRootInfo["kind"]) =>
    roots
      .filter((root) => root.kind === kind)
      .map((root) => (
        <SidebarRow
          key={root.id}
          icon={root.placeId === undefined ? ROOT_ICONS[root.kind] : PLACE_ICONS[root.placeId]}
          label={jocaFilesRootLabel(root, copy)}
          selected={rootRefKey(root.rootRef) === activeKey}
          disabled={!root.available}
          note={
            !root.available ? (
              <span className="shrink-0 text-3xs text-muted-foreground">{copy.notReady}</span>
            ) : root.authorized ? null : (
              <LockIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
            )
          }
          onClick={() => props.onSelectRoot(root)}
          onContextMenu={(event) => props.onRootMenu(root, event)}
        />
      ));
  const places = rows("place");
  const drives = rows("drive");

  return (
    <nav
      aria-label={copy.places}
      className={cn(
        "w-full shrink-0 flex-col gap-3 overflow-y-auto px-2 py-2.5 @md:flex @md:w-48 @md:border-r @md:border-border/60",
        props.opened ? "flex" : "hidden",
      )}
    >
      <SidebarSection name={copy.project}>{rows("project")}</SidebarSection>
      {places.length > 0 ? <SidebarSection name={copy.places}>{places}</SidebarSection> : null}
      {drives.length > 0 ? <SidebarSection name={copy.drives}>{drives}</SidebarSection> : null}
      <SidebarSection name={copy.machines}>
        {props.environments.map((environment) => {
          const connected = environment.connection.phase === "connected";
          return (
            <SidebarRow
              key={environment.environmentId}
              icon={ServerIcon}
              label={environment.label}
              selected={environment.environmentId === props.activeEnvironmentId}
              disabled={!connected}
              note={
                connected ? null : (
                  <span className="shrink-0 text-3xs text-muted-foreground">{copy.offline}</span>
                )
              }
              onClick={() => props.onSelectEnvironment(environment.environmentId)}
            />
          );
        })}
        {rows("virtual")}
      </SidebarSection>
    </nav>
  );
}
