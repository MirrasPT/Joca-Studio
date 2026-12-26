// JOCA: REG
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../../../config.ts";
import { type EntradaNova, JocaRegisto } from "../tipos.ts";
import * as JocaRegistoLayer from "./JocaRegisto.ts";

const AGORA = Date.parse("2026-11-30T12:00:00Z");

const entrada = (action: string, extra: Partial<EntradaNova> = {}): EntradaNova => ({
  origin: { type: "system" },
  kind: "command",
  action,
  actionKind: null,
  result: "ok",
  ...extra,
});

const comRegisto = <A, E>(
  body: Effect.Effect<
    A,
    E,
    JocaRegisto | ServerConfig.ServerConfig | FileSystem.FileSystem | Scope.Scope
  >,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-registo-test-" });
    yield* TestClock.setTime(AGORA);
    const layer = JocaRegistoLayer.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(ServerConfig.layerTest(baseDir, baseDir), SecureRandom.layerWebCrypto),
      ),
    );
    return yield* body.pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

/** Logs the entries and waits until the background writer has them all on disk. */
const registarTodas = (entradas: ReadonlyArray<EntradaNova>) =>
  Effect.gen(function* () {
    const registo = yield* JocaRegisto;
    const antes = (yield* registo.recentes(200)).length;
    const gravadas = yield* registo.mudancas.pipe(
      Stream.mapEffect(() => registo.recentes(200)),
      Stream.takeUntil((lista) => lista.length >= antes + entradas.length),
      Stream.runDrain,
      Effect.forkScoped,
    );
    yield* Effect.yieldNow;
    for (const item of entradas) yield* registo.registar(item);
    yield* Fiber.join(gravadas);
  });

const bytesDoRegisto = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const pasta = path.join(config.stateDir, "joca-reg", "registo");
  const nomes = yield* fileSystem.readDirectory(pasta);
  let texto = "";
  for (const nome of nomes) texto += yield* fileSystem.readFileString(path.join(pasta, nome));
  return { nomes, texto };
}).pipe(Effect.provide(Path.layer));

it.effect("never writes a secret to the log file", () =>
  comRegisto(
    Effect.gen(function* () {
      yield* registarTodas([
        entrada("login password=hunter2"),
        entrada("guardar", { detail: '{"apiKey":"sk-TESTE-1234567890"}' }),
        entrada("pagar 4242 4242 4242 4242"),
        entrada("pagar 4242-4242-4242-4242 cvc: 123"),
        entrada("curl -H 'Authorization: Bearer abc.def.ghi'"),
        entrada("jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl"),
        entrada("chave", {
          detail: "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg\n-----END PRIVATE KEY-----",
        }),
        entrada("curl -H 'Authorization: Basic dXNlcjpodW50ZXIy' x"),
        entrada("git push https://user:hunter2@github.com/x.git"),
        entrada("curl -u admin:hunter2 x", { detail: "curl --user admin:hunter2 x" }),
        entrada("guardar", {
          detail:
            '{"accessToken":"abc123secret","clientSecret":"abc123secret","csrftoken":"abc123secret","MYAPIKEY":"abc123secret"}',
        }),
        entrada("abrir", {
          origin: {
            type: "chat",
            threadId: "t1" as never,
            title: "JOCA",
            request: "abre https://x.test/?token=xyz",
          },
        }),
      ]);
      const { nomes, texto } = yield* bytesDoRegisto;
      assert.deepStrictEqual(nomes, ["2026-11-30.jsonl"]);
      assert.strictEqual(texto.trim().split("\n").length, 12);
      for (const proibido of [
        "hunter2",
        "sk-TESTE-1234567890",
        "4242",
        "abc.def.ghi",
        "xyz",
        "MIIEvQ",
        "eyJzdWIiOiIxIn0",
        "dXNlcjpodW50ZXIy",
        "abc123secret",
      ]) {
        assert.notInclude(texto, proibido);
      }
    }),
  ),
);

it.effect("reads back newest first, by page and since a day", () =>
  comRegisto(
    Effect.gen(function* () {
      const registo = yield* JocaRegisto;
      yield* registarTodas([
        entrada("antigo", { at: "2026-11-28T09:00:00.000Z" }),
        entrada("ontem", { at: "2026-11-29T09:00:00.000Z" }),
        entrada("hoje", { at: "2026-11-30T09:00:00.000Z" }),
      ]);
      const recentes = yield* registo.recentes(2);
      assert.deepStrictEqual(
        recentes.map((item) => item.action),
        ["hoje", "ontem"],
      );
      const pagina = yield* registo.historico({ before: "2026-11-30T00:00:00.000Z", limit: 1 });
      assert.deepStrictEqual(
        pagina.entries.map((item) => item.action),
        ["ontem"],
      );
      assert.isTrue(pagina.hasMore);
      const fim = yield* registo.historico({ before: "2026-11-29T00:00:00.000Z", limit: 5 });
      assert.deepStrictEqual(
        fim.entries.map((item) => item.action),
        ["antigo"],
      );
      assert.isFalse(fim.hasMore);
      assert.deepStrictEqual(
        (yield* registo.desde("2026-11-29")).map((item) => item.action),
        ["ontem", "hoje"],
      );
      const erro = yield* registo.historico({ before: "ontem", limit: 1 }).pipe(Effect.flip);
      assert.strictEqual(erro.reason, "invalid");
    }),
  ),
);

it.effect("prunes the days older than 90 days", () =>
  comRegisto(
    Effect.gen(function* () {
      const registo = yield* JocaRegisto;
      yield* registarTodas([
        entrada("velho", { at: "2026-08-01T09:00:00.000Z" }),
        entrada("novo", { at: "2026-09-15T09:00:00.000Z" }),
      ]);
      yield* registo.podar;
      const { nomes } = yield* bytesDoRegisto;
      assert.deepStrictEqual(nomes, ["2026-09-15.jsonl"]);
    }),
  ),
);
