import { type JocaAssistantsSnapshot, WS_METHODS } from "@t3tools/contracts";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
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
const button = () => page.getByRole("button", { name: /^Chats and assistants/ });

it("switches between chats and assistants with the sidebar closed", async () => {
  const mine = chat("mine", "My own chat", "2026-03-17T10:00:00.000Z");
  const other = chat("other", "Summer campaign", "2026-03-16T10:00:00.000Z");
  using _environment = installFakeEnvironment([mine, other]);
  using _list = answerRpc(WS_METHODS.jocaAssistantsSubscribe, () =>
    Stream.concat(
      Stream.succeed<JocaAssistantsSnapshot>({ assistants: [], suspendedAt: null, import: null }),
      Stream.never,
    ),
  );
  escolherSeparador("chats");
  localStorage.setItem("chat_thread_sidebar_open", "false");
  using stack = new DisposableStack();
  stack.defer(() => {
    localStorage.removeItem("chat_thread_sidebar_open");
    escolherSeparador("chats");
  });
  await page.viewport(1280, 800);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${mine.id}`);

  await button().click();
  const panel = page.getByRole("dialog", { name: "Chats and assistants" });
  await expect.element(panel.getByRole("button", { name: /My own chat/ })).toBeVisible();
  await panel.getByRole("button", { name: /Summer campaign/ }).click();
  await expect.poll(() => app.router.state.location.pathname).toContain(other.id);
  await expect.element(panel).not.toBeInTheDocument();

  await button().click();
  await panel.getByRole("button", { name: "Assistants" }).click();
  await expect.element(panel.getByText("You have no assistants yet")).toBeVisible();
  // The window that creates one takes over from the panel.
  await panel.getByRole("button", { name: "Create assistant" }).click();
  await expect.element(panel).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");

  await page.getByRole("button", { name: "Toggle main sidebar" }).click();
  await expect.element(button()).not.toBeInTheDocument();
});
