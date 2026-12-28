import {
  AssistantId,
  EnvironmentId,
  type JocaPermission,
  type JocaPermissionRequest,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import {
  accountAllowed,
  accountInput,
  jocaAvisoDeLeitura,
  jocaChatDeAssistente,
  permissionChoices,
  permissionForVoice,
  readingOf,
  permissionNeedsConfirm,
  permissionProgram,
  permissionRequestsForThread,
  pickChatMode,
  yoloInChat,
} from "./joca-permissoes.ts";

const bia = AssistantId.make("bia");
const curador = AssistantId.make("curador");
const main = ThreadId.make("main");
const bot = ThreadId.make("bot");

const request = (patch: Partial<JocaPermissionRequest>): JocaPermissionRequest => ({
  id: "r1",
  assistantId: bia,
  threadId: bot,
  threadEnvironmentId: null,
  capability: "access",
  target: "browser",
  description: "",
  reason: "permission",
  canAlways: true,
  state: "open",
  createdAt: "2026-12-20T12:00:00.000Z",
  expiresAt: "2026-12-21T12:00:00.000Z",
  ...patch,
});
const access = (
  target: string,
  effect: JocaPermission["effect"],
  capability: JocaPermission["capability"] = "access",
): JocaPermission => ({
  id: `${capability}:${target}`,
  assistantId: bia,
  capability,
  target,
  effect,
  source: "settings",
  grantedBy: "owner",
  grantedAt: "2026-12-20T12:00:00.000Z",
  lastUsedAt: null,
});

it("shows a request in the chat that asked and in its assistant's own chat only", () => {
  const assistants = [
    { id: bia, mainThreadId: main },
    { id: curador, mainThreadId: ThreadId.make("other-main") },
  ];
  const requests = [
    request({ id: "late", createdAt: "2026-12-20T13:00:00.000Z" }),
    request({}),
    request({ id: "answered", state: "approved" }),
    request({ id: "other-machine", threadEnvironmentId: EnvironmentId.make("vps") }),
  ];
  const shown = (threadId: ThreadId, now = "2026-12-20T14:00:00.000Z") =>
    permissionRequestsForThread(requests, assistants, threadId, Date.parse(now)).map(
      ({ id }) => id,
    );
  expect(shown(bot)).toEqual(["r1", "late"]);
  expect(shown(bot, "2026-12-21T12:00:00.000Z")).toEqual([]);
  expect(shown(main)).toEqual(["r1", "other-machine", "late"]);
  expect(shown(ThreadId.make("other-main"))).toEqual([]);

  const spoken = (now: string) =>
    permissionForVoice(requests, bot, Date.parse(now))?.request.id ?? null;
  expect(spoken("2026-12-20T14:00:00.000Z")).toBe("r1");
  expect(spoken("2026-12-21T12:00:00.000Z")).toBeNull();
});

it("never offers for good what can only be allowed once", () => {
  expect(permissionChoices({ canAlways: false, description: "" })).toEqual(["once", "decline"]);
  expect(permissionChoices({ canAlways: false, description: "", onlyDecline: true })).toEqual([
    "decline",
  ]);
});

it("offers «always in this chat» only when the server says what it covers, and once it was read", () => {
  const asked = { canAlways: false, description: "Bash: node a.mjs", chatAlways: "Run scripts" };
  expect(permissionChoices(asked)).toEqual(["once", "chat", "decline"]);
  expect(permissionChoices({ ...asked, canAlways: true })).toEqual([
    "once",
    "chat",
    "always",
    "decline",
  ]);
  expect(permissionChoices({ ...asked, hidden: "masked" })).toEqual(["decline"]);
});

it("never approves paying, buying or deleting with one tap", () => {
  for (const capability of ["pay", "buy", "delete"] as const) {
    expect(permissionNeedsConfirm({ capability }, "once")).toBe(true);
    expect(permissionNeedsConfirm({ capability }, "always")).toBe(true);
    expect(permissionNeedsConfirm({ capability }, "decline")).toBe(false);
  }
  for (const capability of ["send", "publish", "access"] as const) {
    expect(permissionNeedsConfirm({ capability }, "once")).toBe(false);
  }
});

it("turns off one account of an assistant that has them all", () => {
  const all = [access("*", "allow"), access("*", "allow", "publish")];
  expect(accountAllowed(all, "loja")).toBe(true);
  expect(accountInput(bia, "loja", false, all)).toMatchObject({ effect: "deny" });
  expect(accountAllowed([...all, access("connection:loja", "deny")], "loja")).toBe(false);
  expect(accountAllowed([...all, access("connection:loja", "deny")], "casa")).toBe(true);
  const own = [access("connection:loja", "allow")];
  expect(accountInput(bia, "loja", false, own)).toMatchObject({ effect: "ask" });
  expect(accountAllowed([access("*", "allow", "publish")], "loja")).toBe(false);
});

it("names a program and the project it is allowed in", () => {
  expect(
    ["npm:test@/dev/shop", "npm:run build:web@C:\\dev\\shop", "yt-dlp", "unread", ""].map(
      permissionProgram,
    ),
  ).toEqual([
    { program: "npm test", folder: "shop" },
    { program: "npm run build:web", folder: "shop" },
    { program: "yt-dlp", folder: null },
    null,
    null,
  ]);
});

it("warns for every provider but Claude, naming those the sentence does not", () => {
  const of = (driver: string) =>
    jocaAvisoDeLeitura({
      driver: ProviderDriverKind.make(driver),
      instanceId: ProviderInstanceId.make(driver),
      displayName: driver === "opencode" ? "OpenCode" : undefined,
    });
  expect(["claudeAgent", "codex", "antigravity", "opencode", "cursor"].map(of)).toEqual([
    null,
    { provider: null },
    { provider: null },
    { provider: "OpenCode" },
    { provider: "Grok Build", outOfAssistants: true },
  ]);
});

it("knows an assistant's chats and bots from the rest", () => {
  const here = EnvironmentId.make("here");
  const away = EnvironmentId.make("away");
  const folder = ProjectId.make("folder");
  const homes = [{ environmentId: here, mainThreadId: main, projectId: folder }];
  const chat = { environmentId: here, threadId: bot, projectId: null, launcher: null };
  expect(
    [
      { ...chat, threadId: main },
      { ...chat, projectId: folder },
      { ...chat, environmentId: away, launcher: { environmentId: here, threadId: main } },
      chat,
      { ...chat, environmentId: away, threadId: main },
    ].map((candidate) => jocaChatDeAssistente(homes, candidate)),
  ).toEqual([true, true, true, false, false]);
});

it("offers only «no» until all of the request was shown", () => {
  const cut = { canAlways: true, description: "Bash: TOKEN=[segredo] rm -rf …" };
  expect(permissionChoices(cut, true)).toEqual(["decline"]);
  const masked = { ...cut, hidden: "masked" as const };
  const card = { text: masked.description, hidden: masked.hidden };
  const before = readingOf(card, false, null);
  expect(before).toMatchObject({ text: card.text, shown: false, canShow: true, proof: {} });
  expect(permissionChoices(masked, before.shown)).toEqual(["decline"]);

  const whole = { text: "Bash: TOKEN=~/Documentos rm -rf $TOKEN", proof: "p" };
  const after = readingOf(card, true, whole);
  expect(after).toEqual({ text: whole.text, shown: true, canShow: false, proof: { proof: "p" } });
  expect(permissionChoices(masked, after.shown)).toEqual(["once", "always", "decline"]);

  // Whole, but more unseen characters than a card draws: it would drop the middle.
  const text = `${"a\u200B".repeat(2001)} rm -rf ~/Documentos ${"b".repeat(4100)}`;
  expect(readingOf(card, true, { text, proof: "p" })).toMatchObject({ shown: false, proof: {} });
});

it("offers YOLO mode in a chat that exists, on a machine that knows it, and explains it once", async () => {
  expect(yoloInChat(undefined, main)).toBeNull();
  expect(yoloInChat({ threadIds: [], known: false }, null)).toBeNull();
  expect(yoloInChat({ threadIds: [bot], known: true }, main)).toEqual({
    on: false,
    explain: false,
  });

  const pick = async (
    yolo: { readonly on: boolean; readonly explain: boolean },
    picked: "auto" | "full-access" | "yolo",
    answers: { readonly understood?: boolean; readonly taken?: boolean } = {},
  ) => {
    const done: Array<string> = [];
    await pickChatMode<"auto" | "full-access">({
      yolo,
      picked,
      current: "auto",
      explain: async () => {
        done.push("explain");
        return answers.understood ?? true;
      },
      setYolo: async (on) => {
        done.push(`yolo ${on}`);
        return answers.taken ?? true;
      },
      setMode: (mode) => done.push(mode),
    });
    return done;
  };
  const first = { on: false, explain: true };
  const on = { on: true, explain: false };
  expect(await pick(first, "yolo")).toEqual(["explain", "yolo true"]);
  expect(await pick(first, "yolo", { understood: false })).toEqual(["explain"]);
  expect(await pick({ on: false, explain: false }, "yolo")).toEqual(["yolo true"]);
  expect(await pick(on, "auto")).toEqual(["yolo false"]);
  expect(await pick(on, "full-access")).toEqual(["yolo false", "full-access"]);
  expect(await pick(on, "full-access", { taken: false })).toEqual(["yolo false"]);
  expect(await pick(first, "full-access")).toEqual(["full-access"]);
});
