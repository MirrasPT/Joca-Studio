// JOCA: REG
import { assert, describe, it } from "@effect/vitest";
import { JOCA_DEFAULT_ACTION_RULES, type JocaActionRules } from "@t3tools/contracts";

import { aplicarPatch, lerRegrasDoDisco, regraEfetiva } from "./regra.ts";

describe("pay and buy are never allow", () => {
  it("reads the file field by field and never lets pay or buy be allow", () => {
    assert.deepStrictEqual(
      lerRegrasDoDisco({ regras: { pay: "allow", buy: "allow", send: "block" } }),
      { ...JOCA_DEFAULT_ACTION_RULES, pay: "ask", buy: "ask", send: "block" },
    );
    assert.deepStrictEqual(
      lerRegrasDoDisco({ regras: { publish: "maybe", delete: 3 } }),
      JOCA_DEFAULT_ACTION_RULES,
    );
    assert.deepStrictEqual(lerRegrasDoDisco("nonsense"), JOCA_DEFAULT_ACTION_RULES);
    assert.deepStrictEqual(lerRegrasDoDisco(undefined), JOCA_DEFAULT_ACTION_RULES);
  });

  it("ignores a forced allow in a patch", () => {
    const regras = aplicarPatch(JOCA_DEFAULT_ACTION_RULES, { pay: "allow" } as never);
    assert.strictEqual(regras.pay, "ask");
    assert.strictEqual(aplicarPatch(regras, { pay: "block", send: "ask" }).pay, "block");
    assert.strictEqual(aplicarPatch(regras, { pay: "block", send: "ask" }).send, "ask");
  });

  it("answers ask for forced allow rules in memory", () => {
    const forcadas = {
      ...JOCA_DEFAULT_ACTION_RULES,
      pay: "allow",
      buy: "allow",
    } as never as JocaActionRules;
    assert.strictEqual(regraEfetiva(forcadas, "pay"), "ask");
    assert.strictEqual(regraEfetiva(forcadas, "buy"), "ask");
    assert.strictEqual(
      regraEfetiva({ ...forcadas, buy: "block" } as JocaActionRules, "buy"),
      "block",
    );
    assert.strictEqual(regraEfetiva(JOCA_DEFAULT_ACTION_RULES, "send"), "allow");
  });

  it("starts with everything allowed except pay and buy", () => {
    assert.deepStrictEqual(JOCA_DEFAULT_ACTION_RULES, {
      send: "allow",
      delete: "allow",
      publish: "allow",
      pay: "ask",
      buy: "ask",
    });
  });
});
