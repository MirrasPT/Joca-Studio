import {
  EnvironmentId,
  type JocaFileEntry,
  type JocaFilesChangeInput,
  JocaFilesError,
  type JocaFilesListInput,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { describe, expect, it, vi } from "vite-plus/test";

import { EnvironmentRpcUnavailableError } from "../../rpc/client.ts";
import {
  buildThumbnailCacheKey,
  canGoBack,
  canGoForward,
  canGoUp,
  ClientThumbnailCache,
  createInitialExplorerState,
  currentExplorerLocation,
  formatJocaFileSize,
  jocaFileChatReference,
  type JocaFiles,
  jocaFilesChangesErrorText,
  jocaFilesCopy,
  jocaFilesErrorText,
  jocaFilesFailure,
  joinJocaFilesPath,
  navigateBack,
  navigateForward,
  navigateToLocation,
  navigateUp,
  readJocaFolder,
  runJocaFileChanges,
  toggleSort,
} from "./index.ts";

describe("joca-ficheiros explorerState", () => {
  const envA = EnvironmentId.make("env-a");
  const root = { kind: "project" as const, cwd: "C:\\Users\\dev\\proj" };

  it("tracks back, forward, and up navigation history cleanly", () => {
    let state = createInitialExplorerState({ environmentId: envA, rootRef: root, path: "" });
    expect(canGoBack(state)).toBe(false);
    expect(canGoForward(state)).toBe(false);
    expect(canGoUp(state)).toBe(false);

    state = navigateToLocation(state, { environmentId: envA, rootRef: root, path: "src" });
    state = navigateToLocation(state, {
      environmentId: envA,
      rootRef: root,
      path: "src/components",
    });
    expect(canGoBack(state)).toBe(true);
    expect(canGoForward(state)).toBe(false);
    expect(canGoUp(state)).toBe(true);
    expect(currentExplorerLocation(state).path).toBe("src/components");

    state = navigateBack(state);
    expect(currentExplorerLocation(state).path).toBe("src");
    expect(canGoForward(state)).toBe(true);

    state = navigateForward(state);
    expect(currentExplorerLocation(state).path).toBe("src/components");

    state = navigateUp(state);
    expect(currentExplorerLocation(state).path).toBe("src");

    state = navigateUp(state);
    expect(currentExplorerLocation(state).path).toBe("");
    expect(canGoUp(state)).toBe(false);
  });

  it("toggles sort order and resets direction for size/date", () => {
    let state = createInitialExplorerState({ environmentId: envA, rootRef: root, path: "" });
    expect(state.sortBy).toBe("name");
    expect(state.sortDir).toBe("asc");

    state = toggleSort(state, "name");
    expect(state.sortDir).toBe("desc");

    state = toggleSort(state, "size");
    expect(state.sortBy).toBe("size");
    expect(state.sortDir).toBe("desc");

    state = toggleSort(state, "size");
    expect(state.sortDir).toBe("asc");
  });

  it("never writes another machine's path as a local file link", () => {
    const copy = jocaFilesCopy("en");
    const local = jocaFileChatReference({
      resourceRef: { rootRef: root, path: "docs/readme.md" },
      displayPath: "C:\\Users\\dev\\proj\\docs\\readme.md",
      otherMachine: null,
      copy,
    });
    expect(local).toContain("](docs/readme.md)");

    const remote = jocaFileChatReference({
      resourceRef: { rootRef: { kind: "host", rootId: "place:desktop" }, path: "photo.png" },
      displayPath: "/home/dev/Desktop/photo.png",
      otherMachine: "Studio",
      copy,
    });
    expect(remote).toBe("/home/dev/Desktop/photo.png (on Studio)");
  });

  it("enforces bounded LRU thumbnail cache and revokes evicted URLs", async () => {
    const revoked: string[] = [];
    const cache = new ClientThumbnailCache({
      maxEntries: 2,
      maxBytes: 100,
      onRevoke: (url) => revoked.push(url),
    });

    cache.set("a", { url: "blob:a", byteLength: 40, revokeOnEvict: true });
    cache.set("b", { url: "blob:b", byteLength: 40, revokeOnEvict: true });
    expect(cache.get("a")?.url).toBe("blob:a");
    cache.set("c", { url: "blob:c", byteLength: 40, revokeOnEvict: true });

    expect(cache.size).toBe(2);
    expect(revoked).toEqual(["blob:b"]);

    const loader = vi.fn(async () => ({ url: "blob:d", byteLength: 30, revokeOnEvict: true }));
    const [r1, r2] = await Promise.all([
      cache.getOrLoad("d", loader),
      cache.getOrLoad("d", loader),
    ]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(r1?.url).toBe("blob:d");
    expect(r2?.url).toBe("blob:d");

    const key1 = buildThumbnailCacheKey({
      environmentId: "e",
      rootKey: "r",
      path: "a.png",
      modifiedAtMs: 100,
      sizeBytes: 10,
      maxSize: 192,
    });
    const key2 = buildThumbnailCacheKey({
      environmentId: "e",
      rootKey: "r",
      path: "a.png",
      modifiedAtMs: 200,
      sizeBytes: 10,
      maxSize: 192,
    });
    expect(key1).not.toBe(key2);
  });

  it("translates every phrase and fills in names literally", () => {
    const english = jocaFilesCopy("en");
    const portuguese = jocaFilesCopy("pt-PT");
    const same = Object.entries(english).filter(
      ([key, text]) => typeof text === "string" && portuguese[key as "files"] === text,
    );
    expect(same).toEqual([]);
    expect(portuguese.trashOne("$& {0}.txt")).toContain("$& {0}.txt");
    expect(portuguese.trashMany(3)).not.toBe(english.trashMany(3));
    expect(formatJocaFileSize(2048, "en")).toBe("2 KB");
  });

  it("stops a batch when the connection drops, and says how much was left", async () => {
    const dropped = jocaFilesFailure(
      Cause.fail(new EnvironmentRpcUnavailableError({ environmentId: envA, message: "gone" })),
    );
    const change = vi.fn(async ({ sourceRef }: JocaFilesChangeInput) => {
      if (sourceRef.path === "locked.txt") {
        throw new JocaFilesError({ reason: "io", operation: "trash", detail: "" });
      }
      if (sourceRef.path === "c.txt") throw dropped;
      return {} as never;
    });
    const trash = (path: string): JocaFilesChangeInput => ({
      operation: "trash",
      requestId: path,
      rootRef: root,
      sourceRef: { rootRef: root, path },
      confirm: true,
    });
    const files = { change } as unknown as JocaFiles;
    const copy = jocaFilesCopy("pt-PT");

    const lost = await runJocaFileChanges(files, ["a.txt", "c.txt", "d.txt", "e.txt"].map(trash));
    expect(change).toHaveBeenCalledTimes(2);
    expect(lost).toMatchObject({ done: 1, pending: 3 });
    expect(jocaFilesChangesErrorText(lost, 4, copy)).toContain("Ficaram por fazer 3 de 4 itens");

    // One item that fails is not a reason to leave the others.
    const refused = await runJocaFileChanges(files, ["locked.txt", "a.txt"].map(trash));
    expect(refused).toMatchObject({ done: 1, pending: 0 });
    expect(jocaFilesChangesErrorText(refused, 2, copy)).toBe(copy.io);
  });

  it("joins a name to a folder, also when the folder's name has a backslash", () => {
    expect(joinJocaFilesPath("/home/dev/a\\b", "c.txt")).toBe("/home/dev/a\\b/c.txt");
    expect(joinJocaFilesPath("C:\\Users\\dev", "c.txt")).toBe("C:\\Users\\dev\\c.txt");
  });

  it("asks for an update when the machine does not know the files requests", () => {
    const copy = jocaFilesCopy("pt-PT");
    for (const defect of [
      "Unknown request tag: joca.filesList",
      new Error("Unknown request tag"),
    ]) {
      expect(jocaFilesErrorText(jocaFilesFailure(Cause.die(defect)), copy)).toBe(copy.outdated);
    }
    expect(jocaFilesErrorText(jocaFilesFailure(Cause.die("boom")), copy)).toBe(copy.unknownError);
    const half = new JocaFilesError({
      reason: "source-incomplete",
      operation: "move",
      detail: "Half removed.",
      kept: { original: "album", copy: "D:/album" },
    });
    expect(jocaFilesErrorText(half, copy)).toBe(copy.sourceIncomplete("D:/album"));
  });

  it("keeps the order of the first page when the folder was too large to sort", async () => {
    const asked: JocaFilesListInput[] = [];
    const listDirectory = vi.fn(async (input: JocaFilesListInput) => {
      asked.push(input);
      const path = `file-${asked.length}`;
      return {
        entries: [{ path, name: path } as JocaFileEntry],
        hasMore: true,
        ...(input.sortBy === "modifiedAt" ? { sortedBy: "name" } : {}),
      } as never;
    });
    const files = { listDirectory } as unknown as JocaFiles;
    const request = {
      location: { environmentId: envA, rootRef: root, path: "" },
      sortBy: "modifiedAt",
      sortDir: "desc",
      filter: "",
      includeHidden: false,
      revision: "0",
    } as const;
    const first = await readJocaFolder(files, request);
    const second = await readJocaFolder(files, request, first);
    const third = await readJocaFolder(files, request, second);
    expect(asked.map(({ sortBy, sortDir }) => `${sortBy} ${sortDir}`)).toEqual([
      "modifiedAt desc",
      "name asc",
      "name asc",
    ]);
    expect(third.listing.sortedBy).toBe("name");
  });

  it("stops loading a thumbnail only when nobody waits for it", async () => {
    const cache = new ClientThumbnailCache();
    let loading: AbortSignal | undefined;
    const loader = (signal: AbortSignal) => {
      loading = signal;
      return new Promise<null>((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      );
    };
    const first = new AbortController();
    const second = new AbortController();
    const loads = [
      cache.getOrLoad("a", loader, first.signal),
      cache.getOrLoad("a", loader, second.signal),
    ].map((load) => load.catch(() => "stopped"));
    first.abort();
    expect(loading?.aborted).toBe(false);
    second.abort();
    expect(await Promise.all(loads)).toEqual(["stopped", "stopped"]);
    // The next one to ask starts again.
    const again = await cache.getOrLoad("a", async () => ({ url: "blob:a", byteLength: 1 }));
    expect(again?.url).toBe("blob:a");
  });
});
