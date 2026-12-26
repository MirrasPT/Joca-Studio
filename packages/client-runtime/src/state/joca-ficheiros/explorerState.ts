import type {
  EnvironmentId,
  JocaFileResourceRef,
  JocaFileRootRef,
  JocaFilesSortBy,
  JocaFilesSortDir,
  JocaFilesViewMode,
} from "@t3tools/contracts";

export interface JocaExplorerLocation {
  readonly environmentId: EnvironmentId;
  readonly rootRef: JocaFileRootRef;
  readonly path: string;
}

export interface JocaExplorerClipboard {
  readonly mode: "copy" | "cut";
  readonly environmentId: EnvironmentId;
  readonly items: ReadonlyArray<JocaFileResourceRef>;
}

export interface JocaExplorerState {
  readonly history: ReadonlyArray<JocaExplorerLocation>;
  readonly historyIndex: number;
  readonly viewMode: JocaFilesViewMode;
  readonly sortBy: JocaFilesSortBy;
  readonly sortDir: JocaFilesSortDir;
  readonly filter: string;
  readonly includeHidden: boolean;
  readonly selectedPaths: ReadonlyArray<string>;
  readonly clipboard: JocaExplorerClipboard | null;
}

const MAX_HISTORY_ENTRIES = 100;

export function rootRefKey(rootRef: JocaFileRootRef): string {
  switch (rootRef.kind) {
    case "project":
      return `project:${rootRef.cwd}`;
    case "host":
      return `host:${rootRef.rootId}`;
    case "virtual":
      return `virtual:${rootRef.assistantId ?? "default"}`;
  }
}

export function locationsEqual(left: JocaExplorerLocation, right: JocaExplorerLocation): boolean {
  return (
    left.environmentId === right.environmentId &&
    rootRefKey(left.rootRef) === rootRefKey(right.rootRef) &&
    left.path === right.path
  );
}

export function createInitialExplorerState(
  initial: JocaExplorerLocation,
  options?: {
    readonly viewMode?: JocaFilesViewMode;
    readonly sortBy?: JocaFilesSortBy;
    readonly sortDir?: JocaFilesSortDir;
  },
): JocaExplorerState {
  return {
    history: [initial],
    historyIndex: 0,
    viewMode: options?.viewMode ?? "list",
    sortBy: options?.sortBy ?? "name",
    sortDir: options?.sortDir ?? "asc",
    filter: "",
    includeHidden: false,
    selectedPaths: [],
    clipboard: null,
  };
}

export function currentExplorerLocation(state: JocaExplorerState): JocaExplorerLocation {
  return state.history[state.historyIndex] ?? state.history[0]!;
}

export function canGoBack(state: JocaExplorerState): boolean {
  return state.historyIndex > 0;
}

export function canGoForward(state: JocaExplorerState): boolean {
  return state.historyIndex < state.history.length - 1;
}

function parentRelativePath(relativePath: string): string | null {
  const cleaned = relativePath.replace(/^\/+|\/+$/g, "");
  if (cleaned === "") return null;
  const slash = cleaned.lastIndexOf("/");
  return slash === -1 ? "" : cleaned.slice(0, slash);
}

export function canGoUp(state: JocaExplorerState): boolean {
  return parentRelativePath(currentExplorerLocation(state).path) !== null;
}

export function navigateToLocation(
  state: JocaExplorerState,
  target: JocaExplorerLocation,
): JocaExplorerState {
  const current = currentExplorerLocation(state);
  if (locationsEqual(current, target)) {
    return state;
  }
  const nextHistory = [...state.history.slice(0, state.historyIndex + 1), target];
  const trimmed =
    nextHistory.length > MAX_HISTORY_ENTRIES
      ? nextHistory.slice(nextHistory.length - MAX_HISTORY_ENTRIES)
      : nextHistory;
  return {
    ...state,
    history: trimmed,
    historyIndex: trimmed.length - 1,
    filter: "",
    selectedPaths: [],
  };
}

export function navigateBack(state: JocaExplorerState): JocaExplorerState {
  if (!canGoBack(state)) return state;
  return {
    ...state,
    historyIndex: state.historyIndex - 1,
    filter: "",
    selectedPaths: [],
  };
}

export function navigateForward(state: JocaExplorerState): JocaExplorerState {
  if (!canGoForward(state)) return state;
  return {
    ...state,
    historyIndex: state.historyIndex + 1,
    filter: "",
    selectedPaths: [],
  };
}

export function navigateUp(state: JocaExplorerState): JocaExplorerState {
  const current = currentExplorerLocation(state);
  const parent = parentRelativePath(current.path);
  if (parent === null) return state;
  return navigateToLocation(state, { ...current, path: parent });
}

export function toggleSort(state: JocaExplorerState, sortBy: JocaFilesSortBy): JocaExplorerState {
  if (state.sortBy === sortBy) {
    return { ...state, sortDir: state.sortDir === "asc" ? "desc" : "asc" };
  }
  return {
    ...state,
    sortBy,
    sortDir: sortBy === "modifiedAt" || sortBy === "size" ? "desc" : "asc",
  };
}

export function setSelection(
  state: JocaExplorerState,
  paths: ReadonlyArray<string>,
): JocaExplorerState {
  return { ...state, selectedPaths: [...new Set(paths)] };
}

export function toggleSelectionItem(state: JocaExplorerState, path: string): JocaExplorerState {
  const has = state.selectedPaths.includes(path);
  return {
    ...state,
    selectedPaths: has
      ? state.selectedPaths.filter((item) => item !== path)
      : [...state.selectedPaths, path],
  };
}

export function setClipboard(
  state: JocaExplorerState,
  clipboard: JocaExplorerClipboard | null,
): JocaExplorerState {
  return { ...state, clipboard };
}
