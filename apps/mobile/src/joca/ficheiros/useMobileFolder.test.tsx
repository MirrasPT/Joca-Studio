import {
  type JocaExplorerLocation,
  type JocaFiles,
  createInitialExplorerState,
  navigateToLocation,
} from "@t3tools/client-runtime/state/joca-ficheiros";
import {
  EnvironmentId,
  type JocaFileRootInfo,
  type JocaFilesListInput,
  JocaFilesError,
} from "@t3tools/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { useMobileFolder, useMobileRoots } from "./useMobileFolder";

const PROJECT = { kind: "project", cwd: "/home/dev/project" } as const;
const DOCUMENTS = { kind: "host", rootId: "place:documents" } as const;
const LAPTOP = EnvironmentId.make("laptop");
const AT_HOME: JocaExplorerLocation = { environmentId: LAPTOP, rootRef: PROJECT, path: "" };
const AT_STUDIO: JocaExplorerLocation = {
  environmentId: EnvironmentId.make("studio"),
  rootRef: DOCUMENTS,
  path: "",
};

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

const machine = (name: string, overrides: Partial<JocaFiles> = {}): JocaFiles => ({
  listRoots: async () => ({
    platform: "linux",
    roots: [
      ...(name === "laptop" ? [root({})] : []),
      root({
        id: DOCUMENTS.rootId,
        kind: "place",
        rootRef: DOCUMENTS,
        label: "Documents",
        displayPath: "/home/dev/Documents",
        authorized: name === "studio",
      }),
    ],
    observedAtMs: 0,
  }),
  listDirectory: async ({ rootRef, path, offset = 0, limit = 200 }: JocaFilesListInput) => ({
    rootRef,
    rootLabel: "",
    path,
    displayPath: "/home/dev",
    parentPath: null,
    breadcrumbs: [{ label: "root", path: "" }],
    entries: Array.from({ length: limit }, (_, index) => ({
      name: `${name}-${offset + index}.txt`,
      path: `${name}-${offset + index}.txt`,
      kind: "file" as const,
      sizeBytes: 1,
      modifiedAtMs: 0,
      extension: "txt",
      thumbnailKind: "none" as const,
      hidden: false,
    })),
    totalCount: 1_000,
    offset,
    limit,
    hasMore: true,
    observedAtMs: 0,
  }),
  authorizeRoot: async () => ({ root: root({}), observedAtMs: 0 }),
  change: () => Promise.reject(new Error("The phone changes nothing here.")),
  getThumbnail: () => Promise.reject(new Error("These files have no thumbnail.")),
  ...overrides,
});

// The machines answer from memory, so only promises are pending.
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  });

async function show(machines: Record<string, JocaFiles>) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const mounted = createRoot(document.createElement("div"));
  onTestFinished(() => {
    act(() => mounted.unmount());
    vi.unstubAllGlobals();
  });
  const seen = {} as {
    folder: ReturnType<typeof useMobileFolder>;
    roots: ReturnType<typeof useMobileRoots>;
  };
  function Folder(props: { readonly location: JocaExplorerLocation }) {
    const files = machines[props.location.environmentId]!;
    const state = navigateToLocation(createInitialExplorerState(AT_HOME), props.location);
    seen.folder = useMobileFolder(files, state, "0");
    seen.roots = useMobileRoots(files, props.location.environmentId, PROJECT.cwd, "project");
    return null;
  }
  const open = async (location: JocaExplorerLocation) => {
    act(() => mounted.render(<Folder location={location} />));
    await settle();
  };
  await open(AT_HOME);
  return { seen, open, names: () => seen.folder.entries.map((entry) => entry.name) };
}

it("lists the folder, keeps it when the second page fails and reads that page again", async () => {
  const working = machine("laptop");
  let broken = true;
  const listDirectory = vi.fn<JocaFiles["listDirectory"]>(async (input) => {
    if ((input.offset ?? 0) > 0 && broken) {
      throw new JocaFilesError({ reason: "timeout", operation: "list", detail: "" });
    }
    return working.listDirectory(input);
  });
  const { seen, names } = await show({ laptop: { ...working, listDirectory } });
  expect(names()).toHaveLength(200);

  act(() => seen.folder.loadMore());
  await settle();
  expect(seen.folder.moreFailure?.cause).toMatchObject({ reason: "timeout" });
  expect(seen.folder.failure).toBeNull();
  expect(names()).toHaveLength(200);

  broken = false;
  act(() => seen.folder.loadMore());
  await settle();
  expect(seen.folder.moreFailure).toBeNull();
  expect(names().at(-1)).toBe("laptop-399.txt");
});

it("shows the machine chosen last when a slower one answers late", async () => {
  const late = Promise.withResolvers<void>();
  const studio = machine("studio");
  const { seen, open, names } = await show({
    laptop: machine("laptop"),
    studio: machine("studio", {
      listRoots: (input) => late.promise.then(() => studio.listRoots(input)),
      listDirectory: (input) => late.promise.then(() => studio.listDirectory(input)),
    }),
  });
  await open(AT_STUDIO);
  expect(names()).toEqual([]);
  expect(seen.roots.roots).toEqual([]);

  await open(AT_HOME);
  late.resolve();
  await settle();
  expect(names()[0]).toBe("laptop-0.txt");
  expect(seen.roots.roots.map((item) => item.id)).toContain("project");

  await open(AT_STUDIO);
  expect(names()[0]).toBe("studio-0.txt");
});

it("keeps an answer about access on the machine it came from", async () => {
  const { seen, open } = await show({ laptop: machine("laptop"), studio: machine("studio") });
  const fromLaptop = seen.roots.roots.find((item) => item.id === DOCUMENTS.rootId)!;
  await open(AT_STUDIO);
  act(() => seen.roots.replaceRoot(LAPTOP, fromLaptop));
  expect(seen.roots.roots.find((item) => item.id === DOCUMENTS.rootId)?.authorized).toBe(true);
});
