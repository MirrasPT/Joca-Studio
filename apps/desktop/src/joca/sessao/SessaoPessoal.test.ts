import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as TestClock from "effect/testing/TestClock";
import * as NodeEvents from "node:events";
import * as Path from "effect/Path";
import { vi } from "vite-plus/test";

vi.mock("electron", () => ({}));

import {
  guardarCookiesSessao,
  guardarQuandoSujo,
  marcarSujoQuandoMudar,
  migrarParaPessoal,
  reporCookiesSessao,
  type Cofre,
} from "./SessaoPessoal.ts";

const cookie = (fields: Partial<Electron.Cookie> & { readonly name: string }): Electron.Cookie => ({
  value: `segredo-${fields.name}`,
  domain: ".exemplo.pt",
  path: "/",
  secure: true,
  httpOnly: true,
  sameSite: "lax",
  ...fields,
});

const sessaoFalsa = (
  cookies: ReadonlyArray<Electron.Cookie>,
  storagePath: string | null = null,
) => {
  const escritos: Array<Electron.CookiesSetDetails> = [];
  return {
    storagePath,
    escritos,
    cookies: {
      get: vi.fn(async (filtro: Electron.CookiesGetFilter) =>
        cookies.filter(
          (c) => filtro.session === undefined || (c.session ?? false) === filtro.session,
        ),
      ),
      set: vi.fn(async (details: Electron.CookiesSetDetails) => {
        if (details.name === "recusado") throw new Error("invalid cookie");
        escritos.push(details);
      }),
      flushStore: vi.fn(async () => {}),
    },
  };
};

const cofreFalso = (disponivel = true): Cofre => ({
  disponivel: async () => disponivel,
  cifrar: async (texto) =>
    new TextEncoder().encode(`cofre:${Buffer.from(texto).toString("base64")}`),
  decifrar: async (dados) =>
    Buffer.from(new TextDecoder().decode(dados).replace(/^cofre:/, ""), "base64").toString(),
});

describe("SessaoPessoal", () => {
  it.effect("migra uma vez só as partições antigas do perfil por omissão, sem as apagar", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fileSystem.makeTempDirectoryScoped();
      const particoes = path.join(root, "Partitions");
      const antigaA = "t3code-preview-14fe7efc50200a2a31ee";
      const antigaB = "t3code-preview-a4d26868017c0ccffe2e";
      for (const nome of [
        antigaA,
        antigaB,
        "t3code-preview-profile-14fe7efc50200a2a31ee",
        "t3code-preview-joca-pessoal",
      ]) {
        yield* fileSystem.makeDirectory(path.join(particoes, nome), { recursive: true });
      }
      const pessoal = sessaoFalsa([], path.join(particoes, "t3code-preview-joca-pessoal"));
      const antigas = new Map([
        [
          `persist:${antigaA}`,
          sessaoFalsa([
            cookie({ name: "sid", expirationDate: 1_900_000_000 }),
            cookie({ name: "host", domain: "app.exemplo.pt", hostOnly: true, secure: false }),
            cookie({ name: "recusado", expirationDate: 1_900_000_000 }),
          ]),
        ],
      ]);
      const abrir = vi.fn((particao: string) => {
        const antiga = antigas.get(particao);
        if (antiga === undefined) throw new Error(`sem sessão para ${particao}`);
        return antiga;
      });
      const marcador = path.join(root, "joca-sessao", "migracao-pessoal.json");

      yield* migrarParaPessoal({ pessoal, abrir, marcador });

      assert.deepStrictEqual(
        abrir.mock.calls.map(([particao]) => particao),
        [`persist:${antigaA}`, `persist:${antigaB}`],
      );
      assert.deepStrictEqual(pessoal.escritos, [
        {
          url: "https://exemplo.pt/",
          name: "sid",
          value: "segredo-sid",
          domain: ".exemplo.pt",
          path: "/",
          secure: true,
          httpOnly: true,
          sameSite: "lax",
          expirationDate: 1_900_000_000,
        },
        {
          url: "http://app.exemplo.pt/",
          name: "host",
          value: "segredo-host",
          path: "/",
          secure: false,
          httpOnly: true,
          sameSite: "lax",
        },
      ]);
      assert.strictEqual(pessoal.cookies.flushStore.mock.calls.length, 1);
      const registo = JSON.parse(yield* fileSystem.readFileString(marcador));
      assert.deepStrictEqual(registo.particoes, [
        { particao: `persist:${antigaA}`, lidos: 3, escritos: 2, falhas: 1 },
        {
          particao: `persist:${antigaB}`,
          lidos: 0,
          escritos: 0,
          falhas: 0,
          erro: `Error: sem sessão para persist:${antigaB}`,
        },
      ]);
      // Nunca apaga as partições antigas.
      assert.isTrue(yield* fileSystem.exists(path.join(particoes, antigaA)));

      yield* migrarParaPessoal({ pessoal, abrir, marcador });
      assert.strictEqual(abrir.mock.calls.length, 2);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("guarda os cookies de sessão cifrados e repõe-nos no arranque seguinte", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fileSystem.makeTempDirectoryScoped();
      const ficheiro = path.join(root, "joca-sessao", "cookies-sessao.bin");
      const antes = sessaoFalsa([
        cookie({ name: "login", session: true }),
        cookie({ name: "duradouro", expirationDate: 1_900_000_000 }),
      ]);

      yield* guardarCookiesSessao({ sessao: antes, ficheiro, cofre: cofreFalso() });

      assert.strictEqual(antes.cookies.flushStore.mock.calls.length, 1);
      const bruto = new TextDecoder().decode(yield* fileSystem.readFile(ficheiro));
      assert.isTrue(bruto.startsWith("cofre:"));
      assert.notInclude(bruto, "segredo-login");
      // Só se verificam as permissões onde o disco as guarda (o Windows não tem).
      const sonda = path.join(root, "sonda");
      yield* fileSystem.writeFileString(sonda, "");
      yield* fileSystem.chmod(sonda, 0o600);
      if (((yield* fileSystem.stat(sonda)).mode & 0o777) === 0o600) {
        assert.strictEqual((yield* fileSystem.stat(ficheiro)).mode & 0o777, 0o600);
      }

      const depois = sessaoFalsa([]);
      yield* reporCookiesSessao({ sessao: depois, ficheiro, cofre: cofreFalso() });
      assert.deepStrictEqual(depois.escritos, [
        {
          url: "https://exemplo.pt/",
          name: "login",
          value: "segredo-login",
          domain: ".exemplo.pt",
          path: "/",
          secure: true,
          httpOnly: true,
          sameSite: "lax",
        },
      ]);

      // Sem cookies de sessão ao fechar, o ficheiro antigo sai.
      yield* guardarCookiesSessao({ sessao: sessaoFalsa([]), ficheiro, cofre: cofreFalso() });
      assert.isFalse(yield* fileSystem.exists(ficheiro));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("sem safeStorage não grava nem repõe nada", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fileSystem.makeTempDirectoryScoped();
      const ficheiro = path.join(root, "cookies-sessao.bin");
      const sessao = sessaoFalsa([cookie({ name: "login", session: true })]);

      yield* guardarCookiesSessao({ sessao, ficheiro, cofre: cofreFalso(false) });
      assert.isFalse(yield* fileSystem.exists(ficheiro));

      yield* guardarCookiesSessao({ sessao, ficheiro, cofre: cofreFalso() });
      const depois = sessaoFalsa([]);
      yield* reporCookiesSessao({ sessao: depois, ficheiro, cofre: cofreFalso(false) });
      assert.deepStrictEqual(depois.escritos, []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("de 5 em 5 minutos guarda só quando um cookie de sessão mudou; falha repete", () =>
    Effect.gen(function* () {
      const cookies = new NodeEvents.EventEmitter();
      const sujo = { valor: false };
      marcarSujoQuandoMudar(cookies as unknown as Pick<Electron.Cookies, "on">, sujo);
      const resultados = [true, false, true];
      let gravacoes = 0;
      yield* guardarQuandoSujo({
        sujo,
        guardar: Effect.sync(() => resultados[gravacoes++] ?? true),
        intervalo: "5 minutes",
      }).pipe(Effect.forkScoped);

      yield* TestClock.adjust("5 minutes");
      assert.strictEqual(gravacoes, 0, "nada mudou: não grava");

      cookies.emit(
        "changed",
        {},
        cookie({ name: "persistente", session: false }),
        "explicit",
        false,
      );
      yield* TestClock.adjust("5 minutes");
      assert.strictEqual(gravacoes, 0, "cookie persistente não suja");

      cookies.emit("changed", {}, cookie({ name: "login", session: true }), "explicit", false);
      yield* TestClock.adjust("4 minutes");
      assert.strictEqual(gravacoes, 0, "só no fim do intervalo");
      yield* TestClock.adjust("1 minute");
      assert.strictEqual(gravacoes, 1);
      yield* TestClock.adjust("5 minutes");
      assert.strictEqual(gravacoes, 1, "gravou e nada mudou depois");

      cookies.emit("changed", {}, cookie({ name: "login", session: true }), "overwrite", true);
      yield* TestClock.adjust("5 minutes");
      assert.strictEqual(gravacoes, 2, "segunda gravação falha");
      yield* TestClock.adjust("5 minutes");
      assert.strictEqual(gravacoes, 3, "a falha fica suja e repete");
      yield* TestClock.adjust("5 minutes");
      assert.strictEqual(gravacoes, 3);
    }).pipe(Effect.scoped),
  );
});
