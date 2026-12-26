// JOCA: COFRE-SRV
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import {
  gravarCofre,
  gravarMaquina,
  gravarPagamentos,
  lerCofre,
  lerEscolhaDaMaquina,
  lerMaquina,
  lerPagamentos,
  podarPagamentos,
} from "./armazem.ts";
import { novaChaveDePares } from "./cifra.ts";
import { chaveDeTeste, SEGREDOS_DE_TESTE } from "./testkit.ts";
import type { CofreGuardado, PagamentoGuardado } from "./tipos.ts";

const cofre: CofreGuardado = {
  versao: 1,
  cofreId: "cofre-1",
  criadoEm: "2026-12-01T10:00:00.000Z",
  par: { privadaPkcs8: novaChaveDePares().privadaPkcs8 },
  logins: [
    {
      id: "l1",
      origin: "https://loja.test",
      username: "maria",
      password: "Hunter2-Teste",
      createdAt: 1,
      updatedAt: 1,
    },
  ],
  nunca: [],
  cartoes: [
    {
      id: "c1",
      label: "Pessoal",
      brand: "Visa",
      last4: "4242",
      expMonth: 8,
      expYear: 2029,
      holder: "MARIA TESTE QUALQUER",
      number: "4242424242424242",
      cvc: "987",
      rev: 1,
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
    },
  ],
  aprovadores: [],
};

/** The real file system, with every write, rename and folder recorded. */
const comEspiao = (chamadas: Array<string>) =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const real = yield* FileSystem.FileSystem;
      const espiao: FileSystem.FileSystem = {
        ...real,
        writeFile: (caminho, dados, opcoes) => {
          chamadas.push(`write ${caminho} ${opcoes?.mode}`);
          return real.writeFile(caminho, dados, opcoes);
        },
        open: (caminho, opcoes) => {
          if (opcoes?.flag === "wx") chamadas.push(`write ${caminho} ${opcoes.mode}`);
          return real.open(caminho, opcoes).pipe(
            Effect.map((aberto) => ({
              ...aberto,
              stat: aberto.stat,
              writeAll: (dados: Uint8Array) => aberto.writeAll(dados),
              sync: Effect.suspend(() => {
                chamadas.push(`sync ${caminho}`);
                return aberto.sync;
              }),
            })),
          );
        },
        rename: (de, para) => {
          chamadas.push(`rename ${de} ${para}`);
          return real.rename(de, para);
        },
        makeDirectory: (caminho, opcoes) => {
          chamadas.push(`mkdir ${caminho} ${opcoes?.mode}`);
          return real.makeDirectory(caminho, opcoes);
        },
      };
      return espiao;
    }),
  );

const correr = <A, E>(
  body: (
    pasta: string,
    chamadas: Array<string>,
  ) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | SecureRandom.SecureRandom>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const base = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-cofre-armazem-" });
    const chamadas: Array<string> = [];
    return yield* body(path.join(base, "joca-cofre"), chamadas).pipe(
      Effect.provide(Layer.mergeAll(comEspiao(chamadas), SecureRandom.layerWebCrypto)),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.effect("writes the vault sealed, through a 0600 temporary and a rename, in a 0700 folder", () =>
  correr((pasta, chamadas) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const chave = chaveDeTeste();
      yield* gravarCofre(pasta, chave, cofre);
      const ficheiro = path.join(pasta, "cofre.bin");
      const bytes = Buffer.from(yield* fileSystem.readFile(ficheiro)).toString("latin1");
      for (const segredo of SEGREDOS_DE_TESTE) assert.notInclude(bytes, segredo);
      assert.isTrue(chamadas.some((linha) => linha === `mkdir ${pasta} 448`));
      const escrita = chamadas.findIndex(
        (linha) => linha.startsWith(`write ${ficheiro}.`) && linha.endsWith(".tmp 384"),
      );
      const troca = chamadas.findIndex(
        (linha) => linha.startsWith(`rename ${ficheiro}.`) && linha.endsWith(` ${ficheiro}`),
      );
      assert.isAtLeast(escrita, 0);
      assert.isAbove(troca, escrita);
      // On the disk before it takes the vault's name: a power cut leaves the old one or this one.
      const gravado = chamadas.findIndex((linha) => linha.startsWith(`sync ${ficheiro}.`));
      assert.isAbove(gravado, escrita);
      assert.isAbove(troca, gravado);
      const lido = yield* lerCofre(pasta, chave);
      assert.strictEqual(lido._tag, "Aberto");
      assert.deepStrictEqual(lido._tag === "Aberto" ? lido.cofre : null, cofre);
    }),
  ),
);

it.effect("never rewrites a vault that a wrong key cannot open", () =>
  correr((pasta) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const ficheiro = path.join(pasta, "cofre.bin");
      yield* gravarCofre(pasta, chaveDeTeste(), cofre);
      const antes = yield* fileSystem.readFile(ficheiro);
      const errada = chaveDeTeste();
      assert.strictEqual((yield* lerCofre(pasta, errada))._tag, "Ilegivel");
      const erro = yield* gravarCofre(pasta, errada, { ...cofre, logins: [] }).pipe(Effect.flip);
      assert.strictEqual(erro.reason, "unreadable");
      assert.deepStrictEqual(Buffer.from(yield* fileSystem.readFile(ficheiro)), Buffer.from(antes));
    }),
  ),
);

it.effect("reads nothing as empty and falls back to the previous copy", () =>
  correr((pasta) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const chave = chaveDeTeste();
      assert.strictEqual((yield* lerCofre(pasta, chave))._tag, "Vazio");
      yield* gravarCofre(pasta, chave, cofre);
      yield* gravarCofre(pasta, chave, { ...cofre, cofreId: "cofre-2" });
      yield* fileSystem.remove(path.join(pasta, "cofre.bin"));
      const lido = yield* lerCofre(pasta, chave);
      assert.strictEqual(lido._tag === "Aberto" ? lido.cofre.cofreId : null, "cofre-1");
    }),
  ),
);

it.effect("keeps the vault machine and the payment requests in clear, without secrets", () =>
  correr((pasta) =>
    Effect.gen(function* () {
      assert.isNull(yield* lerMaquina(pasta));
      assert.deepStrictEqual(yield* lerEscolhaDaMaquina(pasta), { host: null, escolhida: false });
      yield* gravarMaquina(pasta, null);
      assert.deepStrictEqual(yield* lerEscolhaDaMaquina(pasta), { host: null, escolhida: true });
      yield* gravarMaquina(pasta, EnvironmentId.make("env-a"));
      assert.strictEqual(yield* lerMaquina(pasta), "env-a");
      assert.deepStrictEqual(yield* lerEscolhaDaMaquina(pasta), {
        host: EnvironmentId.make("env-a"),
        escolhida: true,
      });
      const pagamento: PagamentoGuardado = {
        id: "p1",
        threadId: ThreadId.make("thread:joca"),
        tabId: "t1",
        cardId: "c1",
        cardRev: 1,
        amountMinor: 1250,
        currency: "EUR",
        merchant: "Loja",
        preparacao: null,
        refs: { fields: { number: "aria-ref=e1" }, submit: "aria-ref=e2" },
        nonce: "n",
        estado: "recusado",
        noticeId: null,
        criadoEm: "2026-08-01T10:00:00.000Z",
        expiraEm: "2026-08-01T10:15:00.000Z",
      };
      yield* gravarPagamentos(pasta, [pagamento]);
      assert.deepStrictEqual(yield* lerPagamentos(pasta), [pagamento]);
      const agora = Date.parse("2026-12-01T10:00:00.000Z");
      assert.deepStrictEqual(podarPagamentos([pagamento], agora), []);
      assert.strictEqual(podarPagamentos([{ ...pagamento, estado: "aberto" }], agora).length, 1);
    }),
  ),
);
