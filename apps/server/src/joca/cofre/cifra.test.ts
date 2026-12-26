// JOCA: COFRE-SRV
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Test keys and bytes.
import * as NodeCrypto from "node:crypto";

import { assert, describe, it } from "@effect/vitest";

import {
  abrirCofre,
  abrirCom,
  chaveDoArranque,
  novaChaveDePares,
  publicaDe,
  selarCofre,
  selarPara,
} from "./cifra.ts";

const chave = NodeCrypto.randomBytes(32);
const JSON_DE_TESTE = `{"number":"4242424242424242","password":"Hunter2-Teste"}`;

describe("cifra do cofre", () => {
  it("round-trips, starts with JCOF1 and never repeats a seal", () => {
    const selado = selarCofre(chave, JSON_DE_TESTE);
    assert.strictEqual(Buffer.from(selado.subarray(0, 5)).toString("utf8"), "JCOF1");
    assert.strictEqual(abrirCofre(chave, selado), JSON_DE_TESTE);
    assert.notDeepEqual(Buffer.from(selarCofre(chave, JSON_DE_TESTE)), Buffer.from(selado));
    assert.notInclude(Buffer.from(selado).toString("latin1"), "4242424242424242");
    assert.notInclude(Buffer.from(selado).toString("latin1"), "Hunter2-Teste");
  });

  it("refuses a wrong key and any changed byte (nonce, tag, body)", () => {
    const selado = selarCofre(chave, JSON_DE_TESTE);
    assert.throws(() => abrirCofre(NodeCrypto.randomBytes(32), selado));
    for (const posicao of [5, 5 + 12, selado.length - 1]) {
      const mudado = Buffer.from(selado);
      mudado[posicao] = mudado[posicao]! ^ 1;
      assert.throws(() => abrirCofre(chave, mudado));
    }
    assert.throws(() => abrirCofre(chave, Buffer.from("JCOF0abc")));
  });

  it("opens an envelope only with the right private key", () => {
    const par = novaChaveDePares();
    assert.strictEqual(publicaDe(par.privadaPkcs8), par.publicaSpki);
    const envelope = selarPara(par.publicaSpki, "Hunter2-Teste");
    assert.notInclude(Buffer.from(envelope, "base64url").toString("latin1"), "Hunter2-Teste");
    assert.strictEqual(abrirCom(par.privadaPkcs8, envelope), "Hunter2-Teste");
    assert.throws(() => abrirCom(novaChaveDePares().privadaPkcs8, envelope));
  });

  it("takes only 32-byte base64 keys from the bootstrap", () => {
    assert.strictEqual(chaveDoArranque(chave.toString("base64"))?.length, 32);
    assert.isNull(chaveDoArranque(NodeCrypto.randomBytes(31).toString("base64")));
    assert.isNull(chaveDoArranque("not base64!"));
  });
});
