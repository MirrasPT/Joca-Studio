import {
  AssistantId,
  type JocaNotice,
  type JocaNoticeDecideInput,
  type JocaNoticesSnapshot,
  type JocaAssistant,
  type JocaAssistantsSnapshot,
  type JocaPermissionDecideInput,
  type JocaRequestReadInput,
  type JocaPermissionRequest,
  type JocaPermissionsSnapshot,
  WS_METHODS,
} from "@t3tools/contracts";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

// The route loads it lazily, and its first transform outlasts a test.
import "~/components/ChatView";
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
const asking = threadWithHistory("asking", 1);
const permanent = threadWithHistory("permanent", 1);

const bia: JocaAssistant = {
  id: AssistantId.make("5b0d7f3a-2f6e-4a53-9a55-1c9a5f1f0b11"),
  environmentId: ENVIRONMENT_ID,
  name: "Bia",
  state: "ready",
  origin: "created",
  projectId: PROJECT_ID,
  mainThreadId: permanent.id,
  image: null,
  voice: null,
  modelSelection: null,
  proactivity: null,
  revision: 1,
  createdAt: AT,
  updatedAt: AT,
};

const purchase: JocaPermissionRequest = {
  id: "request-1",
  assistantId: bia.id,
  threadId: asking.id,
  threadEnvironmentId: null,
  capability: "buy",
  target: "*",
  description: "Two tickets for Saturday",
  reason: "purchase",
  canAlways: false,
  state: "open",
  createdAt: AT,
  expiresAt: "2096-03-18T19:12:28.000Z",
};

const deletion: JocaPermissionRequest = {
  ...purchase,
  id: "request-2",
  capability: "delete",
  target: "files",
  description: "The old invoices folder",
  reason: "permission",
  canAlways: true,
};

// What the machine has open, told to whoever listens whenever it changes.
let open: ReadonlyArray<JocaPermissionRequest> = [];
const listening = new Set<Queue.Queue<JocaPermissionsSnapshot>>();
const snapshot = (): JocaPermissionsSnapshot => ({ permissions: [], requests: open });
const setOpen = (requests: ReadonlyArray<JocaPermissionRequest>) => {
  open = requests;
  for (const queue of listening) Queue.offerUnsafe(queue, snapshot());
};

let notices: ReadonlyArray<JocaNotice> = [];
const hearing = new Set<Queue.Queue<JocaNoticesSnapshot>>();
const setNotices = (next: ReadonlyArray<JocaNotice>) => {
  notices = next;
  for (const queue of hearing) Queue.offerUnsafe(queue, { notices, openCount: next.length });
};

const serveMachine = () => {
  const bell = answerRpc(WS_METHODS.jocaNoticesSubscribe, () =>
    Stream.unwrap(
      Effect.gen(function* () {
        const queue = yield* Queue.unbounded<JocaNoticesSnapshot>();
        yield* Queue.offer(queue, { notices, openCount: notices.length });
        hearing.add(queue);
        return Stream.fromQueue(queue);
      }),
    ),
  );
  const assistants = answerRpc(WS_METHODS.jocaAssistantsSubscribe, () =>
    Stream.concat(
      Stream.succeed<JocaAssistantsSnapshot>({
        assistants: [bia],
        suspendedAt: null,
        import: null,
      }),
      Stream.never,
    ),
  );
  const permissions = answerRpc(WS_METHODS.jocaPermissionsSubscribe, () =>
    Stream.unwrap(
      Effect.gen(function* () {
        const queue = yield* Queue.unbounded<JocaPermissionsSnapshot>();
        yield* Queue.offer(queue, snapshot());
        listening.add(queue);
        return Stream.fromQueue(queue);
      }),
    ),
  );
  return {
    [Symbol.dispose]: () => {
      bell[Symbol.dispose]();
      permissions[Symbol.dispose]();
      assistants[Symbol.dispose]();
    },
  };
};

it("asks above the composer of the chat that asked, and an answer takes the card away", async () => {
  setOpen([purchase]);
  using _environment = installFakeEnvironment([asking, permanent]);
  using _machine = serveMachine();
  const answers: Array<JocaPermissionDecideInput> = [];
  using _decide = answerRpc(WS_METHODS.jocaPermissionDecide, (input: JocaPermissionDecideInput) => {
    answers.push(input);
    setOpen([]);
    return Effect.succeed({ request: { ...purchase, state: "approved" } });
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${asking.id}`);

  await expect.element(page.getByText("Bia wants to buy something")).toBeVisible();
  // Money is only ever allowed once.
  expect(page.getByRole("button", { name: "From now on" }).query()).toBeNull();
  await page.getByRole("button", { name: "Just this once" }).click();

  // Money takes a second tap, with the whole request still on screen.
  await expect.element(page.getByRole("button", { name: "Confirm" })).toBeVisible();
  await expect.element(page.getByText("Two tickets for Saturday")).toBeVisible();
  expect(answers).toEqual([]);
  await page.getByRole("button", { name: "Confirm" }).click();

  await expect.element(page.getByText("Bia wants to buy something")).not.toBeInTheDocument();
  expect(answers).toEqual([{ requestId: purchase.id, decision: "once" }]);
});

it("takes two taps to delete for good, and a double click is not two taps", async () => {
  setOpen([]);
  using _environment = installFakeEnvironment([asking, permanent]);
  using _machine = serveMachine();
  const answers: Array<JocaPermissionDecideInput> = [];
  using _decide = answerRpc(WS_METHODS.jocaPermissionDecide, (input: JocaPermissionDecideInput) => {
    answers.push(input);
    setOpen([]);
    return Effect.succeed({ request: { ...deletion, state: "used" } });
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${asking.id}`);
  setOpen([deletion]);
  const always = page.getByRole("button", { name: "From now on" });
  await expect.element(always).toBeVisible();
  const clicked = always.element().getBoundingClientRect();

  await always.dblClick();

  const confirm = page.getByRole("button", { name: "Confirm" });
  await expect.element(confirm).toBeVisible();
  const box = confirm.element().getBoundingClientRect();
  expect(
    box.bottom <= clicked.top ||
      box.top >= clicked.bottom ||
      box.right <= clicked.left ||
      box.left >= clicked.right,
  ).toBe(true);
  await page.getByRole("button", { name: "Back" }).click();
  await expect.element(confirm).not.toBeInTheDocument();
  await always.click();
  await confirm.click();

  await expect.element(confirm).not.toBeInTheDocument();
  expect(answers).toEqual([{ requestId: deletion.id, decision: "always" }]);
});

it("starts over when the request changes between the two taps", async () => {
  setOpen([]);
  using _environment = installFakeEnvironment([asking, permanent]);
  using _machine = serveMachine();
  const answers: Array<JocaPermissionDecideInput> = [];
  using _decide = answerRpc(WS_METHODS.jocaPermissionDecide, (input: JocaPermissionDecideInput) => {
    answers.push(input);
    return Effect.succeed({ request: { ...purchase, state: "approved" } });
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${asking.id}`);
  setOpen([purchase]);
  await page.getByRole("button", { name: "Just this once" }).click();
  await expect.element(page.getByRole("button", { name: "Confirm" })).toBeVisible();

  // Answered elsewhere, or expired: the next one in line starts from its first step.
  setOpen([deletion]);

  await expect.element(page.getByText("The old invoices folder")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Just this once" })).toBeVisible();
  expect(page.getByRole("button", { name: "Confirm" }).query()).toBeNull();
  expect(answers).toEqual([]);
});

it("asks in the assistant's own chat too, until another place answers", async () => {
  using _environment = installFakeEnvironment([asking, permanent]);
  using _machine = serveMachine();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${permanent.id}`);
  // The app may still be listening since the test before, so the request is told, not just served.
  setOpen([purchase]);
  await expect.element(page.getByText("Bia wants to buy something")).toBeVisible();

  setOpen([]);

  await expect.element(page.getByText("Bia wants to buy something")).not.toBeInTheDocument();
});

const wholePush = `git commit -m "Merge ${"text ".repeat(300)}" && git push origin main && echo end`;
const push: JocaNotice = {
  id: "notice-1",
  kind: "needsYou",
  status: "open",
  title: "A chat asks to publish",
  body: `${wholePush.slice(0, 300)}…`,
  incomplete: true,
  hidden: "cut",
  createdAt: AT,
  urgent: true,
  quiet: false,
  source: { type: "rule" },
  action: { type: "rule", requestId: "rule-1", threadId: asking.id, actionKind: "publish" },
  expiresAt: "2096-03-18T19:12:28.000Z",
};

it("shows a normal chat its whole push request, and approves it there", async () => {
  setOpen([]);
  using _environment = installFakeEnvironment([asking, permanent]);
  using _machine = serveMachine();
  // Only long, with nothing hidden: the card gets the rest by itself.
  using _read = answerRpc(WS_METHODS.jocaRequestRead, () =>
    Effect.succeed({ text: wholePush, proof: "proof-1" }),
  );
  const answers: Array<JocaNoticeDecideInput> = [];
  using _decide = answerRpc(WS_METHODS.jocaNoticeDecide, (input: JocaNoticeDecideInput) => {
    answers.push(input);
    const answered = { ...push, status: "approved" as const };
    setNotices([answered]);
    return Effect.succeed(answered);
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${asking.id}`);

  setNotices([push]);
  const card = page.getByRole("region", { name: "A chat asks to publish" });
  await expect
    .element(card.getByText("&& git push origin main && echo end", { exact: false }))
    .toBeVisible();
  await card.getByRole("button", { name: "Approve" }).click();

  await expect.element(card).not.toBeInTheDocument();
  expect(answers).toEqual([
    { id: "notice-1", seen: "rule-1", decision: "approve", proof: "proof-1" },
  ]);
});

it("says it is loading while the rest of a request is on its way", async () => {
  setOpen([]);
  setNotices([]);
  using _environment = installFakeEnvironment([asking, permanent]);
  using _machine = serveMachine();
  using _read = answerRpc(WS_METHODS.jocaRequestRead, () => Effect.never);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${asking.id}`);

  setNotices([push]);

  const card = page.getByRole("region", { name: "A chat asks to publish" });
  await expect.element(card.getByText("Loading…")).toBeVisible();
  expect(card.getByRole("button", { name: "Approve" }).query()).toBeNull();
});

it("hides the yes of a request with something hidden until all of it is shown", async () => {
  setOpen([]);
  setNotices([]);
  using _environment = installFakeEnvironment([asking, permanent]);
  using _machine = serveMachine();
  const command = "token=~/Documents; rm -rf $token";
  const reads: Array<string> = [];
  using _read = answerRpc(WS_METHODS.jocaRequestRead, ({ requestId }: JocaRequestReadInput) => {
    reads.push(requestId);
    return Effect.succeed({ text: `Bash: ${command}`, proof: "proof-2" });
  });
  const answers: Array<JocaPermissionDecideInput> = [];
  using _decide = answerRpc(WS_METHODS.jocaPermissionDecide, (input: JocaPermissionDecideInput) => {
    answers.push(input);
    setOpen([]);
    return Effect.succeed({ request: { ...deletion, state: "approved" } });
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${asking.id}`);
  setOpen([
    { ...deletion, description: "Bash: token=[segredo]; rm -rf $token …", hidden: "masked" },
  ]);

  const show = page.getByRole("button", { name: "Show all" });
  await expect.element(show).toBeVisible();
  const once = page.getByRole("button", { name: "Just this once" });
  expect(once.query()).toBeNull();
  await expect.element(page.getByRole("button", { name: "No", exact: true })).toBeVisible();
  expect(reads).toEqual([]);

  await show.click();

  await expect.element(page.getByText(command, { exact: false })).toBeVisible();
  await expect.element(show).not.toBeInTheDocument();
  await once.click();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect.element(once).not.toBeInTheDocument();
  expect(answers).toEqual([{ requestId: deletion.id, decision: "once", proof: "proof-2" }]);
});
