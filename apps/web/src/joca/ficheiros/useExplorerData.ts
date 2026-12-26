import {
  type JocaExplorerState,
  type JocaFiles,
  type JocaFolderPage,
  type JocaFolderRequest,
  currentExplorerLocation,
  locationsEqual,
  readJocaFolder,
} from "@t3tools/client-runtime/state/joca-ficheiros";
import type { EnvironmentId, JocaFileRootInfo } from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";

/** The current folder. Entries of another folder are never returned while this one loads. */
export function useFolder(files: JocaFiles, state: JocaExplorerState, revision: string) {
  const location = currentExplorerLocation(state);
  const { sortBy, sortDir, filter, includeHidden } = state;
  const enabled = state.viewMode !== "tree";
  const request: JocaFolderRequest = {
    location,
    sortBy,
    sortDir,
    filter,
    includeHidden,
    revision,
  };
  // Compared by value: a new object with the same contents must not read the folder again.
  const key = JSON.stringify(request);
  // The read of the next page, which belongs to the folder on screen when it was asked for.
  const loadingMore = useRef<JocaFolderPage | null>(null);
  const [page, setPage] = useState<{ readonly key: string; readonly page: JocaFolderPage } | null>(
    null,
  );
  const [failure, setFailure] = useState<{
    readonly key: string;
    readonly cause: unknown;
    /** The first pages arrived and only a later one failed. */
    readonly more: boolean;
  } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the folder from the machine's disk
  useEffect(() => {
    if (!enabled) return;
    const reading = new AbortController();
    const { signal } = reading;
    readJocaFolder(files, JSON.parse(key) as JocaFolderRequest, undefined, signal).then(
      (next) => {
        if (!signal.aborted) setPage({ key, page: next });
      },
      (cause: unknown) => {
        if (!signal.aborted) setFailure({ key, cause, more: false });
      },
    );
    return () => reading.abort();
  }, [enabled, files, key]);

  const current =
    page !== null && locationsEqual(page.page.request.location, location) ? page : null;
  const failed = failure?.key === key ? failure : null;
  const loadMore = () => {
    if (current?.key !== key || !current.page.listing.hasMore) return;
    const shownPage = current.page;
    if (loadingMore.current === shownPage) return;
    loadingMore.current = shownPage;
    setFailure(null);
    readJocaFolder(files, request, shownPage)
      .then(
        (next) => {
          // The folder may have changed or been read again meanwhile.
          setPage((shown) => (shown === current ? { key, page: next } : shown));
        },
        (cause: unknown) => {
          setFailure({ key, cause, more: true });
        },
      )
      .finally(() => {
        if (loadingMore.current === shownPage) loadingMore.current = null;
      });
  };
  return {
    listing: current?.page.listing ?? null,
    entries: failed?.more === false ? [] : (current?.page.entries ?? []),
    failure: failed?.more === false ? failed : null,
    moreFailure: failed?.more === true ? failed : null,
    isPending: enabled && failed === null && current?.key !== key,
    loadMore,
  };
}

export function useRoots(input: {
  readonly files: JocaFiles;
  readonly environmentId: EnvironmentId;
  /** Null on a machine other than the project's. */
  readonly projectCwd: string | null;
  readonly projectLabel: string;
}) {
  const { files, environmentId, projectCwd, projectLabel } = input;
  const [found, setFound] = useState<{
    readonly environmentId: EnvironmentId;
    readonly roots: ReadonlyArray<JocaFileRootInfo>;
  } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the machine which folders and drives it has
  useEffect(() => {
    let cancelled = false;
    const label = projectLabel.trim().slice(0, 128);
    files
      .listRoots({
        ...(projectCwd === null ? {} : { projectCwd }),
        ...(label === "" ? {} : { projectLabel: label }),
      })
      .then(
        ({ roots }) => {
          if (!cancelled) setFound({ environmentId, roots });
        },
        // The folder itself reports what failed.
        () => undefined,
      );
    return () => {
      cancelled = true;
    };
  }, [environmentId, files, projectCwd, projectLabel]);

  const roots = found?.environmentId === environmentId ? found.roots : [];
  /** The answer may arrive after the person moved to another machine with the same folder. */
  const replaceRoot = (from: EnvironmentId, root: JocaFileRootInfo) =>
    setFound((current) =>
      current?.environmentId !== from
        ? current
        : { ...current, roots: current.roots.map((item) => (item.id === root.id ? root : item)) },
    );
  return { roots, replaceRoot };
}
