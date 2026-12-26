import {
  AssistantId,
  type JocaAssistant,
  type JocaAssistantsSnapshot,
  ORCHESTRATION_V2_WS_METHODS,
  ProjectId,
  WS_METHODS,
} from "@t3tools/contracts";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The route loads it lazily, and its first transform outlasts a test.
import "~/components/ChatView";
import "~/index.css";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { listaDosAssistentesAtom } from "../assistentes/dados";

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
