// JOCA: REG
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  JOCA_DEFAULT_ACTION_RULES,
  JocaActionRules,
  JocaActionRulesPatch,
  JocaCardLimits,
  JocaLogEntry,
} from "./jocaRegisto.ts";
import { JocaNotice } from "./jocaRotinas.ts";

const decodeRules = Schema.decodeUnknownSync(JocaActionRules);
const decodePatch = Schema.decodeUnknownSync(JocaActionRulesPatch);
const decodeEntry = Schema.decodeUnknownSync(JocaLogEntry);
const decodeLimits = Schema.decodeSync(JocaCardLimits);
const decodeNotice = Schema.decodeUnknownSync(JocaNotice);

describe("JOCA action rules", () => {
  it("never decode pay or buy as allow", () => {
    expect(() => decodePatch({ pay: "allow" })).toThrow();
    expect(() => decodePatch({ buy: "allow" })).toThrow();
    expect(() => decodeRules({ ...JOCA_DEFAULT_ACTION_RULES, pay: "allow" })).toThrow();
    expect(() => decodeRules({ ...JOCA_DEFAULT_ACTION_RULES, buy: "allow" })).toThrow();
    expect(decodePatch({ send: "allow", pay: "block" })).toEqual({ send: "allow", pay: "block" });
  });

  it("default to allow except pay and buy, which ask", () => {
    expect(JOCA_DEFAULT_ACTION_RULES).toEqual({
      send: "allow",
      delete: "allow",
      publish: "allow",
      pay: "ask",
      buy: "ask",
    });
    expect(decodeRules(JOCA_DEFAULT_ACTION_RULES)).toEqual(JOCA_DEFAULT_ACTION_RULES);
  });
});

describe("JOCA log entries and limits", () => {
  it("decode an entry with a payment and reject a bad currency", () => {
    const entry = {
      id: "e1",
      at: "2026-11-30T10:00:00.000Z",
      origin: { type: "owner" },
      kind: "payment",
      action: "pagou",
      actionKind: "pay",
      result: "ok",
      payment: { paymentId: "p1", cardId: "c1", amountMinor: 1250, currency: "EUR", state: "paid" },
    };
    expect(decodeEntry(entry)).toEqual(entry);
    expect(() =>
      decodeLimits({
        currency: "eur",
        perPaymentMinor: 1,
        perMonthMinor: 2,
      }),
    ).toThrow();
  });

  it("accept rule and spendLimit notice actions", () => {
    const base = {
      id: "a1",
      kind: "needsYou",
      status: "open",
      title: "O JOCA pede para publicar",
      body: "git push",
      createdAt: "2026-11-30T10:00:00.000Z",
      urgent: true,
      quiet: false,
    };
    const rule = {
      ...base,
      source: { type: "rule" },
      action: { type: "rule", requestId: "r1", threadId: "t1", actionKind: "publish" },
    };
    const spend = {
      ...base,
      source: { type: "spend" },
      action: { type: "spendLimit", cardId: "c1" },
    };
    expect(decodeNotice(rule)).toEqual(rule);
    expect(decodeNotice(spend)).toEqual(spend);
  });
});
