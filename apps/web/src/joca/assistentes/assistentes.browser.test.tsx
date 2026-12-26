import {
  AssistantId,
  type JocaAssistant,
  JocaAssistantsError,
  type JocaAssistantsSnapshot,
  type JocaOfficeSnapshot,
  ProjectId,
  WS_METHODS,
} from "@t3tools/contracts";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// Both are loaded lazily, and their first transform outlasts a test.
import "~/components/ChatView";
import "../definicoes/PaginasJoca";
import "~/index.css";

import {
  answerRpc,
  ENVIRONMENT_ID,
  type FakeDriver,
  installFakeEnvironment,
  PROJECT_ID,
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

const AT = "2026-03-17T19:12:28.000Z";
// The app's «mod» key is ⌘ on a Mac and Ctrl elsewhere.
const MOD = navigator.platform.toLowerCase().includes("mac") ? "Meta" : "Control";

const bia: JocaAssistant = {
  id: AssistantId.make("5b0d7f3a-2f6e-4a53-9a55-1c9a5f1f0b11"),
  environmentId: ENVIRONMENT_ID,
  name: "Bia",
  state: "ready",
  origin: "created",
  projectId: PROJECT_ID,
  mainThreadId: null,
  image: null,
  voice: null,
  modelSelection: null,
  proactivity: null,
  revision: 1,
  createdAt: AT,
  updatedAt: AT,
};

// One list for the whole file: the app keeps the one it read across tests.
const ana: JocaAssistant = {
  ...bia,
  id: AssistantId.make("8e5f1c2a-7b4d-4f0e-9c11-2d6a0b3e4f55"),
  name: "Ana",
  state: "deleting",
  projectId: null,
};
const carla: JocaAssistant = {
  ...bia,
  id: AssistantId.make("0c9a4d7e-1f23-4b8a-8d6c-5e7f9a0b1c2d"),
  name: "Carla",
  projectId: null,
};

/** The environment's assistants, as its list says them. */
const serveAssistants = () =>
  answerRpc(WS_METHODS.jocaAssistantsSubscribe, () =>
    Stream.concat(
      Stream.succeed<JocaAssistantsSnapshot>({
        assistants: [bia, ana, carla],
        suspendedAt: null,
        import: null,
      }),
      Stream.never,
    ),
  );

it("«Project settings» in an assistant's chat opens the assistant's page", async () => {
  const thread = threadWithHistory("first", 1);
  using _environment = installFakeEnvironment([thread], {
    extraProjects: [{ id: ProjectId.make("project-other"), title: "other" }],
    serverConfig: { jocaAssistantProjectIds: [PROJECT_ID] },
  });
  using _list = serveAssistants();
  await page.viewport(1280, 800);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText("first: question 0")).toBeVisible();
  // The list is in: its tab of the sidebar names the assistant.
  await page.getByRole("button", { name: "Assistants", exact: true }).click();
  await expect.element(page.getByText("Bia").first()).toBeVisible();

  await userEvent.keyboard(`{${MOD}>}k{/${MOD}}`);
  await page.getByRole("option", { name: /Project settings/ }).click();

  // The page reads the address as written, before the route's own search check.
  await expect
    .poll(() => app.router.history.location.href)
    .toContain(`/settings/assistants?assistantId=${bia.id}`);
});

it("takes the error away once the unsaved instructions are undone by hand", async () => {
  using _environment = installFakeEnvironment([]);
  using _list = serveAssistants();
  using _read = answerRpc(WS_METHODS.jocaOfficeRead, () =>
    Effect.succeed<JocaOfficeSnapshot>({
      folder: "/workspace/bia",
      files: [
        { name: "INSTRUCOES.md", content: "Lê.", updatedAt: null, blockedLines: 0 },
        { name: "PREFERENCIAS.md", content: "", updatedAt: null, blockedLines: 0 },
      ],
      maxLength: 20_000,
    }),
  );
  using _write = answerRpc(WS_METHODS.jocaOfficeWrite, () =>
    Effect.fail(new JocaAssistantsError({ reason: "io", detail: "Disk full." })),
  );
  await using _app = await openApp(
    `/settings/assistants?assistantId=${bia.id}&assistantMachine=${ENVIRONMENT_ID}`,
  );
  const instructions = page.getByRole("textbox", { name: /INSTRUCOES/ });
  await userEvent.fill(instructions, "Lê e resume.");
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect.element(page.getByText(/your text is still here/)).toBeVisible();

  await userEvent.fill(instructions, "Lê.");

  // With nothing left to save, «Discard» goes, and the error has no way out if it stays.
  await expect.element(page.getByRole("button", { name: "Discard" })).not.toBeInTheDocument();
  expect(page.getByText(/your text is still here/).query()).toBeNull();
});

/** The assistant's own page. */
const openAssistant = (assistant: JocaAssistant) =>
  openApp(`/settings/assistants?assistantId=${assistant.id}&assistantMachine=${ENVIRONMENT_ID}`);

it("reads «Deleting…» while another device has only just started to delete", async () => {
  using _environment = installFakeEnvironment([]);
  using _list = serveAssistants();
  await using _app = await openAssistant(ana);

  await expect.element(page.getByText("Deleting Ana…")).toBeVisible();
  // Nothing has failed: there is nothing to close and nothing to try again yet.
  expect(page.getByText(/Close whatever has it open/).query()).toBeNull();
});

it("counts an assistant that another device already deleted as deleted", async () => {
  using _environment = installFakeEnvironment([]);
  using _list = serveAssistants();
  using _delete = answerRpc(WS_METHODS.jocaAssistantDelete, () =>
    Effect.fail(
      new JocaAssistantsError({
        reason: "not-found",
        detail: "This assistant does not exist on this machine.",
      }),
    ),
  );
  await using _app = await openAssistant(carla);
  await page.getByRole("button", { name: "Delete…" }).click();
  await userEvent.fill(page.getByLabelText("Write “Carla” to confirm"), "Carla");
  await page.getByRole("button", { name: "Delete and keep the folder" }).click();

  await expect.element(page.getByText("Carla was deleted")).toBeVisible();
});
