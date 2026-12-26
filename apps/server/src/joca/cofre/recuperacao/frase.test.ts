// oxlint-disable-next-line effecttsgo/node-builtin-import -- Checks the word lists against the published files.
import * as NodeCrypto from "node:crypto";

import { describe, expect, it } from "vite-plus/test";

import {
  chaveDaMaquina,
  desembrulhar,
  embrulhar,
  entropiaDaFrase,
  novaFrase,
  palavrasDe,
} from "./frase.ts";
import { PALAVRAS_EN, PALAVRAS_PT } from "./palavras.ts";

const sha = (lista: ReadonlyArray<string>) =>
  NodeCrypto.createHash("sha256")
    .update(`${lista.join("\n")}\n`)
    .digest("hex");

describe("the recovery phrase", () => {
  it("keeps the published BIP39 lists and vectors, so paper phrases stay valid", () => {
    expect(sha(PALAVRAS_EN)).toBe(
      "2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda",
    );
    expect(sha(PALAVRAS_PT)).toBe(
      "2685e9c194c82ae67e10ba59d9ea5345a23dc093e92276fc5361f6667d79cd3f",
    );
    // github.com/trezor/python-mnemonic/blob/master/vectors.json
    const frase = "legal winner thank year wave sausage worth useful legal winner thank yellow";
    expect(palavrasDe(new Uint8Array(16).fill(0x7f), "en").join(" ")).toBe(frase);
    expect(entropiaDaFrase(frase)).toEqual(new Uint8Array(16).fill(0x7f));
  });

  it("reads the phrase as people type it and refuses a swapped or missing word", () => {
    const palavras = palavrasDe(new Uint8Array(16).fill(0x7f), "pt");
    const numerada = palavras.map((palavra, i) => `${i + 1}. ${palavra.toUpperCase()}`).join("\n");
    expect(entropiaDaFrase(numerada)).toEqual(new Uint8Array(16).fill(0x7f));
    expect(entropiaDaFrase(palavras.slice(1).join(" "))).toBeNull();
    expect(entropiaDaFrase([...palavras.slice(0, 11), "abacate"].join(" "))).toBeNull();
    expect(entropiaDaFrase([...palavras.slice(0, 11), "inventada"].join(" "))).toBeNull();
  });

  it("opens the copies' key only with its own phrase and an untouched wrapper", async () => {
    const chave = new Uint8Array(NodeCrypto.randomBytes(32));
    const frase = novaFrase("pt").join(" ");
    const embrulho = await embrulhar(entropiaDaFrase(frase)!, chave);
    expect(await desembrulhar(embrulho, frase)).toEqual(chave);
    expect(await desembrulhar(embrulho, novaFrase("pt").join(" "))).toBeNull();
    const mexido = Buffer.from(embrulho.chave, "base64url");
    mexido[40]! ^= 1;
    expect(
      await desembrulhar({ ...embrulho, chave: mexido.toString("base64url") }, frase),
    ).toBeNull();
  });

  it("gives each machine a key of its own", () => {
    const chave = new Uint8Array(32).fill(7);
    expect(chaveDaMaquina(chave, "env-a")).not.toEqual(chaveDaMaquina(chave, "env-b"));
  });
});
