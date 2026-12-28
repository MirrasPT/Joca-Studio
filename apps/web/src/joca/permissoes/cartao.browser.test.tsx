import {
  type JocaNotice,
  type JocaNoticeDecideInput,
  type JocaNoticesSnapshot,
  type JocaRequestReadInput,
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
const title = "Este chat quer usar o cofre";

const whole = `joca_vault_signin: ${"https://loja.exemplo.pt ".repeat(40)}conta ana@exemplo.pt`;
const signIn: JocaNotice = {
  id: "notice-1",
  kind: "needsYou",
  status: "open",
  title,
  body: "joca_vault_signin: https://loja.exemplo.pt",
  createdAt: AT,
  urgent: true,
  quiet: false,
  source: { type: "rule" },
  action: { type: "rule", requestId: "rule-1", threadId: asking.id, actionKind: "send" },
  expiresAt: "2096-03-18T19:12:28.000Z",
};
const cut: JocaNotice = {
  ...signIn,
  body: `${whole.slice(0, 300)}…`,
  incomplete: true,
  hidden: "cut",
};

// What the machine has open, told to whoever listens whenever it changes.
let notices: ReadonlyArray<JocaNotice> = [];
const hearing = new Set<Queue.Queue<JocaNoticesSnapshot>>();
const setNotices = (next: ReadonlyArray<JocaNotice>) => {
  notices = next;
  for (const queue of hearing) Queue.offerUnsafe(queue, { notices, openCount: next.length });
};
const serveNotices = () =>
  answerRpc(WS_METHODS.jocaNoticesSubscribe, () =>
    Stream.unwrap(
      Effect.gen(function* () {
        const queue = yield* Queue.unbounded<JocaNoticesSnapshot>();
        yield* Queue.offer(queue, { notices, openCount: notices.length });
        hearing.add(queue);
        return Stream.fromQueue(queue);
      }),
    ),
  );
const answered: Array<JocaNoticeDecideInput> = [];
const takeAnswers = () => {
  answered.length = 0;
  return answerRpc(WS_METHODS.jocaNoticeDecide, (input: JocaNoticeDecideInput) => {
    answered.push(input);
    setNotices([]);
    return Effect.succeed({ ...signIn, status: "approved" as const });
  });
};
const card = page.getByRole("region", { name: title });

it("asks above the composer before the vault is used, and only for a yes or a no", async () => {
  setNotices([]);
  using _environment = installFakeEnvironment([asking]);
  using _machine = serveNotices();
  using _decide = takeAnswers();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${asking.id}`);

  setNotices([signIn]);
  await expect.element(card.getByRole("button", { name: "Approve" })).toBeVisible();
  expect(
    card
      .getByRole("button")
      .elements()
      .map(({ textContent }) => textContent),
  ).toEqual(["Approve", "Decline"]);
  await card.getByRole("button", { name: "Approve" }).click();

  await expect.element(card).not.toBeInTheDocument();
  expect(answered).toEqual([{ id: "notice-1", seen: "rule-1", decision: "approve" }]);
});

it("offers the yes of a long request only once all of it is there", async () => {
  setNotices([]);
  using _environment = installFakeEnvironment([asking]);
  using _machine = serveNotices();
  using _decide = takeAnswers();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${asking.id}`);
  {
    using _read = answerRpc(WS_METHODS.jocaRequestRead, () => Effect.never);
    setNotices([cut]);
    await expect.element(card.getByText("Loading…")).toBeVisible();
    expect(card.getByRole("button", { name: "Approve" }).query()).toBeNull();
  }
  // Another request, so that it is read again.
  using _read = answerRpc(WS_METHODS.jocaRequestRead, () =>
    Effect.succeed({ text: whole, proof: "proof-1" }),
  );
  setNotices([
    {
      ...cut,
      action: { type: "rule", requestId: "rule-2", threadId: asking.id, actionKind: "send" },
    },
  ]);
  await expect.element(card.getByText("conta ana@exemplo.pt", { exact: false })).toBeVisible();
  await card.getByRole("button", { name: "Approve" }).click();

  await expect.element(card).not.toBeInTheDocument();
  expect(answered).toEqual([
    { id: "notice-1", seen: "rule-2", decision: "approve", proof: "proof-1" },
  ]);
});

it("hides the yes of a request with something hidden until the person asks to see it", async () => {
  setNotices([]);
  using _environment = installFakeEnvironment([asking]);
  using _machine = serveNotices();
  using _decide = takeAnswers();
  const reads: Array<string> = [];
  using _read = answerRpc(WS_METHODS.jocaRequestRead, ({ requestId }: JocaRequestReadInput) => {
    reads.push(requestId);
    return Effect.succeed({ text: whole, proof: "proof-2" });
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${asking.id}`);
  setNotices([{ ...cut, body: "joca_vault_signin: [segredo] …", hidden: "masked" }]);

  const show = card.getByRole("button", { name: "Show all" });
  await expect.element(show).toBeVisible();
  expect(card.getByRole("button", { name: "Approve" }).query()).toBeNull();
  await expect.element(card.getByRole("button", { name: "Decline" })).toBeVisible();
  expect(reads).toEqual([]);

  await show.click();
  await card.getByRole("button", { name: "Approve" }).click();
  await expect.element(card).not.toBeInTheDocument();
  expect(answered).toMatchObject([{ decision: "approve", proof: "proof-2" }]);
});

it("offers only the modes of the provider: there is no YOLO", async () => {
  setNotices([]);
  using _environment = installFakeEnvironment([asking]);
  using _machine = serveNotices();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${asking.id}`);

  // A chat in the default mode keeps its modes in the model picker.
  await page.getByRole("button", { name: "GPT-5.4" }).click();
  await page.getByRole("button", { name: "Permissions: Full access" }).click();
  await expect.element(page.getByRole("menuitemradio", { name: "Full access" })).toBeVisible();
  expect(page.getByRole("menuitemradio", { name: "YOLO" }).query()).toBeNull();
});
