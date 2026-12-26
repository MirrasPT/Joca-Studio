import { type JocaAssistantsSnapshot, WS_METHODS } from "@t3tools/contracts";
import type * as Context from "effect/Context";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import {
  answerRpc,
  dropConnection,
  type FakeDriver,
  installFakeEnvironment,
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

const serveNoAssistants = () =>
  answerRpc(WS_METHODS.jocaAssistantsSubscribe, () =>
    Stream.concat(
      Stream.succeed<JocaAssistantsSnapshot>({ assistants: [], suspendedAt: null, import: null }),
      Stream.never,
    ),
  );
const createAssistant = page.getByRole("button", { name: "Create assistant" });

it("says no machine is connected once the one without assistants is gone", async () => {
  using _environment = installFakeEnvironment([]);
  using _list = serveNoAssistants();
  await using _app = await openApp("/settings/assistants");
  await expect.element(page.getByText("You have no assistants yet")).toBeVisible();

  await dropConnection({ retrying: true });

  await expect.element(page.getByText("No machine is connected")).toBeVisible();
  await expect.element(createAssistant).not.toBeInTheDocument();
});

it("says why a machine turns this device away, with the way to its settings", async () => {
  using _environment = installFakeEnvironment([]);
  using _list = serveNoAssistants();
  await using _app = await openApp("/settings/assistants");
  await expect.element(page.getByText("You have no assistants yet")).toBeVisible();

  await dropConnection();

  await expect
    .element(page.getByText(/Can't connect to .*refused this device's access/))
    .toBeVisible();
  await expect.element(page.getByRole("link", { name: "Machine settings" })).toBeVisible();
});
