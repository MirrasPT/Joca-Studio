import {
  RuntimeRequestId,
  type ScheduledTask,
  type ScheduledTaskListResult,
  WS_METHODS,
} from "@t3tools/contracts";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The route loads it lazily, and its first transform outlasts a test.
import "~/components/ChatView";
import "~/index.css";

import {
  answerRpc,
  ENVIRONMENT_ID,
  type FakeDriver,
  type FakeThread,
  installFakeEnvironment,
  threadWithHistory,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";
import { escolherSeparador } from "./barStore";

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

const chat = (name: string, title: string, at: string): FakeThread => ({
  ...threadWithHistory(name, 1),
  title,
  shell: { latestUserMessageAt: DateTime.makeUnsafe(at), updatedAt: DateTime.makeUnsafe(at) },
});

/** A routine that opened that chat for its work. */
const routineOf = ({ id }: FakeThread) =>
  ({
    id: `task-${id}`,
    threadId: id,
    openedThread: true,
    lastRunStatus: "never",
  }) as unknown as ScheduledTask;

// The app keeps its subscription from one test to the next: every list goes to all that are open.
const open = new Set<Queue.Queue<ScheduledTaskListResult>>();
let tasks: ScheduledTaskListResult = { tasks: [] };

function routines(...chats: ReadonlyArray<FakeThread>) {
  tasks = { tasks: chats.map(routineOf) };
  for (const queue of open) Queue.offerUnsafe(queue, tasks);
  return answerRpc(WS_METHODS.scheduledTasksSubscribe, () =>
    Stream.unwrap(
      Effect.gen(function* () {
        const queue = yield* Queue.unbounded<ScheduledTaskListResult>();
        open.add(queue);
        yield* Queue.offer(queue, tasks);
        return Stream.fromQueue(queue);
      }),
    ),
  );
}

const icon = () => page.getByRole("button", { name: /^Routines/ });
const items = () =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((item) => item.textContent!);
const rows = () =>
  [...document.querySelectorAll<HTMLElement>("[data-thread-item]")].map((item) =>
    item.dataset.threadItem!.split(":").at(-1)!,
  );

describe("routine chats in the sidebar", () => {
  it("lists them from a footer icon, newest first, and opens the chosen one", async () => {
    const mine = chat("mine", "My own chat", "2026-03-17T10:00:00.000Z");
    const older = chat("older", "Weekly report", "2026-03-10T10:00:00.000Z");
    const newer = chat("newer", "Morning digest", "2026-03-16T10:00:00.000Z");
    using _environment = installFakeEnvironment([mine, older, newer]);
    using _tasks = routines(older, newer);
    escolherSeparador("chats");
    // A preference from the old group, which no longer exists, changes nothing.
    localStorage.setItem("joca.barra.grupoRotinas", "escondido");
    using stack = new DisposableStack();
    stack.defer(() => localStorage.removeItem("joca.barra.grupoRotinas"));
    await page.viewport(1280, 800);
    await using app = await openApp(`/${ENVIRONMENT_ID}/${mine.id}`);

    await expect.poll(rows).toEqual(["mine"]);
    expect(document.querySelector('[data-sidebar-row="shelf:rotinas"]')).toBeNull();

    icon().element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => items().length).toBe(2);
    expect(items()[0]).toContain("Morning digest");
    expect(items()[1]).toContain("Weekly report");

    await page.getByRole("menuitem", { name: /Weekly report/ }).click();
    await expect.poll(() => app.router.state.location.pathname).toContain(older.id);
    // Its own chat gets no row back in the list.
    expect(rows()).toEqual(["mine"]);
  });

  it("marks the icon while a routine waits for an answer", async () => {
    const mine = chat("mine", "My own chat", "2026-03-17T10:00:00.000Z");
    const waiting = chat("waiting", "Daily check", "2026-03-16T10:00:00.000Z");
    using _environment = installFakeEnvironment([
      mine,
      {
        ...waiting,
        shell: {
          ...waiting.shell,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("ask"),
            kind: "user_input",
            createdAt: DateTime.makeUnsafe("2026-03-16T10:00:00.000Z"),
          },
        },
      },
    ]);
    using _tasks = routines(waiting);
    escolherSeparador("chats");
    await page.viewport(1280, 800);
    await using _app = await openApp(`/${ENVIRONMENT_ID}/${mine.id}`);

    await expect.element(icon()).toHaveAccessibleName("Routines, 1 waiting for you");
    expect(icon().element().querySelector("[data-routines-waiting]")).not.toBeNull();
  });

  it("says in a sentence that there are none yet", async () => {
    const mine = chat("mine", "My own chat", "2026-03-17T10:00:00.000Z");
    using _environment = installFakeEnvironment([mine]);
    using _tasks = routines();
    escolherSeparador("chats");
    await page.viewport(1280, 800);
    await using _app = await openApp(`/${ENVIRONMENT_ID}/${mine.id}`);

    await icon().click();
    await expect.poll(items).toEqual(["No routine chats yet."]);
  });
});
