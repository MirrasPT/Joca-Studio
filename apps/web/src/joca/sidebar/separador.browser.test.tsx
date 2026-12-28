import {
  AssistantId,
  type JocaAssistant,
  type JocaAssistantsSnapshot,
  ORCHESTRATION_V2_WS_METHODS,
  ProjectId,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { setLocale } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The route loads it lazily, and its first transform outlasts a test.
import "~/components/ChatView";
import "~/index.css";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { listaDosAssistentesAtom } from "../assistentes/dados";
import { escolherSeparador } from "./barStore";

import {
  answerRpc,
  dispatchedCommands,
  type FakeThread,
  ENVIRONMENT_ID,
  type FakeDriver,
  installFakeEnvironment,
  PROJECT_ID,
  threadWithHistory,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";
import { act } from "../../../test/render";
import {
  __setClientSettingsForTests,
  getClientSettings,
  updateClientSettings,
} from "../../hooks/useSettings";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the socket is the only fake layer.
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

const AT = "2026-03-17T19:12:28.000Z";

// The app keeps its subscription from one test to the next: every list goes to all that are open.
const listas = new Set<Queue.Queue<JocaAssistantsSnapshot>>();
let ultima: ReadonlyArray<JocaAssistant> = [];
const retrato = (): JocaAssistantsSnapshot => ({
  assistants: ultima,
  suspendedAt: null,
  import: null,
});
function publicarLista(assistants: ReadonlyArray<JocaAssistant>) {
  ultima = assistants;
  for (const fila of listas) Queue.offerUnsafe(fila, retrato());
}
const responderListas = () =>
  answerRpc(WS_METHODS.jocaAssistantsSubscribe, () =>
    Stream.unwrap(
      Effect.gen(function* () {
        const fila = yield* Queue.unbounded<JocaAssistantsSnapshot>();
        listas.add(fila);
        yield* Queue.offer(fila, retrato());
        return Stream.fromQueue(fila);
      }),
    ),
  );

it("shows the tab of the chat opened first when the app started in Settings", async () => {
  const thread = threadWithHistory("first", 1);
  const bia: JocaAssistant = {
    id: AssistantId.make("5b0d7f3a-2f6e-4a53-9a55-1c9a5f1f0b11"),
    environmentId: ENVIRONMENT_ID,
    name: "Bia",
    state: "ready",
    origin: "created",
    projectId: PROJECT_ID,
    mainThreadId: thread.id,
    image: null,
    voice: null,
    modelSelection: null,
    proactivity: null,
    revision: 1,
    createdAt: AT,
    updatedAt: AT,
  };
  using _environment = installFakeEnvironment([thread]);
  using _list = responderListas();
  publicarLista([bia]);
  await page.viewport(1280, 800);
  await using app = await openApp("/settings/general");
  await expect.element(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  // The person takes their time: by then the sidebar knows whose chat each one is.
  await expect.poll(() => appAtomRegistry.get(listaDosAssistentesAtom).assistentes.length).toBe(1);

  await app.router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: thread.id },
  });

  await expect
    .element(page.getByRole("button", { name: "Assistants", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  expect(app.router.state.location.pathname).toContain(thread.id);
});

it("moves to Assistants when the list says late whose the open chat is", async () => {
  const solto = threadWithHistory("solto", 1);
  const pasta = ProjectId.make("project-nuno");
  const thread = { ...threadWithHistory("novo", 1), projectId: pasta };
  const nuno: JocaAssistant = {
    id: AssistantId.make("0a3c6c52-61a4-4f57-9a3f-1f0d6c1f7a20"),
    environmentId: ENVIRONMENT_ID,
    name: "Nuno",
    state: "ready",
    origin: "created",
    projectId: pasta,
    mainThreadId: thread.id,
    image: null,
    voice: null,
    modelSelection: null,
    proactivity: null,
    revision: 1,
    createdAt: AT,
    updatedAt: AT,
  };
  using _environment = installFakeEnvironment([solto, thread], {
    extraProjects: [{ id: pasta, title: "Nuno" }],
  });
  using _list = responderListas();
  publicarLista([]);
  await page.viewport(1280, 800);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${solto.id}`);
  const assistentes = page.getByRole("button", { name: "Assistants", exact: true });
  const chats = page.getByRole("button", { name: "Chats", exact: true });
  await chats.click();
  await expect.poll(() => appAtomRegistry.get(listaDosAssistentesAtom).assistentes.length).toBe(0);

  // A chat just created: it opens before the list names it.
  await app.router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: thread.id },
  });
  await expect.element(chats).toHaveAttribute("aria-pressed", "true");
  publicarLista([nuno]);

  await expect.element(assistentes).toHaveAttribute("aria-pressed", "true");
});

it("finds an assistant from the Chats search, by its name and by what was said to it", async () => {
  const solto = threadWithHistory("fora-da-pasta", 1);
  const pasta = ProjectId.make("project-rita");
  const thread = { ...threadWithHistory("conversa", 1), title: "Rita", projectId: pasta };
  const rita: JocaAssistant = {
    id: AssistantId.make("7f1c2b9a-4d3e-4c8a-b1f0-6a2d9e5c4b33"),
    environmentId: ENVIRONMENT_ID,
    name: "Rita",
    state: "ready",
    origin: "created",
    projectId: pasta,
    mainThreadId: thread.id,
    image: null,
    voice: null,
    modelSelection: null,
    proactivity: null,
    revision: 1,
    createdAt: AT,
    updatedAt: AT,
  };
  using _environment = installFakeEnvironment([solto, thread], {
    extraProjects: [{ id: pasta, title: "Rita" }],
  });
  using _list = responderListas();
  const said = {
    threadId: thread.id,
    projectId: pasta,
    source: "user",
    snippet: "the paella for Sunday",
    messageCreatedAt: AT,
  };
  using _search = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.searchThreads,
    ({ query }: { readonly query: string }) =>
      Effect.succeed({ matches: query === "paella" ? [said] : [] }),
  );
  publicarLista([rita]);
  await page.viewport(1280, 800);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${solto.id}`);
  await expect.poll(() => appAtomRegistry.get(listaDosAssistentesAtom).assistentes.length).toBe(1);
  await page.getByRole("button", { name: "Chats", exact: true }).click();
  const search = page.getByRole("combobox", { name: "Search chats" });
  const found = page
    .getByRole("listbox", { name: "Chat search results" })
    .getByRole("option", { name: /Rita/ });

  await userEvent.fill(search, "Rita");
  await expect.element(found).toBeVisible();
  await userEvent.fill(search, "paella");
  await expect.poll(() => found.element().textContent).toContain("the paella for Sunday");
  await found.click();

  await expect
    .element(page.getByRole("button", { name: "Assistants", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  expect(app.router.state.location.pathname).toContain(thread.id);
});

/*
 * The folder sidebar driven with mouse and keyboard, once with the compact folder rows and once
 * with arranged cards, so a card is held to what the compact row does.
 */
const ARRANGED = {
  top: ["projectIcon", "projectName", "spacer", "time"],
  middle: ["title:wrap"],
  bottom: ["environment:wide", "spacer", "agents", "subagents"],
  hidden: ["branch:wide", "terminals", "pullRequest", "issues"],
};
const VARIANTS = [
  { name: "compact", layout: {}, testId: "sidebar-row-folder" },
  { name: "card", layout: ARRANGED, testId: "sidebar-row-card" },
] as const;

const SHOP = ProjectId.make("project-shop");
const LOOSE = ProjectId.make("project-loose");
// Not the default project: the tests above hand that one to an assistant, which hides its folder.
const WORK = ProjectId.make("project-work");
const LONG_TITLE =
  "Rever a publicação automática das campanhas de outono antes de enviar ao cliente";

const thread = (
  id: string,
  title: string,
  order: string,
  extra: Partial<FakeThread> = {},
): FakeThread => ({
  ...threadWithHistory(id, 1),
  title,
  projectId: WORK,
  ...extra,
  shell: { activeOrderKey: order, ...extra.shell },
});

const BASE_THREADS = [
  thread("a1", "Alfa", "b"),
  thread("a2", LONG_TITLE, "d"),
  thread("a3", "Gama", "f"),
  thread("b1", "Delta", "h", { projectId: SHOP }),
  thread("s1", "Solto um", "k", { projectId: LOOSE }),
  thread("s2", "Solto dois", "n", { projectId: LOOSE }),
];

let barNumber = 0;
const chatId = (id: string) => ThreadId.make(`r${barNumber}-${id}`);

async function openBar(input: {
  layout: object;
  threads?: ReadonlyArray<FakeThread>;
  width?: number;
  settings?: Record<string, unknown>;
}) {
  const stack = new AsyncDisposableStack();
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 900);
  stack.defer(() => page.viewport(viewport.width, viewport.height));
  localStorage.setItem("chat_thread_sidebar_width", String(input.width ?? 288));
  stack.defer(() => localStorage.removeItem("chat_thread_sidebar_width"));
  // The tests above leave the sidebar on its Assistants tab.
  escolherSeparador("chats");
  // The app keeps what it did to a chat, so every test gets chats of its own.
  barNumber += 1;
  const threads = (input.threads ?? BASE_THREADS).map((entry) => ({
    ...entry,
    ...threadWithHistory(`r${barNumber}-${entry.id}`, 1),
    title: entry.title,
  }));
  stack.use(
    installFakeEnvironment(threads, {
      acceptCommands: true,
      scratchWorkspaceRoot: "/workspace/soltos",
      extraProjects: [
        { id: WORK, title: "obra" },
        { id: SHOP, title: "loja" },
        { id: LOOSE, title: "soltos" },
      ],
      capabilities: { threadSettlement: true, threadSnooze: true },
    }),
  );
  const previous = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previous));
  const settings = {
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    boringSidebarEnabled: true,
    sidebarThreadSortOrder: "manual" as const,
    sidebarRowLayout: input.layout,
    ...input.settings,
  } as typeof DEFAULT_CLIENT_SETTINGS;
  const app = stack.use(await openApp("/", () => __setClientSettingsForTests(settings)));
  await expect.poll(() => rowOf("a1"), { timeout: 8_000 }).not.toBeNull();
  if (input.settings?.boringSidebarEnabled !== false) {
    await expect.element(page.getByText("loja", { exact: true }).first()).toBeInTheDocument();
  }
  for (const entry of input.threads ?? BASE_THREADS) {
    const { settledOverride, snoozedUntil } = entry.shell ?? {};
    if (settledOverride == null && snoozedUntil == null) {
      await expect.poll(() => rowOf(entry.id), { message: entry.id }).not.toBeNull();
    }
  }
  if (input.settings?.language === "pt-PT") {
    await act(() => setLocale("pt-PT"));
    stack.defer(() => act(() => setLocale("en-US")));
    await expect.element(page.getByText("Assistentes").first()).toBeInTheDocument();
  }
  return {
    app,
    settings: (next: Record<string, unknown>) =>
      act(() => updateClientSettings(next as Partial<typeof DEFAULT_CLIENT_SETTINGS>)),
    [Symbol.asyncDispose]: () => stack.disposeAsync(),
  };
}

const itemOf = (id: string) =>
  document.querySelector<HTMLElement>(`[data-thread-item$=":${chatId(id)}"]`);
const rowOf = (id: string) => itemOf(id)?.querySelector<HTMLElement>("[data-sidebar-row]") ?? null;
const row = (id: string) => page.elementLocator(rowOf(id)!);
const commands = (type?: string) =>
  dispatchedCommands().filter(
    (command) => (type === undefined || command.type === type) && command.type !== "thread.visit",
  ) as unknown as Array<Record<string, unknown>>;
const listed = () =>
  [...document.querySelectorAll<HTMLElement>("[data-thread-item]")].map((item) =>
    item.dataset.threadItem!.split("-").at(-1)!,
  );
const rect = (element: Element) => element.getBoundingClientRect();

function pointer(type: string, x: number, y: number, buttons: number) {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    isPrimary: true,
    pointerId: 1,
    button: 0,
    buttons,
    clientX: x,
    clientY: y,
  });
}

async function send(target: EventTarget, type: string, x: number, y: number, buttons: number) {
  await act(() => void target.dispatchEvent(pointer(type, x, y, buttons)));
}

/** Where the drop line sits: the row right after it, or null with no line. */
function dropLine() {
  const line = document.querySelector("li.bg-primary\\/50");
  if (line === null) return null;
  const previous = (line.previousElementSibling as HTMLElement | null)?.dataset.threadItem;
  const next = (line.nextElementSibling as HTMLElement | null)?.dataset.threadItem;
  return `${previous?.split("-").at(-1) ?? "-"}|${next?.split("-").at(-1) ?? "-"}`;
}

/** Presses on `from` and moves to each point; reports the drop line and every row's place. */
async function drag(from: string, points: Array<{ x: number; y: number }>, release = true) {
  const start = rect(rowOf(from)!);
  const x = start.x + 60;
  const y = start.y + start.height / 2;
  await send(rowOf(from)!, "pointerdown", x, y, 1);
  await send(document, "pointermove", x, y + 8, 1);
  const seen: Array<{ line: string | null; tops: Record<string, number> }> = [];
  for (const point of points) {
    await send(document, "pointermove", point.x, point.y, 1);
    seen.push({
      line: dropLine(),
      tops: Object.fromEntries(
        listed()
          .filter((id) => id !== from)
          .map((id) => [id, Math.round(rect(itemOf(id)!).top)]),
      ),
    });
  }
  const last = points.at(-1)!;
  if (release) await send(document, "pointerup", last.x, last.y, 0);
  return seen;
}

const centre = (id: string, offset = 0) => {
  const box = rect(rowOf(id)!);
  return { x: box.x + 60, y: box.y + box.height / 2 + offset };
};

describe.each(VARIANTS)("folder rows as $name", ({ name, layout, testId }) => {
  it("draws every folder and loose chat with that row", async () => {
    await using _bar = await openBar({ layout });
    for (const id of ["a1", "a2", "a3", "b1", "s1", "s2"]) {
      expect(rowOf(id)!.dataset.testid, id).toBe(testId);
    }
  });

  it("reorders a chat inside its folder, with the drop line between the rows", async () => {
    await using _bar = await openBar({ layout });
    const before = Object.fromEntries(
      listed().map((id) => [id, Math.round(rect(itemOf(id)!).top)]),
    );
    const seen = await drag("a1", [centre("a2"), centre("a3")]);
    expect(seen.map((step) => step.line)).toEqual(["a2|a3", "a3|-"]);
    // The line's negative margins keep the rows still.
    for (const step of seen) {
      for (const [id, top] of Object.entries(step.tops)) {
        expect(Math.abs(top - before[id]!), id).toBeLessThanOrEqual(1);
      }
    }
    await expect.poll(() => commands("thread.active.reorder").length).toBe(1);
    expect(commands("thread.active.reorder")[0]!.threadId).toBe(chatId("a1"));
    expect(commands()).toHaveLength(1);
    expect(dropLine()).toBeNull();
  });

  it("marks the same single destination all along a slow drag, down and back up", async () => {
    await using _bar = await openBar({ layout });
    const from = rect(rowOf("a1")!);
    const to = rect(rowOf("a3")!);
    const points: Array<{ x: number; y: number }> = [];
    for (let y = from.bottom + 2; y < to.bottom; y += 6) points.push({ x: from.x + 60, y });
    const seen = await drag("a1", [...points, ...points.toReversed()], false);
    const changes = seen
      .map((step) => step.line)
      .filter((line, index, lines) => index === 0 || line !== lines[index - 1]);
    await userEvent.keyboard("{Escape}");
    // Each row is entered once going down and left once coming back: no flicker.
    expect(changes.length).toBeLessThanOrEqual(5);
    expect(dropLine()).toBeNull();
    expect(commands()).toEqual([]);
  });

  it("drags a loose chat among the loose ones", async () => {
    await using _bar = await openBar({ layout });
    const seen = await drag("s1", [centre("s2")]);
    expect(seen[0]!.line).toBe("s2|-");
    await expect.poll(() => commands("thread.active.reorder").length).toBe(1);
    expect(commands()[0]!.threadId).toBe(chatId("s1"));
  });

  it.each([
    ["a folder chat onto the loose ones", "a1", "s2"],
    ["a loose chat into a folder", "s1", "a3"],
    ["a chat into another folder", "a1", "b1"],
  ])("refuses %s, with no drop line", async (_label, from, to) => {
    await using _bar = await openBar({ layout });
    const order = listed();
    const seen = await drag(from, [centre(to)]);
    expect(seen[0]!.line).toBeNull();
    expect(commands()).toEqual([]);
    expect(listed()).toEqual(order);
  });

  it("saves and cancels a rename, by double click and F2", async () => {
    await using bar = await openBar({ layout });
    const input = page.getByRole("textbox", { name: "Chat title" });
    await userEvent.dblClick(row("a2"), { position: { x: 60, y: name === "card" ? 40 : 14 } });
    await expect.element(input).toHaveValue(LONG_TITLE);
    const field = rect(input.element());
    const item = rect(itemOf("a2")!);
    expect(field.left).toBeGreaterThanOrEqual(item.left);
    expect(field.right).toBeLessThanOrEqual(item.right);
    expect(field.bottom).toBeLessThanOrEqual(item.bottom);
    await userEvent.fill(input, "Outono");
    await userEvent.keyboard("{Escape}");
    await expect.element(input).not.toBeInTheDocument();
    expect(commands("thread.metadata.update")).toEqual([]);

    const start = bar.app.router.state.location.pathname;
    rowOf("a3")!.focus();
    await userEvent.keyboard("{F2}");
    await userEvent.fill(input, "Gama nova");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => commands("thread.metadata.update").length).toBe(1);
    expect(commands("thread.metadata.update")[0]).toMatchObject({
      threadId: chatId("a3"),
      title: "Gama nova",
    });
    expect(bar.app.router.state.location.pathname).toBe(start);
  });

  it("opens the context menu on the chat under the pointer", async () => {
    await using bar = await openBar({ layout });
    const start = bar.app.router.state.location.pathname;
    await userEvent.click(row("a3"), { button: "right" });
    const rename = () =>
      [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
        item.textContent!.startsWith("Rename"),
      );
    await expect.poll(rename).toBeDefined();
    await act(() => rename()!.click());
    await expect.element(page.getByRole("textbox", { name: "Chat title" })).toHaveValue("Gama");
    expect(itemOf("a3")!.querySelector("input")).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(bar.app.router.state.location.pathname).toBe(start);
  });

  it("walks rows with the arrows, shows focus and opens with Enter", async () => {
    await using bar = await openBar({ layout });
    rowOf("a1")!.focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(rowOf("a2"));
    expect(rowOf("a2")!.matches(":focus-visible")).toBe(true);
    expect(getComputedStyle(rowOf("a2")!).boxShadow).not.toBe("none");
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(rowOf("a2"));
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => bar.app.router.state.location.pathname).toContain(chatId("a2"));
  });

  it("deletes only on the second click and only that chat, without opening it", async () => {
    using _archived = answerRpc(ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot, () =>
      Effect.succeed({ schemaVersion: 1, snapshotSequence: 1, projects: [], threads: [] }),
    );
    using _projection = answerRpc(ORCHESTRATION_V2_WS_METHODS.getThreadProjection, () =>
      Effect.fail({ _tag: "Unavailable" }),
    );
    using _bots = answerRpc("joca.botsElsewhere", () => Effect.succeed({ bots: [], machines: [] }));
    await using bar = await openBar({ layout, settings: { confirmThreadDelete: false } });
    const start = bar.app.router.state.location.pathname;
    await userEvent.hover(row("a3"));
    const trash = page.getByRole("button", { name: 'Delete the chat "Gama"' });
    await userEvent.click(trash);
    await expect.element(trash).toHaveTextContent("Delete?");
    expect(commands()).toEqual([]);
    await userEvent.click(trash);
    await expect.poll(() => commands("thread.delete").length, { timeout: 8_000 }).toBe(1);
    expect(commands("thread.delete")[0]!.threadId).toBe(chatId("a3"));
    expect(commands("thread.delete")).toHaveLength(1);
    expect(bar.app.router.state.location.pathname).toBe(start);
  });

  it("archives only that chat on one click, without opening it", async () => {
    await using bar = await openBar({ layout });
    const start = bar.app.router.state.location.pathname;
    await userEvent.hover(row("a3"));
    await userEvent.click(page.getByRole("button", { name: 'Archive the chat "Gama"' }));
    await expect.poll(() => commands("thread.archive").length).toBe(1);
    expect(commands("thread.archive")[0]!.threadId).toBe(chatId("a3"));
    expect(commands()).toHaveLength(1);
    expect(bar.app.router.state.location.pathname).toBe(start);
  });
});

/** Visible text boxes and buttons of a row that overlap one another. */
function collisions(id: string) {
  const item = itemOf(id)!;
  const box = rect(item);
  const shown = (element: HTMLElement) => {
    for (let node: HTMLElement | null = element; node && node !== item; node = node.parentElement) {
      const style = getComputedStyle(node!);
      if (style.opacity === "0" || style.visibility === "hidden" || style.display === "none")
        return false;
      if (node!.classList.contains("sr-only")) return false;
    }
    return rect(element).width > 1 && rect(element).height > 1;
  };
  /** The box as painted: cut by every clipping ancestor. */
  const painted = (element: HTMLElement) => {
    let { left, right, top, bottom } = rect(element);
    for (let node = element.parentElement; node && node !== item; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowX !== "visible") {
        left = Math.max(left, rect(node).left);
        right = Math.min(right, rect(node).right);
      }
    }
    return { left, right, top, bottom };
  };
  const leaves = [...item.querySelectorAll<HTMLElement>("*")].filter(
    (element) =>
      (element.matches("button") ||
        [...element.childNodes].some(
          (node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim() !== "",
        )) &&
      shown(element),
  );
  const found: string[] = [];
  const label = (element: HTMLElement) =>
    element.getAttribute("aria-label") ?? element.textContent!.slice(0, 30);
  for (const [index, a] of leaves.entries()) {
    const first = painted(a);
    if (first.right - box.right > 0.5 || box.left - first.left > 0.5)
      found.push(`outside: ${label(a)}`);
    for (const b of leaves.slice(index + 1)) {
      if (a.contains(b) || b.contains(a)) continue;
      const second = painted(b);
      const x = Math.min(first.right, second.right) - Math.max(first.left, second.left);
      const y = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top);
      if (x > 1 && y > 1) found.push(`${label(a)} × ${label(b)}`);
    }
  }
  return found;
}

const RUNNING = { status: "running" as const, activeRunId: null };
const STATES = [
  thread("a1", "Em curso com um título bastante comprido para apertar a linha", "a1", {
    shell: { ...RUNNING },
  }),
  thread("a2", "A aguardar outro chat", "a2", {
    shell: { ...RUNNING, blockedOnThreadWait: true } as never,
  }),
  thread("a3", "Concluído sem ver", "a3", { shell: { lastVisitedAt: null } }),
  thread("b1", "Pede aprovação para correr um comando", "a4", {
    projectId: SHOP,
    shell: { status: "waiting" as never, pendingRuntimeRequest: { kind: "command" } as never },
  }),
  thread("s1", "Adiado", "a5", {
    projectId: LOOSE,
    shell: {
      snoozedAt: threadWithHistory("t", 1).runs[0]!.requestedAt,
      snoozedUntil: DateTime.makeUnsafe("2099-01-01T09:00:00.000Z"),
    },
  }),
  thread("s2", "Arrumado", "a6", {
    projectId: LOOSE,
    shell: {
      settledOverride: "settled",
      settledAt: threadWithHistory("t", 1).runs[0]!.requestedAt,
    },
  }),
];
const IDS = STATES.map((entry) => entry.id as string);

const LAYOUTS = [
  { name: "compact", layout: {} },
  { name: "card", layout: ARRANGED },
  { name: "card-time-hidden", layout: { ...ARRANGED, hidden: ["time", "branch"] } },
  {
    name: "card-time-bottom",
    layout: {
      top: ["projectIcon", "projectName"],
      middle: ["title:wrap"],
      bottom: ["environment:wide", "spacer", "time"],
    },
  },
  {
    name: "card-title-top",
    layout: {
      top: ["projectIcon", "title:wrap", "time"],
      middle: [],
      bottom: ["environment:wide", "spacer", "agents"],
      hidden: ["projectName"],
    },
  },
];

describe.each(LAYOUTS)("states, $name", ({ layout }) => {
  it.each([
    { width: 208, dark: false },
    { width: 288, dark: true },
    { width: 480, dark: false },
  ])("neither overlaps nor spills at $width px, dark $dark", async ({ width, dark }) => {
    document.documentElement.classList.toggle("dark", dark);
    await using _bar = await openBar({
      layout,
      threads: STATES,
      width,
      settings: { language: "pt-PT" },
    });
    await act(() => document.documentElement.classList.toggle("dark", dark));
    for (const id of IDS) {
      if (itemOf(id) !== null) expect(collisions(id), id).toEqual([]);
    }
    document.documentElement.classList.remove("dark");
  });
});

it("redraws the open sidebar when the arrangement changes, and Reset puts it back", async () => {
  await using bar = await openBar({ layout: {} });
  expect(rowOf("a1")!.dataset.testid).toBe("sidebar-row-folder");
  await bar.settings({ sidebarRowLayout: ARRANGED });
  await expect.poll(() => rowOf("a1")!.dataset.testid).toBe("sidebar-row-card");
  expect(rowOf("s1")!.dataset.testid).toBe("sidebar-row-card");
  await bar.settings({ sidebarRowLayout: {} });
  await expect.poll(() => rowOf("a1")!.dataset.testid).toBe("sidebar-row-folder");
  await bar.settings({ sidebarRowLayout: ARRANGED });
  await act(() => bar.app.router.navigate({ to: "/settings/appearance" }));
  await userEvent.click(page.getByRole("button", { name: "Customize" }));
  const dialog = page.getByRole("dialog").last();
  await expect.element(dialog).toBeVisible();
  const testIds = () => [
    ...new Set(
      [...dialog.element().querySelectorAll<HTMLElement>("[data-sidebar-row][data-testid]")].map(
        (element) => element.dataset.testid,
      ),
    ),
  ];
  await expect.poll(testIds).toContain("sidebar-row-card");
  await userEvent.click(dialog.getByRole("button", { name: /Reset/ }).first());
  await expect.poll(testIds).not.toContain("sidebar-row-card");
  expect(getClientSettings().sidebarRowLayout).toEqual({});
});

describe.each(LAYOUTS)("shelved chats in folders, $name", ({ layout }) => {
  it.each([
    { id: "s1", title: "Adiado", state: "snoozed" },
    { id: "s2", title: "Arrumado", state: "settled" },
  ])("keeps the trash clickable on a $state chat", async ({ id, title }) => {
    await using _bar = await openBar({ layout, threads: STATES });
    await userEvent.hover(row(id), { position: { x: 30, y: 8 } });
    const trash = itemOf(id)!.querySelector<HTMLElement>("[data-joca-quick-delete]")!;
    const box = rect(trash);
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    expect(hit?.closest("button")?.getAttribute("aria-label"), title).toBe(
      `Delete the chat "${title}"`,
    );
  });
});

it.each(VARIANTS)("says whose bot it is exactly once on a $name row", async ({ layout }) => {
  const orphan = thread("a1", "Bot solto", "b", {
    shell: {
      bot: {
        launcher: { environmentId: null, threadId: ThreadId.make("gone") },
        assistantId: null,
        assistantEnvironmentId: null,
        launchedAt: "2026-03-17T19:12:28.000Z",
        promotedAt: null,
      } as never,
    },
  });
  await using _bar = await openBar({ layout, threads: [orphan] });
  const marks = () => (itemOf("a1")!.textContent!.match(/Bot of /g) ?? []).length;
  await expect.poll(marks).toBe(1);
  expect(collisions("a1")).toEqual([]);
});
