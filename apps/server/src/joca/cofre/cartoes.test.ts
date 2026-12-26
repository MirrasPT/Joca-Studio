// JOCA: COFRE-SRV
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import {
  digitosCandidatos,
  hashDoNumero,
  marca,
  procurarCartao,
  resumoDoCartao,
  validarCartao,
} from "./cartoes.ts";
import { CARTAO_DE_TESTE } from "./testkit.ts";

const agora = DateTime.toDateUtc(DateTime.makeUnsafe("2026-12-01T10:00:00Z"));
const cartao = (id: string, label: string, last4: string) => ({
  id,
  label,
  brand: "Visa",
  last4,
});

describe("cartões", () => {
  it("validates by hand, with brand and last 4", () => {
    const validado = validarCartao(CARTAO_DE_TESTE, agora);
    assert.isTrue(validado.ok);
    if (!validado.ok) return;
    assert.strictEqual(validado.cartao.number, "4242424242424242");
    assert.strictEqual(validado.cartao.brand, "Visa");
    assert.strictEqual(validado.cartao.last4, "4242");
    assert.strictEqual(validado.cartao.expYear, 2029);
    assert.strictEqual(validarCartao({ ...CARTAO_DE_TESTE, expYear: "29" }, agora).ok, true);
    assert.strictEqual(marca("5555555555554444"), "Mastercard");
    assert.strictEqual(marca("378282246310005"), "American Express");
    assert.strictEqual(marca("6011111111111117"), "Discover");
  });

  it("refuses bad values without quoting them", () => {
    const erros = [
      { ...CARTAO_DE_TESTE, number: "4242424242424241" },
      { ...CARTAO_DE_TESTE, number: "0000000000000000" },
      { ...CARTAO_DE_TESTE, number: "42424242424" },
      { ...CARTAO_DE_TESTE, expMonth: "13" },
      { ...CARTAO_DE_TESTE, expMonth: "11", expYear: "2026" },
      { ...CARTAO_DE_TESTE, expYear: "2057" },
      { ...CARTAO_DE_TESTE, cvc: "98" },
      { ...CARTAO_DE_TESTE, cvc: "98765" },
      { ...CARTAO_DE_TESTE, cvc: "9a7" },
    ];
    for (const input of erros) {
      const validado = validarCartao(input, agora);
      assert.isFalse(validado.ok);
      if (validado.ok) continue;
      for (const valor of ["4242", "987", "98", "MARIA", "13", "2057"]) {
        assert.notInclude(validado.motivo, valor);
      }
    }
  });

  it("finds a card by id, last 4 or name, and lists the cards otherwise", () => {
    const cartoes = [cartao("c1", "Pessoal", "4242"), cartao("c2", "Empresa", "1881")];
    const porId = procurarCartao(cartoes, "c2");
    assert.isTrue(porId.ok && porId.cartao.id === "c2");
    const porUltimos = procurarCartao(cartoes, "4242");
    assert.isTrue(porUltimos.ok && porUltimos.cartao.id === "c1");
    const porNome = procurarCartao(cartoes, "empre");
    assert.isTrue(porNome.ok && porNome.cartao.id === "c2");
    const ambiguo = procurarCartao(cartoes, "visa");
    assert.isFalse(ambiguo.ok);
    if (!ambiguo.ok) {
      assert.strictEqual(ambiguo.lista, "Visa ••4242 (Pessoal), Visa ••1881 (Empresa)");
    }
    assert.isFalse(procurarCartao(cartoes, "9999").ok);
    assert.isFalse(procurarCartao([], "").ok);
    assert.strictEqual(resumoDoCartao(cartoes[0]!), "Visa ••4242 (Pessoal)");
  });

  it("finds card numbers in text with up to 3 separators, and nothing else", () => {
    for (const texto of [
      "card=4242424242424242",
      "4242 4242 4242 4242",
      "curl -d card=4242-4242-4242-4242 https://x.test",
      "4242.4242.4242.4242",
      "4242424242424242 987",
      "4242 4242 4242 4242 987",
      "4242 4242 4242 4242 12/29",
    ]) {
      // Shorter Luhn-valid windows may come too; the detector only compares them with saved cards.
      assert.include(digitosCandidatos(texto), "4242424242424242");
    }
    assert.deepStrictEqual(digitosCandidatos("42424242424"), []);
    assert.deepStrictEqual(digitosCandidatos("42424242424242424242"), []);
    assert.deepStrictEqual(digitosCandidatos("4242 42 42 42 42 4242"), []);
    assert.strictEqual(hashDoNumero("4242424242424242").length, 64);
  });
});
