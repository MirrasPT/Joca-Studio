import { WS_METHODS } from "@t3tools/contracts";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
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
  installFakeEnvironment,
  threadWithHistory,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";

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

// The app's «mod» key is ⌘ on a Mac and Ctrl elsewhere.
const MOD = navigator.platform.toLowerCase().includes("mac") ? "Meta" : "Control";

it("the shortcut on an older home without an assistant only opens the window that creates one", async () => {
  const thread = threadWithHistory("first", 1);
  using _environment = installFakeEnvironment([thread]);
  using _list = answerRpc(WS_METHODS.jocaAssistantsSubscribe, () =>
    Stream.die(new Error(`Unknown request tag: ${WS_METHODS.jocaAssistantsSubscribe}`)),
  );
  const ensured: unknown[] = [];
  using _ensure = answerRpc(WS_METHODS.jocaEnsureAssistant, (input) => {
    ensured.push(input);
    return Effect.never;
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText("first: question 0")).toBeVisible();

  await userEvent.keyboard(`{${MOD}>}{Alt>}j{/Alt}{/${MOD}}`);

  await expect.element(page.getByRole("dialog", { name: "Create assistant" })).toBeVisible();
  expect(ensured).toHaveLength(0);
});
