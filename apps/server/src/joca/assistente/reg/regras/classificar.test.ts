// JOCA: REG
import { assert, describe, it } from "@effect/vitest";

import { classificarPedidoDoFornecedor } from "./classificar.ts";

describe("classificarPedidoDoFornecedor", () => {
  it("reads commands by terminal patterns and the rest by name", () => {
    assert.strictEqual(
      classificarPedidoDoFornecedor({ requestKind: "command", prompt: "rm -rf ~/x" }),
      "delete",
    );
    assert.strictEqual(
      classificarPedidoDoFornecedor({ requestKind: "permission", appName: "send_message" }),
      "send",
    );
    assert.strictEqual(
      classificarPedidoDoFornecedor({ requestKind: "command", prompt: "ls" }),
      null,
    );
  });
});
