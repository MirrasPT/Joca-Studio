import {
  AssistantId,
  EnvironmentId,
  type JocaPermission,
  type JocaPermissionRequest,
  ThreadId,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import {
  accountAllowed,
  accountInput,
  permissionForVoice,
  permissionProgram,
  readingOf,
} from "./joca-permissoes.ts";

const bia = AssistantId.make("bia");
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

it("speaks of the oldest request a chat on an older machine still waits on, never past its time", () => {
  const requests = [
    request({ id: "late", createdAt: "2026-12-20T13:00:00.000Z" }),
    request({ byVoice: true }),
    request({ id: "answered", state: "approved" }),
    request({ id: "other-machine", threadEnvironmentId: EnvironmentId.make("vps") }),
  ];
  const spoken = (now: string, from = requests) => permissionForVoice(from, bot, Date.parse(now));
  const during = "2026-12-20T14:00:00.000Z";
  expect(spoken(during)).toMatchObject({ request: { id: "r1" }, byVoice: true });
  expect(spoken("2026-12-21T12:00:00.000Z")).toBeNull();
  for (const capability of ["pay", "buy", "delete"] as const) {
    expect(spoken(during, [request({ capability, byVoice: true })])).toMatchObject({
      byVoice: false,
    });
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

it("takes a yes only once all of the request was shown", () => {
  const card = { text: "Bash: TOKEN=[segredo] rm -rf …", hidden: "masked" as const };
  expect(readingOf(card, false, null)).toMatchObject({
    text: card.text,
    shown: false,
    canShow: true,
    proof: {},
  });

  const whole = { text: "Bash: TOKEN=~/Documentos rm -rf $TOKEN", proof: "p" };
  expect(readingOf(card, true, whole)).toEqual({
    text: whole.text,
    shown: true,
    canShow: false,
    proof: { proof: "p" },
  });

  // Whole, but more unseen characters than a card draws: it would drop the middle.
  const text = `${"a\u200B".repeat(2001)} rm -rf ~/Documentos ${"b".repeat(4100)}`;
  expect(readingOf(card, true, { text, proof: "p" })).toMatchObject({ shown: false, proof: {} });
});
