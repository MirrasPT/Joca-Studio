// JOCA: REG
import { assert, describe, it } from "@effect/vitest";

import { arvoreDoResultado, nomesPorRef } from "./snapshot.ts";

const ARVORE = [
  "- generic [ref=t3-2-e1]:",
  '  - heading "Carrinho" [level=1] [ref=t3-2-e3]',
  '  - button "Encomendar" [ref=t3-2-e7] [cursor=pointer]',
  '  - link "Ver \\"mais\\"" [ref=t3-2-f1e2]',
].join("\n");

describe("nomesPorRef", () => {
  it("maps each named element's ref to its name", () => {
    assert.deepStrictEqual(
      [...nomesPorRef(ARVORE)],
      [
        ["t3-2-e3", "Carrinho"],
        ["t3-2-e7", "Encomendar"],
        ["t3-2-f1e2", 'Ver "mais"'],
      ],
    );
  });
});

describe("arvoreDoResultado", () => {
  it("finds the tree in structured content or text", () => {
    assert.strictEqual(
      arvoreDoResultado({ structuredContent: { accessibilityTree: ARVORE } }),
      ARVORE,
    );
    assert.strictEqual(arvoreDoResultado({ content: [{ type: "text", text: ARVORE }] }), ARVORE);
    assert.isNull(arvoreDoResultado({ content: [{ type: "image", data: "" }] }));
    assert.isNull(arvoreDoResultado(null));
  });
});
