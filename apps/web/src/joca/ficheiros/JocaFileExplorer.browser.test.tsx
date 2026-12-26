import type { JocaFiles } from "@t3tools/client-runtime/state/joca-ficheiros";
import {
  EnvironmentId,
  type JocaFileEntry,
  type JocaFileRootInfo,
  type JocaFilesChangeInput,
  JocaFilesError,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { COMPOSER_MENTION_DRAG_TYPE } from "~/components/chat/composerMentionDrag";
import { toastManager } from "~/components/ui/toast";
import { render } from "../../../test/render";
import { JocaFileExplorer } from "./JocaFileExplorer";

const PROJECT = { kind: "project", cwd: "/home/dev/project" } as const;
const DOCUMENTS = { kind: "host", rootId: "place:documents" } as const;

const entry = (path: string, kind: "file" | "directory" = "file"): JocaFileEntry => ({
  name: path.split("/").at(-1)!,
  path,
  kind,
  sizeBytes: kind === "file" ? 10 : null,
  modifiedAtMs: 0,
  extension: "",
  thumbnailKind: "none",
  hidden: false,
});
const root = (info: Partial<JocaFileRootInfo>): JocaFileRootInfo => ({
  id: "project",
  kind: "project",
  rootRef: PROJECT,
  label: "project",
  displayPath: PROJECT.cwd,
  authorized: true,
  available: true,
  readOnly: false,
  ...info,
});

function makeDisk() {
  let documentsAllowed = false;
  const change = vi.fn<(input: JocaFilesChangeInput) => void>();
  const listDirectory = vi.fn<JocaFiles["listDirectory"]>(
    async ({ rootRef, path, offset = 0, limit = 200 }) => {
      if (rootRef.kind === "host" && !documentsAllowed) {
        throw new JocaFilesError({ reason: "unauthorized-root", operation: "list", detail: "" });
      }
      const all =
        path === "many"
          ? Array.from({ length: 10_000 }, (_, index) => entry(`many/file-${index}.txt`))
          : path === "docs"
            ? [entry("docs/guide.md")]
            : [entry("docs", "directory"), entry("many", "directory"), entry("a b.txt")];
      return {
        rootRef,
        rootLabel: "project",
        path,
        displayPath: path === "" ? PROJECT.cwd : `${PROJECT.cwd}/${path}`,
        parentPath: null,
        breadcrumbs: [
          { label: "project", path: "" },
          ...(path === "" ? [] : [{ label: path, path }]),
        ],
        entries: all.slice(offset, offset + limit),
        totalCount: all.length,
        offset,
        limit,
        hasMore: offset + limit < all.length,
        observedAtMs: 0,
      };
    },
  );
  const documents = () => documentsRoot(documentsAllowed);
  const files: JocaFiles = {
    listRoots: async () => ({ platform: "linux", roots: [root({}), documents()], observedAtMs: 0 }),
    authorizeRoot: async () => {
      documentsAllowed = true;
      return { root: documents(), observedAtMs: 0 };
    },
    listDirectory,
    change: async (input) => {
      change(input);
      return {
        operation: input.operation,
        requestId: input.requestId,
        sourcePath: input.sourceRef.path,
        destinationPath: null,
        observedAtMs: 0,
      };
    },
    getThumbnail: async () => ({
      kind: "unsupported",
      modifiedAtMs: null,
      sizeBytes: null,
      cacheHit: false,
    }),
  };
  return { change, files, listDirectory };
}

let machine = 0;
const show = (files: JocaFiles, onOpenFile = vi.fn(), onRefresh = vi.fn()) =>
  render(
    <div style={{ display: "flex", width: 800, height: 500 }}>
      <JocaFileExplorer
        environmentId={EnvironmentId.make(`env-explorer-${machine++}`)}
        cwd={PROJECT.cwd}
        projectName="project"
        hostFolder={false}
        filesFor={() => files}
        revision={null}
        mediaResource={(path) => ({
          _tag: "media-file",
          threadId: ThreadId.make("thread-explorer"),
          path,
        })}
        onOpenFile={onOpenFile}
        onRefresh={onRefresh}
        tree={<p>project tree</p>}
      />
    </div>,
  );
const item = (name: string) => page.getByRole("option", { name: new RegExp(`^${name}`) });
const press = (name: string) => userEvent.click(page.getByRole("button", { name }));

const documentsRoot = (authorized: boolean) =>
  root({
    id: DOCUMENTS.rootId,
    kind: "place",
    placeId: "documents",
    rootRef: DOCUMENTS,
    displayPath: "/home/dev/Documents",
    authorized,
  });

describe("JocaFileExplorer", () => {
  it("pastes once, and keeps what was cut meanwhile", async () => {
    const { change, files } = makeDisk();
    const waiting: Array<() => void> = [];
    await using _screen = await show({
      ...files,
      change: async (input) => {
        await new Promise<void>((resolve) => waiting.push(resolve));
        return files.change(input);
      },
    });
    await userEvent.click(item("a b.txt"));
    await userEvent.keyboard("{Control>}x{/Control}");
    await userEvent.keyboard("{Control>}v{/Control}{Control>}v{/Control}");
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    await userEvent.click(item("docs"));
    await userEvent.keyboard("{Control>}x{/Control}");
    waiting[0]!();
    await vi.waitFor(() => expect(change).toHaveBeenCalledTimes(1));

    await vi.waitFor(async () => {
      await userEvent.keyboard("{Control>}v{/Control}");
      expect(waiting).toHaveLength(2);
    });
    waiting[1]!();
    await vi.waitFor(() =>
      expect(change.mock.calls.map(([input]) => input.sourceRef.path)).toEqual(["a b.txt", "docs"]),
    );
  });

  it("drops an item on the folder of the same name in another place", async () => {
    const { change, files } = makeDisk();
    await files.authorizeRoot({ rootId: DOCUMENTS.rootId, authorized: true });
    await using _screen = await show(files);
    await expect.element(item("docs")).toBeVisible();
    const dataTransfer = new DataTransfer();
    const drag = (type: string) =>
      item("docs")
        .element()
        .dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
    drag("dragstart");
    await press("Documents");
    await vi.waitFor(() => expect(page.getByRole("option").elements()).toHaveLength(3));
    await expect.element(page.getByText("3 of 3 items")).toBeVisible();
    drag("drop");
    await vi.waitFor(() => expect(change).toHaveBeenCalledTimes(1));
    expect(change.mock.calls[0]![0]).toMatchObject({
      sourceRef: { rootRef: PROJECT, path: "docs" },
      destinationRef: { rootRef: DOCUMENTS, path: "docs" },
    });
  });

  it("shows the app's own data closed, and says when a folder is too large to sort", async () => {
    const { files } = makeDisk();
    await using _screen = await show({
      ...files,
      listDirectory: async (input) => ({
        ...(await files.listDirectory(input)),
        entries: [{ ...entry("app", "directory"), appData: true }],
        ...(input.sortBy === "modifiedAt" ? { sortedBy: "name" as const } : {}),
      }),
    });
    await expect.element(item("app")).toMatchTextContent("This is Joca Studio's own data.");
    await userEvent.dblClick(item("app"));
    await expect.element(item("app")).toBeVisible();

    const notice = page.getByText("This folder has too many files to sort by date.");
    await expect.element(notice).not.toBeInTheDocument();
    await press("Date modified");
    await expect.element(notice).toBeVisible();
  });

  it("keeps the files on screen when the next page fails, and tries again", async () => {
    const { files } = makeDisk();
    let broken = true;
    await using _screen = await show({
      ...files,
      listDirectory: async (input, signal) => {
        if ((input.offset ?? 0) > 0 && broken) {
          throw new JocaFilesError({ reason: "timeout", operation: "list", detail: "" });
        }
        return files.listDirectory(input, signal);
      },
    });
    await userEvent.dblClick(item("many"));
    await press("Load more");
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("The computer took too long to answer.");
    await expect.element(item("file-0.txt")).toBeVisible();
    broken = false;
    await press("Try again");
    await expect.element(page.getByText("400 of 10000 items")).toBeVisible();
  });

  it("opens a file with one click, a folder with two, and goes back with the keyboard", async () => {
    const onOpenFile = vi.fn();
    const { files, listDirectory } = makeDisk();
    await using _screen = await show(files, onOpenFile);
    await userEvent.click(item("a b.txt"));
    expect(onOpenFile).toHaveBeenCalledWith("a b.txt", "preview");

    await userEvent.dblClick(item("docs"));
    await expect.element(item("guide.md")).toBeVisible();
    await userEvent.click(item("guide.md"));
    await userEvent.keyboard("{Alt>}{ArrowLeft}{/Alt}");
    await expect.element(item("a b.txt")).toBeVisible();
    // One read for each visit: a listing that arrives must not ask for itself again.
    expect(listDirectory).toHaveBeenCalledTimes(3);
  });

  it("refreshing reads the folder again and reloads the open file", async () => {
    const onRefresh = vi.fn();
    const { files, listDirectory } = makeDisk();
    await using _screen = await show(files, vi.fn(), onRefresh);
    await expect.element(item("docs")).toBeVisible();
    await press("Refresh files");
    await vi.waitFor(() => expect(listDirectory).toHaveBeenCalledTimes(2));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("moves to the Recycle Bin only after the question is answered", async () => {
    const { change, files } = makeDisk();
    await using _screen = await show(files);
    await userEvent.click(item("a b.txt"));
    await userEvent.keyboard("{Delete}");
    const dialog = page.getByRole("alertdialog");
    await press("Cancel");
    await expect.element(dialog).not.toBeInTheDocument();
    expect(change).not.toHaveBeenCalled();

    await userEvent.click(item("a b.txt"));
    await userEvent.keyboard("{Delete}");
    await press("Move to Recycle Bin");
    await expect.element(dialog).not.toBeInTheDocument();
    expect(change.mock.calls.map(([input]) => [input.operation, input.sourceRef.path])).toEqual([
      ["trash", "a b.txt"],
    ]);
  });

  it("asks before opening a folder outside the project", async () => {
    const { files, listDirectory } = makeDisk();
    await using _screen = await show(files);
    await press("Documents");
    expect(listDirectory.mock.calls.some(([input]) => input.rootRef.kind === "host")).toBe(false);
    await press("Allow access");
    await vi.waitFor(() => expect(listDirectory.mock.calls.at(-1)?.[0].rootRef).toEqual(DOCUMENTS));
  });

  it("carries a dragged file to the chat and moves it when dropped on a folder", async () => {
    const { change, files } = makeDisk();
    await using _screen = await show(files);
    await expect.element(item("docs")).toBeVisible();
    const dataTransfer = new DataTransfer();
    const drag = (type: string, name: string) =>
      item(name)
        .element()
        .dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
    drag("dragstart", "a b.txt");
    expect(dataTransfer.getData(COMPOSER_MENTION_DRAG_TYPE)).toContain("a b.txt");
    drag("drop", "docs");
    await vi.waitFor(() => expect(change).toHaveBeenCalledTimes(1));
    expect(change.mock.calls[0]![0]).toMatchObject({
      operation: "move",
      sourceRef: { path: "a b.txt" },
      destinationRef: { path: "docs" },
      conflictPolicy: "fail",
    });
  });

  it("moves nothing when a drop did not start in this list", async () => {
    const { change, files } = makeDisk();
    await using _screen = await show(files);
    await expect.element(item("docs")).toBeVisible();
    const drag = (type: string, name: string, dataTransfer: DataTransfer) =>
      item(name)
        .element()
        .dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
    const fromDesktop = new DataTransfer();
    fromDesktop.items.add(new File(["x"], "from-desktop.png"));
    const notice = vi.spyOn(toastManager, "add").mockReturnValue("");
    onTestFinished(() => notice.mockRestore());

    // Dropped on the chat or cancelled: with the end reported, and without it.
    for (const ends of [true, false]) {
      const abandoned = new DataTransfer();
      drag("dragstart", "a b.txt", abandoned);
      if (ends) {
        drag("dragend", "a b.txt", abandoned);
        drag("drop", "docs", abandoned);
      }
      drag("drop", "docs", fromDesktop);
    }
    expect(change).not.toHaveBeenCalled();
    expect(notice).toHaveBeenCalledTimes(3);
    expect(notice.mock.calls[0]![0].title).toMatch(/^Files from outside this list/);
  });

  it("draws only the visible rows of a folder with 10,000 files, and loads the rest on the way", async () => {
    const { files } = makeDisk();
    await using _screen = await show(files);
    await userEvent.dblClick(item("many"));
    await expect.element(item("file-0.txt")).toBeVisible();
    expect(document.querySelectorAll('[role="option"]').length).toBeLessThan(60);

    const list = page.getByRole("listbox").element();
    list.scrollTop = list.scrollHeight;
    await expect.element(item("file-199.txt")).toBeVisible();
    await vi.waitFor(() => expect(page.getByText("400 of 10000 items").query()).not.toBeNull());
    expect(document.querySelectorAll('[role="option"]').length).toBeLessThan(60);
  });
});
