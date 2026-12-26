// oxlint-disable effecttsgo/node-builtin-import -- Verifica a assinatura com node:crypto, como o servidor.
// JOCA: COFRE-SRV
import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "node:crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { vi } from "vite-plus/test";

vi.mock("electron", () => ({}));

import { assinarCom, chavesDoCofre, esquecerChaves, publicaDe } from "./chaves.ts";
import type { Cifra } from "./cofre.ts";

const cifraFalsa = (porque?: string): Cifra => ({
  indisponivel: async () => porque,
  cifrar: async (texto) =>
    new TextEncoder().encode(`cofre:${Buffer.from(texto).toString("base64")}`),
  decifrar: async (dados) =>
    Buffer.from(new TextDecoder().decode(dados).replace(/^cofre:/, ""), "base64").toString(),
});

const comPasta = <A, E>(
  usar: (ficheiro: string) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
) =>
  Effect.gen(function* () {
    esquecerChaves();
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    return yield* usar(
      path.join(yield* fileSystem.makeTempDirectoryScoped(), "joca-cofre-chave.bin"),
    );
  }).pipe(
    Effect.ensuring(Effect.sync(esquecerChaves)),
    Effect.scoped,
    Effect.provide(NodeServices.layer),
  );

describe("chavesDoCofre", () => {
  it.effect("cria uma vez, cifrado e 0600, e volta a ler as mesmas", () =>
    comPasta((ficheiro) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const primeiras = yield* chavesDoCofre(cifraFalsa(), ficheiro);
        assert.strictEqual(Buffer.from(primeiras.chave, "base64").length, 32);
        const bruto = new TextDecoder().decode(yield* fileSystem.readFile(ficheiro));
        assert.notInclude(bruto, primeiras.chave);
        assert.notInclude(bruto, primeiras.aprovador.privateJwk.d);
        esquecerChaves();
        const outra = yield* chavesDoCofre(cifraFalsa(), ficheiro);
        assert.deepStrictEqual(outra, primeiras);
      }),
    ),
  );

  it.effect("sem safeStorage (basic_text) recusa e não cria ficheiro", () =>
    comPasta((ficheiro) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const erro = yield* chavesDoCofre(cifraFalsa("basic_text"), ficheiro).pipe(Effect.flip);
        assert.strictEqual(erro.motivo, "indisponivel");
        assert.isFalse(yield* fileSystem.exists(ficheiro));
      }),
    ),
  );

  it.effect("um ficheiro que não se decifra nunca é reescrito", () =>
    comPasta((ficheiro) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        yield* fileSystem.writeFileString(ficheiro, "lixo");
        const cifra: Cifra = {
          ...cifraFalsa(),
          decifrar: async () => {
            throw new Error("chave errada");
          },
        };
        const erro = yield* chavesDoCofre(cifra, ficheiro).pipe(Effect.flip);
        assert.strictEqual(erro.motivo, "ilegivel");
        assert.isUndefined(erro.cause);
        assert.strictEqual(yield* fileSystem.readFileString(ficheiro), "lixo");
      }),
    ),
  );

  it.effect("assina ES256 (r‖s, 64 bytes) e a pública verifica com node:crypto", () =>
    comPasta((ficheiro) =>
      Effect.gen(function* () {
        const chaves = yield* chavesDoCofre(cifraFalsa(), ficheiro);
        const desafio = "joca-cofre-aprovacao-v1\npagamento\npay-1\n12,50 EUR em loja.pt\nnonce";
        const { deviceId, signature } = assinarCom(chaves, desafio);
        assert.strictEqual(deviceId, chaves.aprovador.id);
        const bytes = Buffer.from(signature, "base64url");
        assert.strictEqual(bytes.length, 64);
        const publica = NodeCrypto.createPublicKey({ key: publicaDe(chaves), format: "jwk" });
        const verifica = (texto: string) =>
          NodeCrypto.verify(
            "sha256",
            Buffer.from(texto),
            { key: publica, dsaEncoding: "ieee-p1363" },
            bytes,
          );
        assert.isTrue(verifica(desafio));
        assert.isFalse(verifica(`${desafio}x`));
        assert.notProperty(publicaDe(chaves), "d");
      }),
    ),
  );
});
