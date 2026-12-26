import { assert, describe, it } from "@effect/vitest";

import { compararGmail, type MensagemGmail, pesquisaDoGmail } from "./gmail.ts";

const mensagem = (id: string, assunto = `Assunto ${id}`): MensagemGmail => ({
  id,
  de: "Joana <joana@hotel.pt>",
  assunto,
  em: "Wed, 3 Dec 2026 10:00:00 +0000",
  trecho: "Seguem as alterações.",
});

describe("pesquisaDoGmail", () => {
  it("keeps to the last two days, of the inbox or of the owner's query", () => {
    assert.strictEqual(
      pesquisaDoGmail({ kind: "gmail", account: "personal" }),
      "in:inbox newer_than:2d",
    );
    assert.strictEqual(
      pesquisaDoGmail({ kind: "gmail", account: "trabalho", query: "from:joana OR encomenda" }),
      "(from:joana OR encomenda) newer_than:2d",
    );
  });
});

describe("compararGmail", () => {
  it("only remembers the messages on the first run", () => {
    const primeira = compararGmail(null, [mensagem("a"), mensagem("b")]);
    assert.isFalse(primeira.fire);
    assert.deepStrictEqual(primeira.state, { vistos: ["a", "b"] });
  });

  it("fires only with the messages not seen before, one item each", () => {
    const { state } = compararGmail(null, [mensagem("a")]);
    assert.isFalse(compararGmail(state, [mensagem("a")]).fire);
    const novo = compararGmail(state, [mensagem("c", "Orçamento"), mensagem("a")]);
    assert.isTrue(novo.fire);
    assert.deepStrictEqual(novo.itens, [
      {
        id: "gmail:c",
        de: "Joana <joana@hotel.pt>",
        assunto: "Orçamento",
        resumo: "Seguem as alterações.",
      },
    ]);
    assert.include(novo.message, "Assunto: Orçamento");
    assert.deepStrictEqual(novo.state, { vistos: ["c", "a"] });
  });

  it("keeps at most 200 ids, newest first", () => {
    const muitas = Array.from({ length: 250 }, (_, i) => mensagem(`m${i}`));
    const { state } = compararGmail({ vistos: [] }, muitas);
    const vistos = (state as { vistos: string[] }).vistos;
    assert.strictEqual(vistos.length, 200);
    assert.strictEqual(vistos[0], "m0");
  });
});
