// JOCA: COFRE-SRV
import { assert, describe, it } from "@effect/vitest";

import { desafio, novoNonce, verificarAssinatura } from "./aprovacao.ts";
import { parDeTeste } from "./testkit.ts";

describe("aprovação assinada", () => {
  const texto = desafio({
    tipo: "pagamento",
    id: "p1",
    resumo: "12,50 EUR em loja.pt com Visa ••4242",
    nonce: novoNonce(),
  });

  it("writes five lines starting with the prefix", () => {
    const linhas = texto.split("\n");
    assert.strictEqual(linhas.length, 5);
    assert.strictEqual(linhas[0], "joca-cofre-aprovacao-v1");
    assert.strictEqual(linhas[1], "pagamento");
  });

  it("accepts only a P-256 r‖s signature over the exact challenge by the same device", () => {
    const aparelho = parDeTeste();
    const outro = parDeTeste();
    assert.isTrue(verificarAssinatura(aparelho.jwk, texto, aparelho.assinar(texto)));
    assert.isFalse(verificarAssinatura(aparelho.jwk, `${texto}x`, aparelho.assinar(texto)));
    assert.isFalse(verificarAssinatura(outro.jwk, texto, aparelho.assinar(texto)));
    assert.isFalse(verificarAssinatura(aparelho.jwk, texto, ""));
    assert.isFalse(verificarAssinatura(aparelho.jwk, texto, aparelho.assinar(texto, "der")));
    assert.isFalse(verificarAssinatura({ ...aparelho.jwk, x: "nada" }, texto, "abc"));
  });
});
