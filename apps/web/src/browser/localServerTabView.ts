// JOCA: D-PREVIEW — another environment's localhost tab shows on this computer by default.
// The agent keeps its server tab; this computer only adds its own webview of the same page.
import type {
  PreviewNavStatus,
  PreviewRuntime,
  PreviewSessionSnapshot,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { isLoopbackHost } from "@t3tools/shared/preview";
import { create } from "zustand";

/** Why a tab that could show on this computer shows the environment's stream instead. */
export type ServerTabStreamedReason = "chosen" | "failed";

/** A local webview that never reports its first state is given up on after this long. */
export const LOCAL_SERVER_TAB_START_TIMEOUT_MS = 15_000;

const originOf = (url: string): string | null => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

/**
 * The page this computer loads for a tab another environment's server renders, or null to keep
 * that server's stream. `moveTarget` is `alternatePreviewRuntime`, so "desktop" already means a
 * server tab of another environment whose localhost this computer reaches.
 */
export function localServerTabPageUrl(
  moveTarget: PreviewRuntime | null,
  snapshot: Pick<PreviewSessionSnapshot, "runtime" | "navStatus"> | null,
  streamed: boolean,
): string | null {
  if (streamed || moveTarget !== "desktop" || snapshot?.runtime !== "server") return null;
  const status = snapshot.navStatus;
  if (status._tag !== "Loading" && status._tag !== "Success") return null;
  try {
    return isLoopbackHost(new URL(status.url).hostname) ? status.url : null;
  } catch {
    return null;
  }
}

/** Whether the local view failed to reach the page's own server, so the stream should take over. */
export function localServerTabUnreachable(
  pageUrl: string,
  status: PreviewNavStatus | undefined,
): boolean {
  if (status?._tag !== "LoadFailed") return false;
  const origin = originOf(pageUrl);
  return origin !== null && originOf(status.url) === origin;
}

export function localServerTabRuntimeId(serverRuntimeTabId: string): string {
  return `${serverRuntimeTabId}:local`;
}

export interface LocalServerTabView {
  readonly threadRef: ScopedThreadRef;
  readonly tabId: string;
  readonly url: string;
}

interface LocalServerTabViewState {
  /** Keyed by the server tab's runtime id. */
  readonly streamedByTabId: Readonly<Record<string, ServerTabStreamedReason>>;
  /** Keyed by the local webview's runtime id; ElectronBrowserHost renders each one. */
  readonly viewsByRuntimeTabId: Readonly<Record<string, LocalServerTabView>>;
}

export const useLocalServerTabViewStore = create<LocalServerTabViewState>()(() => ({
  streamedByTabId: {},
  viewsByRuntimeTabId: {},
}));

export function setServerTabStreamed(
  serverRuntimeTabId: string,
  reason: ServerTabStreamedReason | null,
): void {
  useLocalServerTabViewStore.setState((state) => {
    const { [serverRuntimeTabId]: _previous, ...rest } = state.streamedByTabId;
    return { streamedByTabId: reason === null ? rest : { ...rest, [serverRuntimeTabId]: reason } };
  });
}

/** Mounts the local webview until the returned release runs. */
export function showLocalServerTabView(runtimeTabId: string, view: LocalServerTabView): () => void {
  useLocalServerTabViewStore.setState((state) => ({
    viewsByRuntimeTabId: { ...state.viewsByRuntimeTabId, [runtimeTabId]: view },
  }));
  return () =>
    useLocalServerTabViewStore.setState((state) => {
      if (state.viewsByRuntimeTabId[runtimeTabId] !== view) return state;
      const { [runtimeTabId]: _released, ...viewsByRuntimeTabId } = state.viewsByRuntimeTabId;
      return { viewsByRuntimeTabId };
    });
}
