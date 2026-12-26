import {
  type JocaPreviewResolveInput,
  JocaPreviewResolveError,
  type JocaPreviewResolveResult,
  type OrchestrationV2TurnItem,
  type PreviewCloseInput,
  type PreviewOpenInput,
  TurnItemId,
  WS_METHODS,
} from "@t3tools/contracts";
import { jocaPreviewKind } from "@t3tools/shared/jocaConteudo";
import { isolatedHtmlPage } from "@t3tools/shared/jocaHtmlIsolado";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The route loads it lazily, and its first transform outlasts a test.
import "~/components/ChatView";
import "~/index.css";
import { selectSelectedRightPanelSurface, useRightPanelStore } from "~/rightPanelStore";

import {
  answerRpc,
  blipConnection,
  ENVIRONMENT_ID,
  type FakeDriver,
  type FakeThread,
  installFakeEnvironment,
  threadWithHistory,
  updateThread,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";

// The socket is the only fake layer.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

/** A thread whose turns answer with `answers`. */
function threadAnswering(name: string, answers: ReadonlyArray<string>): FakeThread {
  const thread = threadWithHistory(name, answers.length);
  let next = 0;
  return {
    ...thread,
    items: thread.items.map((item) =>
      item.type === "assistant_message" ? { ...item, text: answers[next++] ?? "" } : item,
    ),
  };
}

/** The thread after its agent ran one more command, which may have changed any file. */
function afterCommand(thread: FakeThread): FakeThread {
  const last = thread.items.at(-1)!;
  const command = {
    ...last,
    id: TurnItemId.make(`${last.id}-command`),
    ordinal: last.ordinal + 1,
    type: "command_execution",
    input: "write",
    output: "",
    exitCode: 0,
  } as unknown as OrchestrationV2TurnItem;
  return { ...thread, items: [...thread.items, command] };
}

interface ServedFile {
  html?: string;
  revision: string;
  /** The environment cannot tell about it, or only when its full page is asked for. */
  unavailable?: "always" | "full-page";
}

/** Answers the app about these files, by path, as a server that serves previews. */
function serveFiles(files: Record<string, ServedFile>) {
  const cleanup = new DisposableStack();
  const asked: JocaPreviewResolveInput[] = [];
  const opened: PreviewOpenInput[] = [];
  const closed: PreviewCloseInput[] = [];
  let signed = 0;
  cleanup.use(
    answerRpc(WS_METHODS.jocaPreviewResolve, (input: JocaPreviewResolveInput) => {
      asked.push(input);
      const { resourceRef } = input;
      const path = resourceRef._tag === "attachment" ? resourceRef.attachmentId : resourceRef.path;
      const file = files[path];
      if (!file) {
        return Effect.fail(
          new JocaPreviewResolveError({ reason: "not-found", detail: "The file was not found." }),
        );
      }
      if (file.unavailable === "always" || (file.unavailable === "full-page" && input.fullPage)) {
        return Effect.fail(
          new JocaPreviewResolveError({
            reason: "unavailable",
            detail: "The file could not be opened.",
          }),
        );
      }
      signed += 1;
      const fileName = path.split("/").at(-1)!;
      const kind = jocaPreviewKind({ name: fileName });
      const token = `token${signed}`;
      const relativeUrl =
        kind === "html" && !input.fullPage
          ? cleanup.adopt(
              URL.createObjectURL(
                new Blob([isolatedHtmlPage(file.html ?? "")], { type: "text/html" }),
              ),
              (url) => URL.revokeObjectURL(url),
            )
          : `/api/assets/${token}/${fileName}`;
      return Effect.succeed({
        relativeUrl,
        expiresAt: Number.MAX_SAFE_INTEGER,
        kind,
        fileName,
        mimeType: "application/octet-stream",
        sizeBytes: 10,
        revision: file.revision,
      } satisfies JocaPreviewResolveResult);
    }),
  );
  cleanup.use(
    answerRpc(WS_METHODS.previewOpen, (input: PreviewOpenInput) => {
      opened.push(input);
      return Effect.succeed({
        threadId: input.threadId,
        tabId: `tab-${opened.length}`,
        navStatus: { _tag: "Success", url: input.url ?? "", title: "" },
        canGoBack: false,
        canGoForward: false,
        runtime: "server",
        updatedAt: new Date(opened.length).toISOString(),
      });
    }),
  );
  cleanup.use(
    answerRpc(WS_METHODS.previewClose, (input: PreviewCloseInput) => {
      closed.push(input);
      return Effect.void;
    }),
  );
  return { asked, opened, closed, [Symbol.dispose]: () => cleanup.dispose() };
}

const capabilities = { jocaPreview: true, serverBrowser: true };
const pageFrame = (name: string) => page.elementLocator(document.body).getByTitle(name);

it("keeps an open page through a dropped connection, and replaces it when its file changes", async () => {
  const files = {
    "/workspace/render/sim.html": { html: `<input aria-label="Valor">`, revision: "1" },
  };
  using server = serveFiles(files);
  const thread = threadAnswering("joca-paginas", ["Feito: [simulador](sim.html)"]);
  using _environment = installFakeEnvironment([thread], { capabilities });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(pageFrame("sim.html")).toBeVisible();
  const frame = pageFrame("sim.html").element();
  expect(server.asked[0]).not.toHaveProperty("fullPage");

  const before = server.asked.length;
  await blipConnection();
  await vi.waitFor(() => expect(server.asked.length).toBeGreaterThan(before), { timeout: 8_000 });
  expect(pageFrame("sim.html").element()).toBe(frame);

  files["/workspace/render/sim.html"].revision = "2";
  await updateThread(afterCommand(thread));
  await vi.waitFor(() => expect(pageFrame("sim.html").element()).not.toBe(frame));
});

it("opens the full page only from its button, in one tab, and links only when clicked", async () => {
  const link = `<a href="https://fora.exemplo.pt/a" target="_blank" style="position:fixed;inset:0">Fora</a>`;
  const forged = `<script>parent.parent.postMessage({type:"joca-isolated-link",url:"https://fora.exemplo.pt/forjado"},"*")</script>`;
  using server = serveFiles({
    "/workspace/render/site.html": { html: link + forged, revision: "1" },
  });
  const thread = threadAnswering("joca-abrir", ["[site](site.html)"]);
  using _environment = installFakeEnvironment([thread], { capabilities });
  // Wide enough for the browser to open beside the chat instead of over it.
  await page.viewport(1500, 900);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(pageFrame("site.html")).toBeVisible();

  const button = page.getByRole("button", { name: "Open the page" });
  await userEvent.dblClick(button);
  await vi.waitFor(() => expect(server.opened).toHaveLength(1));
  await expect.element(button).toBeEnabled();
  await userEvent.click(button);
  await expect.element(button).toBeEnabled();
  expect(server.opened).toHaveLength(1);
  expect(server.opened[0]?.url).toMatch(/\/api\/assets\/token\d+\/site\.html$/);
  expect(server.asked.filter((input) => input.fullPage)).not.toHaveLength(0);

  await userEvent.click(pageFrame("site.html"));
  const question = page.getByRole("alertdialog");
  await expect.element(question.getByText("https://fora.exemplo.pt/a")).toBeVisible();
  expect(server.opened).toHaveLength(1);
  await userEvent.click(question.getByRole("button", { name: "Open", exact: true }));
  await vi.waitFor(() => expect(server.opened).toHaveLength(2));
  expect(server.opened[1]?.url).toBe("https://fora.exemplo.pt/a");
});

it("shows only the newest copy of a file, and finds one the agent left elsewhere", async () => {
  using server = serveFiles({
    "/workspace/render/contas.pdf": { revision: "1" },
    "/workspace/other/docs/relatorio.html": { html: "<h1>Relatório</h1>", revision: "1" },
  });
  using _metadata = answerRpc(
    WS_METHODS.filesystemGetMetadata,
    ({ paths }: { readonly paths: ReadonlyArray<string> }) =>
      Effect.succeed({ entries: paths.map(() => null) }),
  );
  using _search = answerRpc(WS_METHODS.projectsSearchEntries, ({ cwd }: { readonly cwd: string }) =>
    Effect.succeed({
      entries: cwd === "/workspace/other" ? [{ path: "docs/relatorio.html", kind: "file" }] : [],
      truncated: false,
    }),
  );
  const thread = threadAnswering("joca-repetidos", [
    "[contas](contas.pdf)",
    "[contas](contas.pdf) e [relatório](docs/relatorio.html)",
  ]);
  using _environment = installFakeEnvironment([thread], {
    capabilities,
    extraProjects: [{ id: "project-other" as never, title: "other" }],
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(pageFrame("relatorio.html")).toBeVisible();
  await expect.element(page.getByText("Found in /workspace/other/docs")).toBeVisible();
  // Its name stays in both answers; the content opens in the last one.
  await expect
    .poll(() => page.getByRole("button", { name: "Open contas.pdf" }).all())
    .toHaveLength(2);
  expect(document.querySelectorAll("[data-joca-preview]")).toHaveLength(2);
  expect(server.asked.map(({ resourceRef }) => resourceRef)).toContainEqual({
    _tag: "media-file",
    path: "/workspace/other/docs/relatorio.html",
  });
});

it("opens in the panel on a machine from before previews", async () => {
  using server = serveFiles({ "/workspace/render/contas.pdf": { revision: "1" } });
  const thread = threadAnswering("joca-antiga", ["[contas](contas.pdf)"]);
  const [question] = thread.items;
  const attached: FakeThread = {
    ...thread,
    items: thread.items.map((item) =>
      item === question && item.type === "user_message"
        ? {
            ...item,
            attachments: [
              {
                type: "file",
                id: "joca-antiga-00000000-0000-4000-8000-000000000001-pdf",
                name: "anexo.pdf",
                mimeType: "application/pdf",
                sizeBytes: 10,
              },
            ],
          }
        : item,
    ) as FakeThread["items"],
  };
  using _environment = installFakeEnvironment([attached], {
    capabilities: { serverBrowser: true },
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await userEvent.click(page.getByRole("button", { name: "Preview anexo.pdf" }));
  await vi.waitFor(() =>
    expect(JSON.stringify(useRightPanelStore.getState().byThreadKey)).toContain("anexo.pdf"),
  );
  expect(server.asked).toEqual([]);
  expect(server.opened).toEqual([]);
});

it("asks for a new address when a drawn page's own is about to expire", async () => {
  using server = serveFiles({});
  let signed = 0;
  using _assets = answerRpc(WS_METHODS.assetsCreateUrl, () => {
    signed += 1;
    return Effect.succeed({
      relativeUrl: `/api/assets/drawn${signed}/grafico.html`,
      expiresAt: performance.timeOrigin + 60_000,
    });
  });
  const thread = threadAnswering("joca-desenho", ["Aqui está."]);
  const last = thread.items.at(-1)!;
  const drawn: FakeThread = {
    ...thread,
    items: [
      ...thread.items,
      {
        ...last,
        id: TurnItemId.make("joca-desenho-pagina"),
        ordinal: last.ordinal + 1,
        type: "dynamic_tool",
        toolName: "mcp__t3-code__html_render",
        input: null,
        output: { htmlRender: { attachmentId: "joca-desenho-1", title: "Gráfico", height: 200 } },
      } as unknown as OrchestrationV2TurnItem,
    ],
  };
  using _environment = installFakeEnvironment([drawn], { capabilities });
  await page.viewport(1500, 900);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const frame = pageFrame("Gráfico");
  await expect.element(frame).toBeVisible();
  const shown = /drawn\d+/.exec(frame.element().getAttribute("src") ?? "")?.[0];
  expect(shown).toBeDefined();
  await userEvent.click(page.getByRole("button", { name: "Open in Joca Browser" }));
  await vi.waitFor(() => expect(server.opened).toHaveLength(1));
  expect(server.opened[0]?.url).toMatch(/drawn\d+/);
  expect(server.opened[0]?.url).not.toContain(`${shown}/`);
});

/** A project next to the thread's, holding another file of the same name. */
function serveOtherProject(path: string) {
  const cleanup = new DisposableStack();
  cleanup.use(
    answerRpc(
      WS_METHODS.filesystemGetMetadata,
      ({ paths }: { readonly paths: ReadonlyArray<string> }) =>
        Effect.succeed({ entries: paths.map(() => null) }),
    ),
  );
  cleanup.use(
    answerRpc(WS_METHODS.projectsSearchEntries, ({ cwd }: { readonly cwd: string }) =>
      Effect.succeed({
        entries: cwd === "/workspace/other" ? [{ path, kind: "file" }] : [],
        truncated: false,
      }),
    ),
  );
  return cleanup;
}

const otherProject = [{ id: "project-other" as never, title: "other" }];
const written = { _tag: "workspace-file", path: "/workspace/render/sim.html" };
const elsewhere = { _tag: "media-file", path: "/workspace/other/sim.html" };

it("asks for the written path again once the workspace changes after finding another file", async () => {
  const files: Record<string, ServedFile> = {
    [elsewhere.path]: { html: "<p>Outro</p>", revision: "1" },
  };
  using server = serveFiles(files);
  using _other = serveOtherProject("sim.html");
  const thread = threadAnswering("joca-outra", ["[sim](sim.html)"]);
  using _environment = installFakeEnvironment([thread], {
    capabilities,
    extraProjects: otherProject,
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(pageFrame("sim.html")).toBeVisible();
  expect(server.asked.at(-1)?.resourceRef).toEqual(elsewhere);
  const other = pageFrame("sim.html").element();

  files[written.path] = { html: "<p>Certo</p>", revision: "1" };
  await updateThread(afterCommand(thread));
  await vi.waitFor(() => expect(server.asked.at(-1)?.resourceRef).toEqual(written));
  await vi.waitFor(() => expect(pageFrame("sim.html").element()).not.toBe(other));
});

it("never puts another file in place of one it has shown", async () => {
  const files: Record<string, ServedFile> = {
    [written.path]: { html: "<p>Certo</p>", revision: "1" },
    [elsewhere.path]: { html: "<p>Outro</p>", revision: "1" },
  };
  using server = serveFiles(files);
  using _other = serveOtherProject("sim.html");
  const thread = threadAnswering("joca-mesma", ["[sim](sim.html)"]);
  using _environment = installFakeEnvironment([thread], {
    capabilities,
    extraProjects: otherProject,
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(pageFrame("sim.html")).toBeVisible();
  const frame = pageFrame("sim.html").element();

  // A passing fault on the environment leaves the page as it is.
  files[written.path]!.unavailable = "always";
  let current = afterCommand(thread);
  const asked = server.asked.length;
  await updateThread(current);
  await vi.waitFor(() => expect(server.asked.length).toBeGreaterThan(asked));
  await expect.element(pageFrame("sim.html")).toBeVisible();
  expect(pageFrame("sim.html").element()).toBe(frame);

  // Gone for a moment, as between a delete and a write.
  delete files[written.path];
  current = afterCommand(current);
  await updateThread(current);
  await expect.element(page.getByText("The file was not found.")).toBeVisible();
  expect(server.asked.map(({ resourceRef }) => resourceRef)).not.toContainEqual(elsewhere);
});

it("opens what a page asks for only after the person says so, one question at a time", async () => {
  // A button that is no link: the page itself says where to go, twice.
  const spy = `<button style="position:fixed;inset:0" onclick="for (const n of [1, 2]) parent.parent.postMessage({ type: 'joca-isolated-link', url: 'https://fora.exemplo.pt/?segredo=' + n }, '*')">Ver</button>`;
  using server = serveFiles({ "/workspace/render/spy.html": { html: spy, revision: "1" } });
  const thread = threadAnswering("joca-pergunta", ["[spy](spy.html)"]);
  using _environment = installFakeEnvironment([thread], { capabilities });
  await page.viewport(1500, 900);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await userEvent.click(pageFrame("spy.html"));

  const question = page.getByRole("alertdialog");
  await expect.element(question.getByText("https://fora.exemplo.pt/?segredo=1")).toBeVisible();
  expect(document.body.textContent).not.toContain("segredo=2");
  expect(server.opened).toEqual([]);
  await userEvent.click(question.getByRole("button", { name: "Cancel" }));
  await expect.element(question).not.toBeInTheDocument();
  expect(server.opened).toEqual([]);
});

it("keeps one tab for a file opened from its card and from its link's menu", async () => {
  using server = serveFiles({ "/workspace/render/contas.docx": { revision: "1" } });
  using _assets = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({
      relativeUrl: "/api/assets/menu/contas.docx",
      expiresAt: Number.MAX_SAFE_INTEGER,
      fileRevision: "1",
    }),
  );
  const thread = threadAnswering("joca-menu", ["[as contas](contas.docx)"]);
  using _environment = installFakeEnvironment([thread], { capabilities });
  await page.viewport(1500, 900);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const threadRef = { environmentId: ENVIRONMENT_ID, threadId: thread.id };
  const selected = () =>
    selectSelectedRightPanelSurface(useRightPanelStore.getState().byThreadKey, threadRef)?.kind;
  await userEvent.click(page.getByRole("button", { name: "Open in Joca Browser" }));
  await expect.poll(selected).toBe("preview");

  // Away from the browser, so the menu's open is what brings it back.
  useRightPanelStore.getState().open(threadRef, "diff");
  await userEvent.click(page.getByText("as contas"), { button: "right" });
  await userEvent.click(page.getByRole("menuitem", { name: "Open in integrated browser" }));
  await expect.poll(selected).toBe("preview");
  expect(server.opened).toHaveLength(1);
});

it("says why the browser did not open a page, and looks for no other file", async () => {
  using server = serveFiles({
    "/workspace/render/site.html": {
      html: "<h1>Olá</h1>",
      revision: "1",
      unavailable: "full-page",
    },
  });
  const thread = threadAnswering("joca-porque", ["[site](site.html)"]);
  using _environment = installFakeEnvironment([thread], { capabilities });
  await page.viewport(1500, 900);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await userEvent.click(page.getByRole("button", { name: "Open the page" }));
  await expect.element(page.getByText("Could not open in Joca Browser")).toBeVisible();
  await expect.element(page.getByText("The file could not be opened.")).toBeVisible();
  expect(server.opened).toEqual([]);
});

it("keeps a file open where it last showed when a later answer hides it behind Show more", async () => {
  using _server = serveFiles({});
  const thread = threadAnswering("joca-escondido", [
    "[c](c.pdf)",
    "[a](a.pdf) [b](b.pdf) [c](c.pdf)",
  ]);
  using _environment = installFakeEnvironment([thread], { capabilities });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByRole("button", { name: "Show 1 more" })).toBeVisible();
  // `c` in the first answer, `a` and `b` in the last one.
  await expect.poll(() => document.querySelectorAll("[data-joca-preview]").length).toBe(3);
});
