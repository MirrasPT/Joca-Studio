import type { PreviewSessionSnapshot, ScopedThreadRef } from "@t3tools/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import type { OpenPreviewMutation } from "~/browser/openFileInPreview";
import { closePreviewSession } from "~/components/preview/closePreviewSession";
import { previewNavStatus, readThreadPreviewState } from "~/previewStateStore";
import { rightPanelHostRef } from "~/rightPanelStore";

type ClosePreview = Parameters<typeof closePreviewSession>[0]["closePreview"];

export const fileTabKey = (
  threadRef: ScopedThreadRef,
  file: { readonly id: string; readonly fullPage?: boolean },
): string => {
  const { environmentId, threadId } = rightPanelHostRef(threadRef);
  return JSON.stringify([environmentId, threadId, file.id, file.fullPage === true]);
};

const opening = new Map<string, Promise<unknown>>();

/** Clicks on a file that is still opening wait for that same tab. */
export function openOnce<T>(key: string, open: () => Promise<T>): Promise<T> {
  const running = opening.get(key) as Promise<T> | undefined;
  if (running) return running;
  const started = open().finally(() => opening.delete(key));
  opening.set(key, started);
  return started;
}

interface FileTab {
  readonly tabId: string;
  readonly pathname: string;
  readonly revision: string | undefined;
  readonly openedAt: number;
}

/** Signed addresses last an hour. After that a tab that was reloaded shows "Not Found". */
const REUSE_TAB_MS = 55 * 60_000;

const fileTabs = new Map<string, FileTab>();

const pathnameOf = (url: string): string => (URL.canParse(url) ? new URL(url).pathname : url);

/** The file's tab, unless it was closed or the person went to another page in it. */
function openTabOf(threadRef: ScopedThreadRef, key: string) {
  const tab = fileTabs.get(key);
  if (!tab) return null;
  const { sessions, desktopByTabId, closingTabIds } = readThreadPreviewState(
    rightPanelHostRef(threadRef),
  );
  const snapshot = sessions[tab.tabId];
  if (!snapshot || closingTabIds.has(tab.tabId)) return null;
  const nav = previewNavStatus(snapshot, desktopByTabId[tab.tabId] ?? null);
  return "url" in nav && pathnameOf(nav.url) === tab.pathname ? { ...tab, snapshot } : null;
}

/**
 * Keeps one tab per file. The same file, unchanged, comes back to the tab it is in; a changed one
 * opens again and its old tab closes.
 */
export function openPreviewInFileTab<E>(input: {
  readonly key: string;
  readonly threadRef: ScopedThreadRef;
  /** Read when the tab opens, once the server has said which revision it serves. */
  readonly revision: () => string | undefined;
  readonly openPreview: OpenPreviewMutation<E>;
  readonly closePreview: ClosePreview;
}): OpenPreviewMutation<E> {
  return async (request) => {
    const previous = openTabOf(input.threadRef, input.key);
    const revision = input.revision();
    if (
      previous !== null &&
      revision !== undefined &&
      previous.revision === revision &&
      previous.snapshot.navStatus._tag !== "LoadFailed" &&
      Date.now() - previous.openedAt < REUSE_TAB_MS
    ) {
      return AsyncResult.success<PreviewSessionSnapshot, E>(previous.snapshot);
    }
    const result = await input.openPreview(request);
    if (result._tag === "Success") {
      fileTabs.set(input.key, {
        tabId: result.value.tabId,
        pathname: pathnameOf(request.input.url ?? ""),
        revision,
        openedAt: Date.now(),
      });
      if (previous !== null && previous.tabId !== result.value.tabId) {
        void closePreviewSession({
          closePreview: input.closePreview,
          snapshot: previous.snapshot,
          tabId: previous.tabId,
          threadRef: rightPanelHostRef(input.threadRef),
        });
      }
    }
    return result;
  };
}
