import { projectPanelPath } from "@t3tools/client-runtime/project-entry-path";
import {
  canGoBack,
  canGoForward,
  canGoUp,
  currentExplorerLocation,
  type JocaExplorerLocation,
  type JocaExplorerState,
  type JocaFiles,
  jocaFileChatReference,
  jocaFilesChangesErrorText,
  jocaFilesCopy,
  jocaFilesErrorText,
  jocaFilesOrderNotice,
  jocaFilesRootLabel,
  joinJocaFilesPath,
  locationsEqual,
  navigateBack,
  navigateForward,
  navigateToLocation,
  navigateUp,
  rootRefKey,
  runJocaFileChanges,
  setClipboard,
  setSelection,
  toggleSelectionItem,
  toggleSort,
} from "@t3tools/client-runtime/state/joca-ficheiros";
import {
  type AssetResource,
  type EnvironmentId,
  type JocaFileEntry,
  type JocaFileRootInfo,
  type JocaFilesChangeInput,
  JocaFilesError,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { type ReactNode, useRef, useState } from "react";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { COMPOSER_MENTION_DRAG_TYPE } from "~/components/chat/composerMentionDrag";
import FileBrowserPanel from "~/components/files/FileBrowserPanel";
import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { useComposerHandleContext } from "~/composerHandleContext";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn, randomUUID } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import type { FileTabMode } from "~/rightPanelStore";
import { assetEnvironment } from "~/state/assets";
import { useEnvironments } from "~/state/environments";
import { usePreparedConnection } from "~/state/session";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { jocaFilesFor, useExplorerState } from "./api";
import { ConfirmDialog, NameDialog } from "./ExplorerDialogs";
import { ExplorerSidebar } from "./ExplorerSidebar";
import { ExplorerToolbar } from "./ExplorerToolbar";
import { ExplorerGridView, ExplorerListView, isFolderEntry } from "./ExplorerViews";
import { useFolder, useRoots } from "./useExplorerData";

interface JocaFileExplorerProps {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly projectName: string;
  /** Changes when an agent touched the project's files. */
  readonly revision: string | null;
  readonly mediaResource: (absolutePath: string) => AssetResource;
  readonly onOpenFile: (path: string, tabMode?: FileTabMode) => void;
  /** Also reloads the file open beside the explorer. */
  readonly onRefresh?: () => void;
  /** The project's tree, which is the third view. */
  readonly tree: ReactNode;
  readonly filesFor?: typeof jocaFilesFor;
}

type Item = { readonly entry: JocaFileEntry; readonly from: JocaExplorerLocation };
type OpenDialog =
  | { readonly kind: "allow"; readonly root: JocaFileRootInfo }
  | { readonly kind: "trash"; readonly items: ReadonlyArray<JocaFileEntry> }
  | { readonly kind: "rename"; readonly entry: JocaFileEntry }
  | { readonly kind: "createFolder" | "createFile" };
/** A question and the place it was asked about, which is where its answer acts. */
interface Asked {
  readonly question: OpenDialog;
  readonly at: JocaExplorerLocation;
  readonly files: JocaFiles;
  readonly machine: string | null;
}

const isJocaFilesError = Schema.is(JocaFilesError);
const LOAD_MORE_DISTANCE = 800;
/** Names one drag of this list, so that a drop cannot take the items of an earlier one. */
const EXPLORER_DRAG_TYPE = "application/x-joca-files-drag";

/** A folder opened by its full path keeps the plain tree. */
export function JocaFileExplorer({
  hostFolder,
  ...props
}: JocaFileExplorerProps & { readonly hostFolder: boolean }) {
  return hostFolder ? props.tree : <Explorer {...props} />;
}

function Explorer({ filesFor = jocaFilesFor, ...props }: JocaFileExplorerProps) {
  const locale = useFormattingLocale();
  const copy = jocaFilesCopy(locale);
  const composer = useComposerHandleContext();
  const { environments } = useEnvironments();
  const home: JocaExplorerLocation = {
    environmentId: props.environmentId,
    rootRef: { kind: "project", cwd: props.cwd },
    path: "",
  };
  const { state, update, read } = useExplorerState(home);
  const location = currentExplorerLocation(state);
  const { environmentId, rootRef } = location;
  const atHome = environmentId === props.environmentId;
  const files = filesFor(environmentId);

  const [refreshes, setRefreshes] = useState(0);
  const refresh = () => setRefreshes((count) => count + 1);
  const refreshAll = () => {
    refresh();
    props.onRefresh?.();
  };
  const { roots, replaceRoot } = useRoots({
    files,
    environmentId,
    projectCwd: atHome ? props.cwd : null,
    projectLabel: props.projectName,
  });
  const root = roots.find((item) => rootRefKey(item.rootRef) === rootRefKey(rootRef));
  const { listing, entries, failure, moreFailure, isPending, loadMore } = useFolder(
    files,
    state,
    `${props.revision}:${refreshes}`,
  );

  const [sidebarOpened, setSidebarOpened] = useState(false);
  const [asked, setAsked] = useState<Asked | null>(null);
  // Leaving the place a question is about closes it: its answer must not reach another one.
  if (asked !== null && !locationsEqual(asked.at, location)) setAsked(null);
  const dialog = asked?.question;
  const machineLabel =
    environments.find((item) => item.environmentId === environmentId)?.label ?? environmentId;
  const machine = environments.length > 1 ? copy.machineNote(machineLabel) : null;
  const ask = (question: OpenDialog) => setAsked({ question, at: location, files, machine });
  const [busy, setBusy] = useState(false);
  // Shortcuts repeat faster than the interface disables its buttons.
  const working = useRef(false);
  const machineRequest = useRef(0);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const dragged = useRef<{ readonly id: string; readonly items: ReadonlyArray<Item> } | null>(null);

  const connection = usePreparedConnection(environmentId);
  const httpBaseUrl = connection._tag === "Some" ? connection.value.httpBaseUrl : null;
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, { reportFailure: false });

  const selected = entries.filter((entry) => state.selectedPaths.includes(entry.path));
  const absolutePath = (entry: JocaFileEntry) =>
    joinJocaFilesPath(listing?.displayPath ?? props.cwd, entry.name);
  const go = (target: Partial<JocaExplorerLocation>) =>
    update((current) => navigateToLocation(current, { ...location, ...target }));
  const showFailure = (title: string, cause: unknown) =>
    toastManager.add({ type: "error", title, description: jocaFilesErrorText(cause, copy) });

  const stillHere = () => locationsEqual(currentExplorerLocation(read()), location);

  const open = (entry: JocaFileEntry, tabMode: FileTabMode) => {
    if (entry.appData) toastManager.add({ type: "info", title: copy["app-data"] });
    else if (isFolderEntry(entry)) go({ path: entry.path });
    else if (!atHome) toastManager.add({ type: "info", title: copy.otherMachineOpen });
    else if (rootRef.kind === "project") props.onOpenFile(projectPanelPath(entry.path), tabMode);
    else props.onOpenFile(absolutePath(entry), tabMode);
  };

  const chatReference = (items: ReadonlyArray<JocaFileEntry>) =>
    items
      .map((entry) =>
        jocaFileChatReference({
          resourceRef: { rootRef, path: entry.path },
          displayPath: absolutePath(entry),
          otherMachine: atHome ? null : machineLabel,
          copy,
        }),
      )
      .join(" ");

  const sendToChat = (items: ReadonlyArray<JocaFileEntry>) => {
    const text = chatReference(items);
    if (composer?.current?.insertTextAtEnd(`${text} `, { ensureLeadingBoundary: true })) return;
    void writeTextToClipboard(text).then(
      () => toastManager.add({ type: "info", title: copy.copiedInstead }),
      (cause: unknown) => showFailure(copy.sendToChat, cause),
    );
  };

  const run = async (
    title: string,
    changes: ReadonlyArray<Omit<JocaFilesChangeInput, "rootRef" | "requestId">>,
    target: Pick<Asked, "at" | "files"> = { at: location, files },
  ) => {
    if (working.current) return false;
    working.current = true;
    setBusy(true);
    const result = await runJocaFileChanges(
      target.files,
      changes.map((change) => ({
        ...change,
        rootRef: target.at.rootRef,
        requestId: randomUUID(),
      })),
    );
    working.current = false;
    setBusy(false);
    // A failed change may still have left something: the copy of a move, for example.
    refresh();
    if (result.failure === undefined) return true;
    toastManager.add({
      type: "error",
      title,
      description: jocaFilesChangesErrorText(result, changes.length, copy),
    });
    return false;
  };

  const transfer = (operation: "copy" | "move", items: ReadonlyArray<Item>, path: string) =>
    run(
      operation === "copy" ? copy.copy : copy.cut,
      items.map(({ entry, from }) => ({
        operation,
        sourceRef: { rootRef: from.rootRef, path: entry.path },
        destinationRef: { rootRef, path },
        conflictPolicy: operation === "copy" ? "autoRename" : "fail",
        copyWord: copy.copyWord,
      })),
    );

  const copyOrCut = (mode: "copy" | "cut", items: ReadonlyArray<JocaFileEntry>) =>
    update((current) =>
      setClipboard(current, {
        mode,
        environmentId,
        items: items.map((entry) => ({ rootRef, path: entry.path })),
      }),
    );

  const paste = async () => {
    const { clipboard } = read();
    if (clipboard === null) return;
    if (clipboard.environmentId !== environmentId) {
      toastManager.add({ type: "info", title: copy.otherMachinePaste });
      return;
    }
    const operation = clipboard.mode === "cut" ? "move" : "copy";
    const pasted = await run(
      copy.paste,
      clipboard.items.map((sourceRef) => ({
        operation,
        sourceRef,
        destinationRef: { rootRef, path: location.path },
        conflictPolicy: operation === "copy" ? "autoRename" : "fail",
        copyWord: copy.copyWord,
      })),
    );
    if (!pasted || operation === "copy") return;
    // Something cut while this ran stays ready to paste.
    update((current) => (current.clipboard === clipboard ? setClipboard(current, null) : current));
  };

  const drop = (path: string, event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setDropTargetPath(null);
    const drag = dragged.current;
    dragged.current = null;
    if (drag === null || event.dataTransfer.getData(EXPLORER_DRAG_TYPE) !== drag.id) {
      toastManager.add({ type: "info", title: copy.dropFromOutside });
      return;
    }
    const items = drag.items.filter(
      ({ entry, from }) =>
        from.environmentId === environmentId &&
        (entry.path !== path || rootRefKey(from.rootRef) !== rootRefKey(rootRef)),
    );
    if (items.length === 0) return;
    void transfer(event.ctrlKey || event.altKey ? "copy" : "move", items, path);
  };

  const setAccess = (target: JocaFileRootInfo, authorized: boolean) => {
    if (target.rootRef.kind !== "host" || working.current) return;
    working.current = true;
    setBusy(true);
    files
      .authorizeRoot({ rootId: target.rootRef.rootId, authorized })
      .then(
        (result) => {
          replaceRoot(environmentId, result.root);
          refresh();
          setAsked(null);
          if (authorized && stillHere()) go({ rootRef: result.root.rootRef, path: "" });
        },
        (cause: unknown) => showFailure(authorized ? copy.allow : copy.stopAccess, cause),
      )
      .finally(() => {
        working.current = false;
        setBusy(false);
      });
  };

  const selectRoot = (target: JocaFileRootInfo) => {
    setSidebarOpened(false);
    if (target.authorized) go({ rootRef: target.rootRef, path: "" });
    else ask({ kind: "allow", root: target });
  };

  const selectEnvironment = (target: EnvironmentId) => {
    // Choosing again, or moving elsewhere, makes an earlier machine's late answer void.
    machineRequest.current += 1;
    const request = machineRequest.current;
    if (target === environmentId) return;
    if (target === props.environmentId) {
      update((current) => navigateToLocation(current, home));
      return;
    }
    filesFor(target)
      .listRoots({})
      .then(
        (result) => {
          if (request !== machineRequest.current || !stillHere()) return;
          const available = result.roots.filter((item) => item.available);
          const first = available.find((item) => item.authorized) ?? available[0];
          if (first === undefined) toastManager.add({ type: "info", title: copy.notReady });
          else go({ environmentId: target, rootRef: first.rootRef, path: "" });
        },
        (cause: unknown) => {
          if (request === machineRequest.current) showFailure(copy.machines, cause);
        },
      );
  };

  const select = (entry: JocaFileEntry, event: React.MouseEvent) => {
    if (event.ctrlKey || event.metaKey) {
      update((current) => toggleSelectionItem(current, entry.path));
      return;
    }
    const anchor = entries.findIndex((item) => item.path === state.selectedPaths[0]);
    if (event.shiftKey && anchor !== -1) {
      const target = entries.indexOf(entry);
      const range = entries.slice(Math.min(anchor, target), Math.max(anchor, target) + 1);
      const paths = range.map((item) => item.path);
      update((current) => setSelection(current, anchor > target ? paths.toReversed() : paths));
      return;
    }
    update((current) => setSelection(current, [entry.path]));
    if (!isFolderEntry(entry)) open(entry, "preview");
  };

  const showMenu = async (entry: JocaFileEntry | null, event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (entry?.appData) return;
    const position = { x: event.clientX, y: event.clientY };
    const items =
      entry === null ? [] : state.selectedPaths.includes(entry.path) ? selected : [entry];
    if (entry !== null && !state.selectedPaths.includes(entry.path)) {
      update((current) => setSelection(current, [entry.path]));
    }
    const choice = await readLocalApi()?.contextMenu.show(
      [
        ...(entry === null
          ? []
          : ([
              {
                id: "open",
                label: isFolderEntry(entry) ? copy.openFolder : copy.openBesideChat,
              },
              { id: "chat", label: copy.sendToChat },
              { id: "copy", label: copy.copy },
              { id: "cut", label: copy.cut },
            ] as const)),
        { id: "paste", label: copy.paste, disabled: state.clipboard === null },
        { id: "createFolder", label: copy.newFolder },
        { id: "createFile", label: copy.newFile },
        ...(entry === null
          ? []
          : ([
              { id: "path", label: copy.copyPath },
              { id: "rename", label: copy.rename, disabled: items.length > 1 },
              { id: "trash", label: copy.trash, destructive: true },
            ] as const)),
      ],
      position,
    );
    if (!stillHere()) return;
    if (choice === "paste") void paste();
    else if (choice === "createFolder" || choice === "createFile") ask({ kind: choice });
    else if (entry === null) return;
    else if (choice === "open") open(entry, "kept");
    else if (choice === "chat") sendToChat(items);
    else if (choice === "copy" || choice === "cut") copyOrCut(choice, items);
    else if (choice === "rename") ask({ kind: "rename", entry });
    else if (choice === "trash") ask({ kind: "trash", items });
    else if (choice === "path") {
      writeTextToClipboard(items.map(absolutePath).join("\n")).catch((cause: unknown) =>
        showFailure(copy.copyPath, cause),
      );
    }
  };

  const showRootMenu = async (target: JocaFileRootInfo, event: React.MouseEvent) => {
    if (target.rootRef.kind !== "host" || !target.authorized) return;
    event.preventDefault();
    const choice = await readLocalApi()?.contextMenu.show(
      [{ id: "stop", label: copy.stopAccess }],
      { x: event.clientX, y: event.clientY },
    );
    if (choice === "stop" && stillHere()) setAccess(target, false);
  };

  const moveSelection = (event: React.KeyboardEvent): boolean => {
    const columns =
      state.viewMode === "icons"
        ? Number(
            event.currentTarget.querySelector<HTMLElement>("[data-columns]")?.dataset.columns ?? 1,
          )
        : 1;
    const steps: Record<string, number> = {
      ArrowUp: -columns,
      ArrowDown: columns,
      ...(state.viewMode === "icons" ? { ArrowLeft: -1, ArrowRight: 1 } : {}),
      Home: -entries.length,
      End: entries.length,
    };
    const step = steps[event.key];
    if (step === undefined || entries.length === 0) return false;
    const active = entries.findIndex((entry) => entry.path === state.selectedPaths.at(-1));
    const next = active === -1 ? 0 : Math.min(Math.max(active + step, 0), entries.length - 1);
    update((current) => setSelection(current, [entries[next]!.path]));
    return true;
  };

  const runShortcut = (event: React.KeyboardEvent): boolean => {
    const key = event.key.toLowerCase();
    if (event.altKey) {
      const move = { arrowleft: navigateBack, arrowright: navigateForward, arrowup: navigateUp };
      if (!Object.hasOwn(move, key)) return false;
      update(move[key as keyof typeof move]);
      return true;
    }
    if (event.ctrlKey || event.metaKey) {
      if (key === "a") {
        update((current) =>
          setSelection(
            current,
            entries.map((entry) => entry.path),
          ),
        );
      } else if (key === "n" && event.shiftKey) ask({ kind: "createFolder" });
      else if (key === "v" && state.clipboard !== null) void paste();
      else if ((key === "c" || key === "x") && selected.length > 0) {
        copyOrCut(key === "c" ? "copy" : "cut", selected);
      } else return false;
      return true;
    }
    if (key === "backspace") update(navigateUp);
    else if (key === "f5") refreshAll();
    else if (key === "delete" && selected.length > 0) ask({ kind: "trash", items: selected });
    else if (key === "f2" && selected.length === 1) {
      ask({ kind: "rename", entry: selected[0]! });
    } else if (key === "enter" && selected.length === 1) open(selected[0]!, "kept");
    else return moveSelection(event);
    return true;
  };

  const views = {
    copy,
    entries,
    selectedPaths: state.selectedPaths,
    dropTargetPath,
    onSelect: select,
    onOpen: (entry: JocaFileEntry) => open(entry, "kept"),
    onMenu: (entry: JocaFileEntry, event: React.MouseEvent) => void showMenu(entry, event),
    onDragStart: (entry: JocaFileEntry, event: React.DragEvent) => {
      const items = state.selectedPaths.includes(entry.path) ? selected : [entry];
      const id = randomUUID();
      dragged.current = { id, items: items.map((item) => ({ entry: item, from: location })) };
      event.dataTransfer.setData(EXPLORER_DRAG_TYPE, id);
      event.dataTransfer.setData(COMPOSER_MENTION_DRAG_TYPE, chatReference(items));
    },
    onDragEnd: () => {
      dragged.current = null;
      setDropTargetPath(null);
    },
    onDropTargetChange: setDropTargetPath,
    onDropInFolder: drop,
  };

  const failureView = (text: string, needsAccess: boolean) => (
    <div className="flex flex-col items-start gap-2 p-4 text-xs" role="alert">
      <span>{text}</span>
      <Button
        type="button"
        size="xs"
        variant="outline"
        onClick={() =>
          needsAccess && root !== undefined ? ask({ kind: "allow", root }) : refresh()
        }
      >
        {needsAccess ? copy.allow : copy.retry}
      </Button>
    </div>
  );

  const folderView = () => {
    if (state.viewMode === "tree") {
      if (atHome && rootRef.kind === "project") return props.tree;
      // The tree reads the disk by path, so access is checked before it shows.
      if (root?.authorized === false) return failureView(copy["unauthorized-root"], true);
      return root === undefined || !atHome ? (
        <p className="p-4 text-xs text-muted-foreground">
          {root === undefined ? copy.loading : copy.otherMachineOpen}
        </p>
      ) : (
        <FileBrowserPanel
          key={root.displayPath}
          environmentId={environmentId}
          cwd={root.displayPath}
          projectName={jocaFilesRootLabel(root, copy)}
          hostFolder
          selectedPath={null}
          selectedPathRevealId={0}
          onOpenFile={props.onOpenFile}
          workspaceMutationId={null}
        />
      );
    }
    if (failure !== null) {
      const needsAccess =
        root !== undefined &&
        isJocaFilesError(failure.cause) &&
        failure.cause.reason === "unauthorized-root";
      return failureView(jocaFilesErrorText(failure.cause, copy), needsAccess);
    }
    if (entries.length === 0) {
      return (
        <p className="flex-1 p-4 text-xs text-muted-foreground" role="status">
          {isPending ? copy.loading : copy.emptyFolder}
        </p>
      );
    }
    return state.viewMode === "icons" ? (
      <ExplorerGridView
        {...views}
        environmentId={environmentId}
        rootRef={rootRef}
        files={files}
        assetUrl={async (entry) => {
          if (!atHome || httpBaseUrl === null) return null;
          const resource = props.mediaResource(absolutePath(entry));
          const result = await createAssetUrl({ environmentId, input: { resource } });
          return result._tag === "Success"
            ? resolveAssetUrl(httpBaseUrl, result.value.relativeUrl)
            : null;
        }}
      />
    ) : (
      <ExplorerListView
        {...views}
        locale={locale}
        sortBy={state.sortBy}
        sortDir={state.sortDir}
        onSortChange={(column) => update((current) => toggleSort(current, column))}
      />
    );
  };

  const set = (change: Partial<JocaExplorerState>) =>
    update((current) => ({ ...current, ...change }));
  // A slow answer must not close a question asked after it.
  const closeDialog = () => setAsked((current) => (current === asked ? null : current));
  const target = asked ?? { at: location, files };
  const confirm = { copy, busy, machine: asked?.machine ?? null, onClose: closeDialog };
  const orderNotice = jocaFilesOrderNotice(listing, state.sortBy, copy);

  return (
    <div
      className="@container flex min-h-0 min-w-0 flex-1 flex-col outline-none"
      role="group"
      aria-label={copy.files}
      tabIndex={-1}
      onKeyDown={(event) => {
        const target = event.target as Element;
        // Dialogs are React children, so their keys arrive here too.
        if (!event.currentTarget.contains(target) || state.viewMode === "tree") return;
        if (target.closest("input, textarea")) return;
        if (event.key === "Enter" && target.closest("button")) return;
        if (!runShortcut(event)) return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <ExplorerToolbar
        copy={copy}
        state={state}
        canBack={canGoBack(state)}
        canForward={canGoForward(state)}
        canUp={canGoUp(state)}
        isPending={isPending}
        breadcrumbs={
          listing?.breadcrumbs.map((crumb) =>
            crumb.path === "" && root !== undefined
              ? { ...crumb, label: jocaFilesRootLabel(root, copy) }
              : crumb,
          ) ?? []
        }
        onToggleSidebar={() => setSidebarOpened((opened) => !opened)}
        onBack={() => update(navigateBack)}
        onForward={() => update(navigateForward)}
        onUp={() => update(navigateUp)}
        onNavigateCrumb={(path) => go({ path })}
        onDropOnCrumb={drop}
        onViewModeChange={(viewMode) => set({ viewMode })}
        onFilterChange={(filter) => set({ filter, selectedPaths: [] })}
        onToggleHidden={() => set({ includeHidden: !state.includeHidden })}
        onRefresh={refreshAll}
        onCreateFolder={() => ask({ kind: "createFolder" })}
        onCreateFile={() => ask({ kind: "createFile" })}
      />
      <div className="flex min-h-0 flex-1">
        <ExplorerSidebar
          copy={copy}
          opened={sidebarOpened}
          roots={roots}
          activeEnvironmentId={environmentId}
          activeRootRef={rootRef}
          environments={environments}
          onSelectRoot={selectRoot}
          onRootMenu={(target, event) => void showRootMenu(target, event)}
          onSelectEnvironment={selectEnvironment}
        />
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 flex-col @md:flex",
            sidebarOpened ? "hidden" : "flex",
          )}
          onContextMenu={(event) => {
            if (state.viewMode !== "tree") void showMenu(null, event);
          }}
          onScrollCapture={(event) => {
            const list = event.target as HTMLElement;
            const left = list.scrollHeight - list.scrollTop - list.clientHeight;
            if (left < LOAD_MORE_DISTANCE && listing?.hasMore && moreFailure === null) loadMore();
          }}
        >
          {orderNotice !== null && state.viewMode !== "tree" && failure === null ? (
            <p
              className="shrink-0 border-b border-border/60 px-3 py-1.5 text-2xs text-muted-foreground"
              role="status"
            >
              {orderNotice}
            </p>
          ) : null}
          {folderView()}
          {moreFailure !== null && state.viewMode !== "tree" ? (
            <p className="shrink-0 border-t border-border/60 px-3 py-1.5 text-xs" role="alert">
              {jocaFilesErrorText(moreFailure.cause, copy)}
            </p>
          ) : null}
          {listing !== null && state.viewMode !== "tree" ? (
            <div className="flex h-7 shrink-0 items-center justify-between border-t border-border/60 px-3 text-2xs text-muted-foreground tabular-nums">
              <span>{copy.itemCount(entries.length, listing.totalCount)}</span>
              {listing.hasMore ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={isPending}
                  onClick={loadMore}
                >
                  {moreFailure === null ? copy.loadMore : copy.retry}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {dialog?.kind === "allow" ? (
        <ConfirmDialog
          {...confirm}
          title={copy.allowQuestion(jocaFilesRootLabel(dialog.root, copy))}
          explanation={copy.allowExplanation(dialog.root.displayPath)}
          action={copy.allow}
          destructive={false}
          onConfirm={() => setAccess(dialog.root, true)}
        />
      ) : dialog?.kind === "trash" ? (
        <ConfirmDialog
          {...confirm}
          title={
            dialog.items.length === 1
              ? copy.trashOne(dialog.items[0]!.name)
              : copy.trashMany(dialog.items.length)
          }
          explanation={copy.trashExplanation}
          action={copy.trash}
          destructive
          onConfirm={() =>
            void run(
              copy.trash,
              dialog.items.map((entry) => ({
                operation: "trash",
                sourceRef: { rootRef: target.at.rootRef, path: entry.path },
                confirm: true,
              })),
              target,
            ).then(closeDialog)
          }
        />
      ) : dialog?.kind === "rename" ? (
        <NameDialog
          {...confirm}
          title={copy.rename}
          initialName={dialog.entry.name}
          onSubmit={(newName) =>
            void run(
              copy.rename,
              [
                {
                  operation: "rename",
                  sourceRef: { rootRef: target.at.rootRef, path: dialog.entry.path },
                  newName,
                },
              ],
              target,
            ).then((renamed) => (renamed ? closeDialog() : undefined))
          }
        />
      ) : dialog !== undefined ? (
        <NameDialog
          {...confirm}
          title={dialog.kind === "createFolder" ? copy.newFolder : copy.newFile}
          initialName=""
          onSubmit={(newName) =>
            void run(
              dialog.kind === "createFolder" ? copy.newFolder : copy.newFile,
              [
                {
                  operation: dialog.kind,
                  sourceRef: { rootRef: target.at.rootRef, path: target.at.path },
                  newName,
                },
              ],
              target,
            ).then((created) => (created ? closeDialog() : undefined))
          }
        />
      ) : null}
    </div>
  );
}
