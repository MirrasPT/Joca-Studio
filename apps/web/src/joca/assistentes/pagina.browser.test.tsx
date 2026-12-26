import {
  AssistantId,
  EnvironmentId,
  type JocaAssistant,
  JocaAssistantsError,
  type JocaAssistantsSnapshot,
  type JocaSpendSummary,
  type JocaSpendSummaryInput,
  type JocaAssistantUpdateInput,
  WS_METHODS,
} from "@t3tools/contracts";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import {
  answerRpc,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  type FakeDriver,
  installFakeEnvironment,
  PROJECT_ID,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";
import { render } from "../../../test/render";
import { DialogoPassar } from "./PassarAssistente";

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

// The code of the settings page, which a test can hold back as a slow network would.
const codigoDaPagina = vi.hoisted(() => ({ aChegar: Promise.resolve() }));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- only delays the real module.
vi.mock("../definicoes/PaginasJoca", async (importOriginal) => {
  const actual = await importOriginal();
  await codigoDaPagina.aChegar;
  return actual;
});

const AT = "2026-03-17T19:12:28.000Z";

const voiced = (voice: string) => ({
  provider: "system" as const,
  environmentId: null,
  model: "",
  voice,
  language: "",
});

const nina: JocaAssistant = {
  id: AssistantId.make("1a0d7f3a-2f6e-4a53-9a55-1c9a5f1f0b11"),
  environmentId: ENVIRONMENT_ID,
  name: "Nina",
  state: "ready",
  origin: "created",
  projectId: PROJECT_ID,
  mainThreadId: null,
  image: null,
  voice: voiced("first"),
  modelSelection: null,
  proactivity: null,
  revision: 1,
  createdAt: AT,
  updatedAt: AT,
};
const rui: JocaAssistant = {
  ...nina,
  id: AssistantId.make("2e5f1c2a-7b4d-4f0e-9c11-2d6a0b3e4f55"),
  name: "Rui",
  projectId: null,
};
const dora: JocaAssistant = {
  ...nina,
  id: AssistantId.make("3c9a4d7e-1f23-4b8a-8d6c-5e7f9a0b1c2d"),
  name: "Dora",
  projectId: null,
  modelSelection: { instanceId: "codex" as never, model: "gpt-5.4" },
};

// One list for the whole file: the app keeps the one it read across tests.
const assistants = new Map([nina, rui, dora].map((one) => [one.id, one]));
const listening = new Set<Queue.Queue<JocaAssistantsSnapshot>>();
const snapshot = (): JocaAssistantsSnapshot => ({
  assistants: [...assistants.values()],
  suspendedAt: null,
  import: null,
});

/** What the machine keeps after a change, as its live list then says it. */
const keep = (assistant: JocaAssistant) => {
  assistants.set(assistant.id, assistant);
  return Effect.forEach(listening, (queue) => Queue.offer(queue, snapshot())).pipe(
    Effect.as({ assistant }),
  );
};

const serveAssistants = () =>
  answerRpc(WS_METHODS.jocaAssistantsSubscribe, () =>
    Stream.unwrap(
      Effect.gen(function* () {
        const queue = yield* Queue.unbounded<JocaAssistantsSnapshot>();
        yield* Queue.offer(queue, snapshot());
        listening.add(queue);
        return Stream.fromQueue(queue);
      }),
    ),
  );

const openAssistant = (assistant: JocaAssistant) =>
  openApp(`/settings/assistants?assistantId=${assistant.id}&assistantMachine=${ENVIRONMENT_ID}`);

// First in the file: the page's code is only asked for once.
it("waits for the settings page before drawing the assistant's, so that it is drawn once", async () => {
  using _environment = installFakeEnvironment([]);
  using _list = serveAssistants();
  const codigo = Promise.withResolvers<void>();
  codigoDaPagina.aChegar = codigo.promise;
  using _codigo = { [Symbol.dispose]: () => codigo.resolve() };
  await using _app = await openAssistant(rui);
  await expect.element(page.getByText("Loading…")).toBeVisible();

  // Drawn here, it would be drawn anew with the page, losing what was done on it meanwhile.
  expect(document.querySelector("[data-settings-page-scroll]")?.textContent).toBe("Loading…");

  codigo.resolve();
  await expect.element(page.getByRole("heading", { name: "Rui", level: 2 })).toBeVisible();
});

it("does not read a space around the name as a change from another device", async () => {
  using _environment = installFakeEnvironment([]);
  using _list = serveAssistants();
  // Saved, without the spaces, and the answer is lost on the way back.
  using _update = answerRpc(WS_METHODS.jocaAssistantUpdate, (input: JocaAssistantUpdateInput) =>
    keep({ ...nina, name: input.patch.name ?? "", revision: 2 }).pipe(Effect.andThen(Effect.never)),
  );
  await using _app = await openAssistant(nina);
  await userEvent.fill(page.getByRole("textbox", { name: "Name" }), "Nina Sol ");
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect.element(page.getByRole("heading", { name: "Nina Sol", level: 2 })).toBeVisible();

  expect(page.getByText(/changed on another device/).query()).toBeNull();
  // The other fields wait for this one: they would start from a revision that is gone.
  await expect.element(page.getByRole("button", { name: "Use your voice" })).toBeDisabled();
});

it("shows what another device chose, and leaves the refused choice behind", async () => {
  using _environment = installFakeEnvironment([]);
  using _list = serveAssistants();
  const patches: Array<JocaAssistantUpdateInput["patch"]> = [];
  using _update = answerRpc(WS_METHODS.jocaAssistantUpdate, (input: JocaAssistantUpdateInput) => {
    patches.push(input.patch);
    return patches.length === 1
      ? keep({ ...rui, voice: voiced("theirs"), revision: 2 }).pipe(
          Effect.andThen(
            Effect.fail(
              new JocaAssistantsError({
                reason: "conflict",
                detail: "This assistant changed on another device.",
              }),
            ),
          ),
        )
      : keep({ ...rui, voice: voiced("theirs"), revision: 3 });
  });
  await using _app = await openAssistant(rui);
  await page.getByRole("button", { name: "Use your voice" }).click();

  await expect.element(page.getByText(/changed on another device/)).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Use your voice" })).toBeVisible();
  expect(page.getByRole("button", { name: "Try again" }).query()).toBeNull();

  await page.getByRole("switch", { name: /Unstick stopped chats/ }).click();
  await expect.poll(() => patches.length).toBe(2);
  expect(Object.keys(patches[1]!)).toEqual(["proactivity"]);
});

it("saves the good choice when the other is refused, and says which was left out", async () => {
  using _environment = installFakeEnvironment([]);
  using _list = serveAssistants();
  const patches: Array<JocaAssistantUpdateInput["patch"]> = [];
  using _update = answerRpc(WS_METHODS.jocaAssistantUpdate, (input: JocaAssistantUpdateInput) => {
    patches.push(input.patch);
    return "modelSelection" in input.patch
      ? Effect.fail(
          new JocaAssistantsError({ reason: "invalid", detail: "The agent refused this model." }),
        )
      : keep({ ...dora, voice: null, revision: 2 });
  });
  await using _app = await openAssistant(dora);
  await page.getByRole("button", { name: "Use the app's model" }).click();
  await expect.element(page.getByText(/The model wasn't saved/)).toBeVisible();

  await page.getByRole("button", { name: "Use your voice" }).click();

  await expect.poll(() => patches.at(-1)).toEqual({ voice: null });
  await expect.element(page.getByText(/The model wasn't saved/)).toBeVisible();
});

const none = {
  records: 0,
  inputTokens: 0,
  outputTokens: 0,
  cachedInputTokens: 0,
  images: 0,
  durationMs: 0,
  unknownTokenRecords: 0,
  unsureRecords: 0,
};

it("shows what this assistant spent, and nobody else's", async () => {
  using _environment = installFakeEnvironment([]);
  using _list = serveAssistants();
  const asked: Array<string | undefined> = [];
  using _spend = answerRpc(WS_METHODS.jocaSpendSummary, (input: JocaSpendSummaryInput) => {
    asked.push(input.assistantId);
    return Effect.succeed<JocaSpendSummary>({
      from: "2026-03-04",
      to: "2026-03-17",
      groupBy: "feature",
      timeZone: "Europe/Lisbon",
      plan: { ...none, records: 3 },
      paid: { ...none, byCurrency: [], unknownCostRecords: 0, estimatedCostRecords: 0 },
      free: none,
      buckets: [],
      budget: {
        currency: null,
        minorUnits: null,
        action: "stop",
        revision: 0,
        updatedAt: null,
        currentMonthPeriod: "2026-03",
        currentMonthSpentMinorUnits: 0,
        currentMonthReservedMinorUnits: 0,
        currentMonthUnknownCostRecords: 0,
        currentMonthOtherCurrencies: [],
        remainingMinorUnits: null,
        reached: false,
      },
      suspensions: [],
    });
  });
  await using _app = await openAssistant(nina);

  await expect.element(page.getByText("3 uses")).toBeVisible();
  expect(asked).toEqual([nina.id]);
});

it("keeps the warning of a move that may have arrived, and says what stayed behind", async () => {
  const falhou = { _tag: "Failed" as const, error: "The link dropped.", stillStopped: true };
  const mover = vi
    .fn<Parameters<typeof DialogoPassar>[0]["mover"]>()
    .mockResolvedValueOnce({ ...falhou, mayBeThere: false })
    .mockResolvedValue({ ...falhou, mayBeThere: true, chatUnconfirmed: true, leftOut: 3 });
  await using _screen = await render(
    <DialogoPassar
      nome="Nina"
      destinos={[{ environmentId: EnvironmentId.make("portatil"), label: "Portátil" }]}
      mover={mover}
      onFechar={() => {}}
      onPassou={() => {}}
      onFalhou={() => {}}
    />,
  );
  const passar = page.getByRole("button", { name: "Move", exact: true });
  const aviso = () => expect.poll(() => page.getByRole("alert").element().textContent);
  await passar.click();
  await aviso().toContain("It stays stopped here");

  await passar.click();
  await aviso().toContain("It may have arrived on Portátil");
  await aviso().toContain("I couldn't confirm that the whole chat arrived.");
  await aviso().toContain("stayed behind: 3.");
  // Another try could only say it is stopped here, over the warning.
  await expect.element(passar).toBeDisabled();
});

it("says that no model here works in assistants, and nothing about one not set up", async () => {
  using _environment = installFakeEnvironment([], {
    providers: [{ ...CODEX_PROVIDER, installed: false }],
  });
  using _list = serveAssistants();
  await using _app = await openAssistant(nina);

  await expect.element(page.getByText(/No model on this computer works/)).toBeInTheDocument();
  expect(page.getByText(/With Codex or Antigravity/).query()).toBeNull();
});
