// oxlint-disable effecttsgo/node-builtin-import -- Cifra as fixtures com as mesmas primitivas OSCrypt que o
// módulo decifra, e lista o diretório temporário do sistema para provar que a cópia foi apagada.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as NodeCrypto from "node:crypto";
import * as NodeOS from "node:os";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import { vi } from "vite-plus/test";

vi.mock("electron", () => ({}));

import { type Cifra, gravarCofre, importarNoCofre, lerCofre } from "../../joca/cofre/cofre.ts";
import { COFRE_VAZIO } from "../../joca/cofre/regras.ts";
import { importarLoginsChromium, lerLoginsChromium, origemDoLogin } from "./ChromiumLogins.ts";

const CHAVE_DE_TESTE = "0123456789abcdef";
const SEGREDOS = ["s1-antiga", "s1-nova", "segredo-android", "segredo-dev", "segredo-idn"];

const v10 = (valor: string, chave: Buffer) => {
  const cipher = NodeCrypto.createCipheriv("aes-128-cbc", chave, Buffer.alloc(16, 0x20));
  return Buffer.concat([Buffer.from("v10"), cipher.update(valor), cipher.final()]);
};

const cifraFalsa = (disponivel = true): Cifra => ({
  indisponivel: async () => (disponivel ? undefined : "sem keychain"),
  cifrar: async (texto) =>
    new TextEncoder().encode(`cofre:${Buffer.from(texto).toString("base64")}`),
  decifrar: async (dados) =>
    Buffer.from(new TextDecoder().decode(dados).replace(/^cofre:/, ""), "base64").toString(),
});

// 13 300 000 000 000 000 µs desde 1601 ≈ 2022; T2 é um ano depois.
const T1 = "13300000000000000";
const T2 = "13331536000000000";

/** Um perfil Chromium falso: `Login Data` (esquema novo) e `Login Data For Account` (antigo). */
const criarPerfil = Effect.fn("teste.criarPerfil")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const perfil = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-perfil-teste-" });
  const chave = Buffer.from(CHAVE_DE_TESTE);
  const outraChave = Buffer.from("fedcba9876543210");
  yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`create table meta (key text primary key, value text not null)`;
    yield* sql`insert into meta values ('version', '43')`;
    yield* sql`create table logins (origin_url text not null, action_url text,
      username_value text, password_value blob, signon_realm text not null,
      date_created integer not null, blacklisted_by_user integer not null,
      date_password_modified integer not null default 0)`;
    yield* sql.unsafe(
      `insert into logins values
      ('https://site.test/entrar?x=1', '', 'maria', ?, 'https://site.test/', ${T1}, 0, 0),
      ('android://hash@com.exemplo.app/', '', 'joe', ?, 'android://hash@com.exemplo.app/', ${T1}, 0, 0),
      ('https://nunca.test/', '', '', x'', 'https://nunca.test/', ${T1}, 1, 0),
      ('https://federado.test/', '', 'bob', x'', 'https://federado.test/', ${T1}, 0, 0),
      ('https://outra-chave.test/', '', 'eve', ?, 'https://outra-chave.test/', ${T1}, 0, 0),
      ('http://localhost:5173/login', '', 'dev', ?, 'http://localhost:5173/', ${T1}, 0, 0)`,
      [
        v10("s1-antiga", chave),
        v10("segredo-android", chave),
        // Cifrado com outra chave: não decifra (conta como erro, nunca como texto).
        v10("segredo-eve", outraChave),
        v10("segredo-dev", chave),
      ],
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: path.join(perfil, "Login Data") })));
  yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`create table logins (origin_url text not null, username_value text,
      password_value blob, date_created integer not null, blacklisted_by_user integer not null)`;
    // A mesma conta, mais recente e com a origem por normalizar (maiúsculas, porta por omissão).
    yield* sql.unsafe(
      `insert into logins values
      ('HTTPS://SITE.TEST:443/outra', 'maria', ?, ${T2}, 0),
      ('https://sité.test/', 'zé', ?, ${T1}, 0)`,
      [v10("s1-nova", chave), v10("segredo-idn", chave)],
    );
  }).pipe(
    Effect.provide(
      NodeSqliteClient.layer({ filename: path.join(perfil, "Login Data For Account") }),
    ),
  );
  return perfil;
});

const temporariosCom = (prefixo: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    return (yield* fileSystem.readDirectory(NodeOS.tmpdir())).filter((nome) =>
      nome.startsWith(prefixo),
    );
  });

describe("origemDoLogin", () => {
  it("normaliza para esquema + anfitrião + porta e recusa o que não é web", () => {
    assert.strictEqual(origemDoLogin("HTTPS://Site.Test:443/a/b?c#d"), "https://site.test");
    assert.strictEqual(origemDoLogin("http://localhost:5173/login"), "http://localhost:5173");
    assert.strictEqual(origemDoLogin("https://sité.test/"), "https://xn--sit-dma.test");
    assert.strictEqual(origemDoLogin("https://user:pw@site.test:8443/"), "https://site.test:8443");
    for (const recusada of [
      "android://hash@com.exemplo.app/",
      "federation://site.test/idp.test",
      "file:///Users/x",
      "chrome://settings",
      "",
      "não é url",
    ]) {
      assert.isUndefined(origemDoLogin(recusada), recusada);
    }
  });
});

describe("lerLoginsChromium", () => {
  it.effect("decifra v10, normaliza origens, ignora o que não serve e não duplica", () =>
    Effect.gen(function* () {
      const perfil = yield* criarPerfil();
      const prefixo = `joca-logins-teste-${NodeCrypto.randomUUID()}-`;
      const lidos = yield* lerLoginsChromium({
        profilePath: perfil,
        keys: { cbcV10: Buffer.from(CHAVE_DE_TESTE) },
        platform: "darwin",
        tempPrefix: prefixo,
      });
      assert.deepStrictEqual(
        lidos.credenciais.map(({ origin, username, password }) => ({ origin, username, password })),
        [
          // A mais recente das duas (a de `Login Data For Account`).
          { origin: "https://site.test", username: "maria", password: "s1-nova" },
          { origin: "http://localhost:5173", username: "dev", password: "segredo-dev" },
          { origin: "https://xn--sit-dma.test", username: "zé", password: "segredo-idn" },
        ],
      );
      assert.strictEqual(lidos.credenciais[0]!.alteradaEm, 13331536000000 - 11_644_473_600_000);
      assert.deepStrictEqual(lidos.ignoradas, {
        neverSaved: 1,
        noPassword: 1,
        notWebsite: 1,
        duplicate: 1,
      });
      assert.strictEqual(lidos.indecifraveis, 1);
      assert.deepStrictEqual(yield* temporariosCom(prefixo), []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("importarLoginsChromium", () => {
  it.effect("grava no cofre sem duplicar e devolve só contagens; a chave fica a zeros", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const perfil = yield* criarPerfil();
      const ficheiro = path.join(yield* fileSystem.makeTempDirectoryScoped(), "joca-cofre.bin");
      // Já guardada no cofre e alterada lá depois do Chrome: fica a do cofre.
      yield* gravarCofre(
        ficheiro,
        {
          ...COFRE_VAZIO,
          entradas: [
            {
              id: "dev",
              origin: "http://localhost:5173",
              username: "dev",
              password: "do-cofre",
              createdAt: 1,
              updatedAt: Date.UTC(2030, 0, 1),
            },
          ],
        },
        cifraFalsa(),
      );
      const keys = { cbcV10: Buffer.from(CHAVE_DE_TESTE) };
      const resumo = yield* importarLoginsChromium(
        { profilePath: perfil, keys, platform: "darwin" },
        (credenciais) => importarNoCofre(ficheiro, cifraFalsa(), credenciais),
      );
      assert.deepStrictEqual(resumo, {
        imported: 2,
        updated: 0,
        skipped: 5,
        failed: 1,
        skippedBy: {
          neverSaved: 1,
          noPassword: 1,
          notWebsite: 1,
          duplicate: 1,
          alreadySaved: 1,
        },
      });
      const serializado = JSON.stringify(resumo);
      for (const segredo of SEGREDOS) assert.notInclude(serializado, segredo);
      assert.isTrue(keys.cbcV10.every((byte) => byte === 0));

      const guardado = yield* lerCofre(ficheiro, cifraFalsa());
      assert.deepStrictEqual(
        guardado.entradas.map(({ origin, username, password }) => ({ origin, username, password })),
        [
          { origin: "http://localhost:5173", username: "dev", password: "do-cofre" },
          { origin: "https://site.test", username: "maria", password: "s1-nova" },
          { origin: "https://xn--sit-dma.test", username: "zé", password: "segredo-idn" },
        ],
      );
      const bruto = new TextDecoder().decode(yield* fileSystem.readFile(ficheiro));
      for (const segredo of SEGREDOS) assert.notInclude(bruto, segredo);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("num erro apaga a cópia temporária, zera a chave e não cita valores", () =>
    Effect.gen(function* () {
      const perfil = yield* criarPerfil();
      const prefixo = `joca-logins-teste-${NodeCrypto.randomUUID()}-`;
      const keys = { cbcV10: Buffer.from(CHAVE_DE_TESTE) };
      const ficheiro = `${perfil}/nao-criado/joca-cofre.bin`;
      // Sem cofre do sistema: a gravação falha depois de os valores já estarem decifrados.
      const erro = yield* importarLoginsChromium(
        { profilePath: perfil, keys, platform: "darwin", tempPrefix: prefixo },
        (credenciais) => importarNoCofre(ficheiro, cifraFalsa(false), credenciais),
      ).pipe(Effect.flip);
      assert.strictEqual(erro._tag, "JocaCofreError");
      assert.strictEqual(erro._tag === "JocaCofreError" ? erro.motivo : undefined, "indisponivel");
      for (const segredo of SEGREDOS) {
        assert.notInclude(erro.message, segredo);
        assert.notInclude(JSON.stringify(erro), segredo);
      }
      assert.deepStrictEqual(yield* temporariosCom(prefixo), []);
      assert.isTrue(keys.cbcV10.every((byte) => byte === 0));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("um perfil sem palavras-passe (o Helium) não toca no cofre", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const perfil = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-perfil-vazio-" });
      let gravou = false;
      const resumo = yield* importarLoginsChromium(
        { profilePath: perfil, keys: { cbcV10: Buffer.from(CHAVE_DE_TESTE) }, platform: "darwin" },
        () =>
          Effect.sync(() => {
            gravou = true;
            return { imported: 0, updated: 0, kept: 0 };
          }),
      );
      assert.isFalse(gravou);
      assert.strictEqual(resumo.imported, 0);
      assert.strictEqual(resumo.failed, 0);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
