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
  type JocaChatYoloSetInput,
  type JocaYoloChats,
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
// Undefined on a machine from before the mode.
let yolo: JocaYoloChats | undefined;
const snapshot = (): JocaPermissionsSnapshot => ({
  permissions: [],
  requests: open,
  ...(yolo === undefined ? {} : { yolo }),
});
const setOpen = (requests: ReadonlyArray<JocaPermissionRequest>) => {
  open = requests;
  for (const queue of listening) Queue.offerUnsafe(queue, snapshot());
};

const setYolo = (next: JocaYoloChats | undefined) => {
  yolo = next;
  setOpen(open);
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

it("allows a kind of action always in this chat, saying which", async () => {
  setNotices([]);
  setOpen([]);
  using _environment = installFakeEnvironment([asking, permanent]);
  using _machine = serveMachine();
  const run: JocaPermissionRequest = {
    ...purchase,
    capability: "access",
    target: "programs:unread",
    description: "Bash: node build.mjs",
    reason: "permission",
    chatAlways: "Run scripts in Site",
  };
  const answers: Array<JocaPermissionDecideInput> = [];
  using _decide = answerRpc(WS_METHODS.jocaPermissionDecide, (input: JocaPermissionDecideInput) => {
    answers.push(input);
    setOpen([]);
    return Effect.succeed({ request: { ...run, state: "approved" } });
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${asking.id}`);
  setOpen([run]);

  await expect.element(page.getByText("Always in this chat: Run scripts in Site.")).toBeVisible();
  const always = page.getByRole("button", { name: "Always allow in this chat" });
  await always.click();

  await expect.element(always).not.toBeInTheDocument();
  expect(answers).toEqual([{ requestId: run.id, decision: "chat" }]);
});

it("offers the same on a rule's card, and says when it is asked every time", async () => {
  setOpen([]);
  setNotices([]);
  using _environment = installFakeEnvironment([asking, permanent]);
  using _machine = serveMachine();
  const { incomplete: _incomplete, hidden: _hidden, ...whole } = push;
  const send: JocaNotice = {
    ...whole,
    title: "A chat asks to send",
    body: "curl -d @a.json https://exemplo.pt",
    action: { type: "rule", requestId: "rule-2", threadId: asking.id, actionKind: "send" },
    chatAlways: "Send to exemplo.pt",
  };
  const answers: Array<JocaNoticeDecideInput> = [];
  using _decide = answerRpc(WS_METHODS.jocaNoticeDecide, (input: JocaNoticeDecideInput) => {
    answers.push(input);
    const answered = { ...send, status: "approved" as const };
    setNotices([{ ...whole, body: "git push origin main", everyTime: true }]);
    return Effect.succeed(answered);
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${asking.id}`);
  setNotices([send]);

  await expect.element(page.getByText("Always in this chat: Send to exemplo.pt.")).toBeVisible();
  const always = page.getByRole("button", { name: "Always allow in this chat" });
  await always.click();

  await expect.element(page.getByText("This is asked every time.")).toBeVisible();
  expect(always.query()).toBeNull();
  expect(answers).toEqual([{ id: send.id, seen: "rule-2", decision: "approve", scope: "chat" }]);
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

const openModes = async () => {
  const chip = page.getByRole("button", { name: "Permissions: YOLO" });
  if (chip.query() !== null) return chip.click();
  // A chat in the default mode keeps its modes in the model picker.
  await page.getByRole("button", { name: "GPT-5.4" }).click();
  await page.getByRole("button", { name: "Permissions: Full access" }).click();
};
const pickMode = async (name: string) => {
  await openModes();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
};

it("turns YOLO mode on in one chat, explains it once, and turns it off with another mode", async () => {
  setOpen([]);
  setNotices([]);
  setYolo({ threadIds: [], known: false });
  using _environment = installFakeEnvironment([asking, permanent]);
  using _machine = serveMachine();
  const asked: Array<JocaChatYoloSetInput> = [];
  using _set = answerRpc(WS_METHODS.jocaChatYoloSet, (input: JocaChatYoloSetInput) => {
    asked.push(input);
    const next = { threadIds: input.on ? [input.threadId] : [], known: true };
    setYolo(next);
    return Effect.succeed({ yolo: next });
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${asking.id}`);

  await pickMode("YOLO");
  const question = page.getByRole("alertdialog", { name: "Turn on YOLO mode?" });
  await expect
    .element(question.getByText("Publishing and deleting go ahead", { exact: false }))
    .toBeVisible();
  await question.getByRole("button", { name: "Cancel" }).click();
  expect(asked).toEqual([]);
  await pickMode("YOLO");
  await question.getByRole("button", { name: "Confirm" }).click();
  await expect.element(page.getByRole("button", { name: "Permissions: YOLO" })).toBeVisible();

  await pickMode("Full access");
  await expect
    .element(page.getByRole("button", { name: "Permissions: YOLO" }))
    .not.toBeInTheDocument();
  await pickMode("YOLO");
  // The model picker stays open and names the mode too.
  await expect
    .element(page.getByRole("button", { name: "Permissions: YOLO" }).first())
    .toBeVisible();
  expect(question.query()).toBeNull();
  expect(asked.map(({ on }) => on)).toEqual([true, false, true]);
  setYolo(undefined);
});

it("does not offer YOLO mode on a machine that has none", async () => {
  setOpen([]);
  setNotices([]);
  setYolo(undefined);
  using _environment = installFakeEnvironment([asking, permanent]);
  using _machine = serveMachine();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${asking.id}`);

  await openModes();
  await expect.element(page.getByRole("menuitemradio", { name: "Full access" })).toBeVisible();
  expect(page.getByRole("menuitemradio", { name: "YOLO" }).query()).toBeNull();
});

it("asks whether an order of another chat counts, with only that yes and a no", async () => {
  setOpen([]);
  setNotices([]);
  using _environment = installFakeEnvironment([asking, permanent]);
  using _machine = serveMachine();
  const { incomplete: _incomplete, hidden: _hidden, ...whole } = push;
  const title = "O chat «Vendas» pediu isto a este chat. Confirmas?";
  const order: JocaNotice = {
    ...whole,
    title,
    body: "Publica a versão nova da loja e apaga a pasta de testes antiga. A chave é [segredo].",
    action: {
      type: "rule",
      requestId: "order-1",
      threadId: asking.id,
      actionKind: "send",
      order: true,
    },
  };
  const answers: Array<JocaNoticeDecideInput> = [];
  using _decide = answerRpc(WS_METHODS.jocaNoticeDecide, (input: JocaNoticeDecideInput) => {
    answers.push(input);
    setNotices([]);
    return Effect.succeed({ ...order, status: "approved" as const });
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${asking.id}`);
  setNotices([order]);
  const card = page.getByRole("region", { name: title });
  const confirm = card.getByRole("button", { name: "Confirm this order" });
  await expect.element(confirm).toBeVisible();
  expect(
    card
      .getByRole("button")
      .elements()
      .map(({ textContent }) => textContent),
  ).toEqual(["Confirm this order", "No"]);

  await confirm.click();

  await expect.element(card).not.toBeInTheDocument();
  expect(answers).toEqual([{ id: order.id, seen: "order-1", decision: "approve" }]);
});
