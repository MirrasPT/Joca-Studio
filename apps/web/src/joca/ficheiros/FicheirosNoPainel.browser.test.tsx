import type { JocaFiles } from "@t3tools/client-runtime/state/joca-ficheiros";
import {
  EnvironmentId,
  type JocaFileEntry,
  type JocaFileRootInfo,
  type JocaFilesChangeInput,
  JocaFilesError,
  ThreadId,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";

// Only what is outside the panel is replaced: the machines and their disks.
const machines = vi.hoisted(() => ({
  filesFor: null as ((environmentId: string) => JocaFiles) | null,
  pageUrl: "",
  pageResource: null as unknown,
}));
vi.mock(import("./api"), async (original) => ({
  ...(await original()),
  jocaFilesFor: (environmentId) => machines.filesFor!(environmentId),
}));
vi.mock(import("~/state/environments"), async (original) => {
  const connected = {
    environments: ["Laptop", "Studio"].map((label) => ({
      environmentId: label.toLowerCase(),
      label,
      connection: { phase: "connected" },
    })),
  };
  return {
    ...(await original()),
    useEnvironments: () => connected as never,
    useEnvironmentHttpBaseUrl: () => "http://environment.test",
  };
});
vi.mock(import("~/state/filesystem"), async (original) => ({
  ...(await original()),
  useFilesystemReadAccess: () => ({ canReadFiles: true, isPending: false, error: null }),
}));
vi.mock(import("~/assets/assetUrls"), async (original) => ({
  ...(await original()),
  useAssetUrlRefresh: () => async () => null,
  useAssetUrlState: (_environmentId, resource) => {
    machines.pageResource = resource;
    return {
      _tag: "Success",
      url: machines.pageUrl,
      expiresAt: Number.MAX_SAFE_INTEGER,
      still: true,
    };
  },
}));

import FilePreviewPanel from "~/components/files/FilePreviewPanel";

const LAPTOP = EnvironmentId.make("laptop");
const DOCUMENTS = { kind: "host", rootId: "place:documents" } as const;

function twoMachines() {
  const changes: Array<{ machine: string; input: JocaFilesChangeInput }> = [];
  const slow = Promise.withResolvers<void>();
  let documentsAllowed = true;
  const filesOf = (machine: string): JocaFiles => {
    const project = { kind: "project", cwd: "/home/dev/project" } as const;
    const place = (info: Partial<JocaFileRootInfo>): JocaFileRootInfo => ({
      id: DOCUMENTS.rootId,
      kind: "place",
      placeId: "documents",
      rootRef: DOCUMENTS,
      label: "Documents",
      displayPath: "/home/dev/Documents",
      authorized: documentsAllowed,
      available: true,
      readOnly: false,
      ...info,
    });
    return {
      listRoots: async () => {
        if (machine === "studio") await slow.promise;
        return {
          platform: "linux",
          roots: [
            ...(machine === "laptop"
              ? [
                  place({
                    id: "project",
                    kind: "project",
                    placeId: undefined,
                    rootRef: project,
                    label: "project",
                    displayPath: project.cwd,
                    authorized: true,
                  } as never),
                ]
              : []),
            place({}),
          ],
          observedAtMs: 0,
        };
      },
      authorizeRoot: async ({ authorized }) => {
        documentsAllowed = authorized;
        return { root: place({}), observedAtMs: 0 };
      },
      listDirectory: async ({ rootRef, path }) => {
        if (rootRef.kind === "host" && !documentsAllowed) {
          throw new JocaFilesError({ reason: "unauthorized-root", operation: "list", detail: "" });
        }
        const name = `${machine}.txt`;
        const entry: JocaFileEntry = {
          name,
          path: name,
          kind: "file",
          sizeBytes: 1,
          modifiedAtMs: 0,
          extension: "txt",
          thumbnailKind: "none",
          hidden: false,
        };
        return {
          rootRef,
          rootLabel: "",
          path,
          displayPath: "/home/dev",
          parentPath: null,
          breadcrumbs: [{ label: "root", path: "" }],
          entries: [entry],
          totalCount: 1,
          offset: 0,
          limit: 200,
          hasMore: false,
          observedAtMs: 0,
        };
      },
      change: async (input) => {
        changes.push({ machine, input });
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
  };
  // One object for each machine, as in the app: the panel reads again when it changes.
  const files = { laptop: filesOf("laptop"), studio: filesOf("studio") };
  machines.filesFor = (machine) => files[machine as keyof typeof files];
  return { changes, studioAnswers: slow.resolve };
}

function panel(input: { thread?: string; cwd?: string; relativePath?: string | null } = {}) {
  const threadRef = {
    environmentId: LAPTOP,
    threadId: ThreadId.make(input.thread ?? "chat-1"),
  };
  return (
    <div style={{ display: "flex", width: 900, height: 600 }}>
      <FilePreviewPanel
        environmentId={LAPTOP}
        cwd={input.cwd ?? "/home/dev/project"}
        projectName="project"
        relativePath={input.relativePath ?? null}
        threadRef={threadRef}
        composerDraftTarget={threadRef}
        keybindings={[]}
        availableEditors={[]}
        openInShortcutEnabled={false}
        revealLine={null}
        revealRequestId={0}
        onOpenFile={vi.fn()}
        onNavigateFolder={vi.fn()}
        folderTrail={undefined}
        onPendingChange={vi.fn()}
        selectedFilePending={false}
        workspaceMutationId={null}
      />
    </div>
  );
}

const item = (name: string) => page.getByRole("option", { name: new RegExp(`^${name}`) });
const press = (name: string) =>
  userEvent.click(page.getByRole("button", { name, exact: true }).first());

it("closes the question when the machine changes, and names the machine", async () => {
  const { changes, studioAnswers } = twoMachines();
  await using _screen = await render(panel());
  const question = page.getByRole("alertdialog");

  // The answer of the other machine arrives while the question is open.
  await press("Studio");
  await userEvent.click(item("laptop.txt"));
  await userEvent.keyboard("{Delete}");
  await expect.element(question).toMatchTextContent("Machine: Laptop");
  studioAnswers();
  await expect.element(item("studio.txt")).toBeInTheDocument();
  await expect.element(question).not.toBeInTheDocument();

  await userEvent.click(item("studio.txt"));
  await userEvent.keyboard("{Delete}");
  await expect.element(question).toMatchTextContent("Machine: Studio");
  await press("Move to Recycle Bin");
  await vi.waitFor(() => expect(changes).toHaveLength(1));
  expect(changes[0]).toMatchObject({
    machine: "studio",
    input: { operation: "trash", rootRef: DOCUMENTS, sourceRef: { path: "studio.txt" } },
  });
});

it("closes the question when the chat or the project changes", async () => {
  const { changes } = twoMachines();
  await using screen = await render(panel({ cwd: "/home/dev/moves" }));
  for (const next of [
    panel({ thread: "chat-2", cwd: "/home/dev/moves" }),
    panel({ thread: "chat-2", cwd: "/home/dev/other" }),
  ]) {
    await press("New folder");
    await expect.element(page.getByRole("dialog")).toBeInTheDocument();
    await screen.rerender(next);
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  }
  expect(changes).toHaveLength(0);
});

it("stays where the person went when a slow machine answers late", async () => {
  const { studioAnswers } = twoMachines();
  await using _screen = await render(panel({ cwd: "/home/dev/late" }));
  await expect.element(item("laptop.txt")).toBeVisible();
  await press("Studio");
  await press("Laptop");
  studioAnswers();
  await userEvent.click(item("laptop.txt"));
  await expect.element(item("laptop.txt")).toBeVisible();
  await expect.element(item("studio.txt")).not.toBeInTheDocument();
});

it("shows a folder without access in no view, the tree included", async () => {
  twoMachines();
  await using _screen = await render(panel({ cwd: "/home/dev/tree" }));
  await press("Documents");
  await press("Tree view");
  await machines.filesFor!("laptop").authorizeRoot({ rootId: DOCUMENTS.rootId, authorized: false });
  // Another chat with the same project reads the access again.
  await using _second = await render(panel({ cwd: "/home/dev/tree", thread: "chat-2" }));
  await expect.element(page.getByRole("button", { name: "Allow access" }).first()).toBeVisible();
  expect(_second.container.querySelector("file-tree-container, [role=tree]")).toBeNull();
});

it("shows a page still: its links, refreshes, windows and downloads go nowhere", async () => {
  twoMachines();
  const html = `<!doctype html>
    <meta http-equiv="refresh" content="0; url=${location.origin}/favicon.ico?refreshed">
    <a href="${location.origin}/favicon.ico?clicked">out</a>`;
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  using _url = { [Symbol.dispose]: () => URL.revokeObjectURL(url) };
  machines.pageUrl = url;
  await using screen = await render(panel({ relativePath: "report.html" }));
  const frame = await vi.waitFor(() => {
    const found = screen.container.querySelector<HTMLIFrameElement>("iframe[title='report.html']");
    expect(found).not.toBeNull();
    return found!;
  });
  expect(machines.pageResource).toMatchObject({ renderIntent: "still" });
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  expect(frame.getAttribute("src")).toBeNull();
  const inner = new DOMParser().parseFromString(frame.srcdoc, "text/html");
  expect(inner.querySelector("iframe")?.getAttribute("sandbox")).toBe("allow-scripts");
  expect(inner.querySelector("iframe")?.getAttribute("src")).toBe(url);
  expect(inner.querySelector("meta[http-equiv]")?.getAttribute("content")).toContain(
    "default-src 'none'",
  );
});
