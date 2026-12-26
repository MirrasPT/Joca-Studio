// JOCA: BARRA-CHATS
import { describe, expect, it } from "vite-plus/test";

import { ThreadId } from "./baseSchemas.ts";
import { eChatDoBot, type JocaChatDoBotInput } from "./jocaBarraChats.ts";

const root = ThreadId.make("root");
const pai = ThreadId.make("parent");
const lineage = { parentThreadId: null, relationshipToParent: null, rootThreadId: root };
const fio = (extra: Partial<JocaChatDoBotInput> = {}): JocaChatDoBotInput => ({
  lineage,
  bot: { promotedAt: null },
  ...extra,
});

describe("eChatDoBot", () => {
  it("is a chat the server launched as a bot, until it is promoted", () => {
    expect(eChatDoBot(fio())).toBe(true);
    expect(eChatDoBot(fio({ bot: { promotedAt: "2026-12-01T10:00:00.000Z" } }))).toBe(false);
  });

  it("is not a chat without the field", () => {
    expect(eChatDoBot({ lineage })).toBe(false);
    expect(eChatDoBot(fio({ bot: null }))).toBe(false);
  });

  it("leaves out subagents, side chats and workflow steps, which no list shows", () => {
    for (const oculto of [
      { ...lineage, parentThreadId: pai, relationshipToParent: "subagent" as const },
      { ...lineage, parentThreadId: pai, sideChat: true },
      { ...lineage, workflowStep: true },
    ]) {
      expect(eChatDoBot(fio({ lineage: oculto }))).toBe(false);
    }
  });
});
