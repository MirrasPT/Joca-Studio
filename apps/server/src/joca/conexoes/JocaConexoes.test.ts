import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { DEFAULT_SERVER_SETTINGS, JocaConnectionError } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import { ChildProcessSpawner } from "effect/process";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { contaDaPasta, estadoDoTexto, pastaDaConta } from "./gws.ts";
import {
  aplicarChaves,
  atualizarConexoes,
  comandoDeLogin,
  contasDoGh,
  contasGoogle,
  idNovo,
  lerConexoes,
  textoDasConexoes,
  nomeDoSegredo,
  validarChave,
  validarVariavel,
} from "./JocaConexoes.ts";

describe("JOCA connections", () => {
  it("maps gws folders to accounts and back, keeping personal and trabalho", () => {
    assert.strictEqual(pastaDaConta("personal"), "gws");
    assert.strictEqual(pastaDaConta("trabalho"), "gws-trabalho");
    assert.strictEqual(contaDaPasta("gws"), "personal");
    assert.strictEqual(contaDaPasta("gws-trabalho"), "trabalho");
    assert.strictEqual(contaDaPasta("gws-pessoal"), "pessoal");
    assert.strictEqual(contaDaPasta("gwsx"), null);
    assert.strictEqual(contaDaPasta("gws-../x"), null);
  });

  it("reads only the sign-in state from gws auth status", () => {
    assert.deepStrictEqual(estadoDoTexto('{"has_refresh_token":true,"user":"a@b.pt","x":1}'), {
      status: "connected",
      user: "a@b.pt",
    });
    assert.deepStrictEqual(estadoDoTexto('{"auth_method":"none"}'), {
      status: "signed-out",
      user: null,
    });
    assert.deepStrictEqual(estadoDoTexto("boom"), { status: "unknown", user: null });
  });

  it("merges named and detected Google accounts", () => {
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      jocaGoogleAccounts: [
        { id: "trabalho", label: "Trabalho" },
        { id: "loja", label: "Loja" },
      ],
    };
    assert.deepStrictEqual(contasGoogle(settings, ["personal", "trabalho"]), [
      { id: "loja", label: "Loja", folder: "gws-loja", source: "settings" },
      { id: "personal", label: "personal", folder: "gws", source: "detected" },
      { id: "trabalho", label: "Trabalho", folder: "gws-trabalho", source: "both" },
    ]);
  });

  it("refuses variables that steer how programs start, and keys with spaces", () => {
    assert.strictEqual(validarVariavel(" OPENAI_API_KEY "), "OPENAI_API_KEY");
    for (const nome of ["PATH", "NODE_OPTIONS", "DYLD_INSERT_LIBRARIES", "openai", "A-B"]) {
      assert.instanceOf(validarVariavel(nome), JocaConnectionError);
    }
    assert.strictEqual(validarChave(" sk-123 "), "sk-123");
    const erro = validarChave("sk 123");
    assert.instanceOf(erro, JocaConnectionError);
    assert.notInclude((erro as JocaConnectionError).detail, "sk");
  });

  it("makes unique ids from names", () => {
    assert.strictEqual(idNovo("Higgsfield (trabalho)", new Set()), "higgsfield-trabalho");
    assert.strictEqual(idNovo("Higgsfield", new Set(["higgsfield"])), "higgsfield-2");
    assert.strictEqual(idNovo("123", new Set()), "chave");
  });

  it("sets keys and restores what they replaced when they go", () => {
    const env: NodeJS.ProcessEnv = { OPENAI_API_KEY: "da-shell" };
    const guardados = new Map<string, string | undefined>();
    aplicarChaves(
      env,
      [
        { variable: "OPENAI_API_KEY", value: "do-joca" },
        { variable: "HIGGSFIELD_API_KEY", value: "h" },
      ],
      guardados,
    );
    assert.deepStrictEqual(env, { OPENAI_API_KEY: "do-joca", HIGGSFIELD_API_KEY: "h" });
    aplicarChaves(env, [{ variable: "HIGGSFIELD_API_KEY", value: "h2" }], guardados);
    assert.deepStrictEqual(env, { OPENAI_API_KEY: "da-shell", HIGGSFIELD_API_KEY: "h2" });
    aplicarChaves(env, [], guardados);
    assert.deepStrictEqual(env, { OPENAI_API_KEY: "da-shell" });
  });

  it("lists signed-in gh accounts", () => {
    assert.deepStrictEqual(
      contasDoGh(
        '{"hosts":{"github.com":[{"login":"a","active":true,"state":"success"},{"login":"b","active":false,"state":"error"}]}}',
      ),
      [{ login: "a", active: true }],
    );
    assert.deepStrictEqual(contasDoGh("not json"), []);
  });

  it("builds the gws login command for the account's folder", () => {
    assert.deepStrictEqual(
      comandoDeLogin({ cli: "gws", accountId: "loja" }, "/h/.config/gws-loja", "darwin"),
      {
        texto: "GOOGLE_WORKSPACE_CLI_CONFIG_DIR='/h/.config/gws-loja' gws auth login",
        env: { GOOGLE_WORKSPACE_CLI_CONFIG_DIR: "/h/.config/gws-loja" },
      },
    );
    assert.strictEqual(comandoDeLogin({ cli: "gh" }, undefined, "win32").texto, "gh auth login");
  });

  it.effect("saves a key in the secret store and only its metadata in settings", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const casa = yield* fs.makeTempDirectoryScoped();
      const segredos = new Map<string, Uint8Array>();
      const cofre = Layer.succeed(ServerSecretStore.ServerSecretStore, {
        get: (nome: string) => Effect.succeed(Option.fromNullishOr(segredos.get(nome))),
        set: (nome: string, valor: Uint8Array) => Effect.sync(() => void segredos.set(nome, valor)),
        remove: (nome: string) => Effect.sync(() => void segredos.delete(nome)),
      } as unknown as ServerSecretStore.ServerSecretStore["Service"]);
      const semProcessos = Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, {
        spawn: () => Effect.fail("no processes in this test"),
      } as unknown as ChildProcessSpawner.ChildProcessSpawner["Service"]);
      const correr = <A, E>(
        efeito: Effect.Effect<
          A,
          E,
          | ServerSettings.ServerSettingsService
          | ServerSecretStore.ServerSecretStore
          | SqlClient.SqlClient
          | FileSystem.FileSystem
          | Path.Path
          | ChildProcessSpawner.ChildProcessSpawner
        >,
      ) =>
        efeito.pipe(
          Effect.provide(
            Layer.mergeAll(
              ServerSettings.ServerSettingsService.layerTest(),
              cofre,
              semProcessos,
              SqlitePersistence.layerMemory,
            ),
          ),
          Effect.provideService(HostProcess.HomeDirectory, casa),
        );

      const depois = yield* correr(
        Effect.gen(function* () {
          const primeiro = yield* atualizarConexoes({
            action: "apiKeySave",
            label: "Higgsfield",
            variable: "HIGGSFIELD_API_KEY",
            value: "hf-secret-9876",
          });
          const settings = yield* (yield* ServerSettings.ServerSettingsService).getSettings;
          return { primeiro, settings };
        }),
      );
      assert.strictEqual(
        new TextDecoder().decode(segredos.get(nomeDoSegredo("higgsfield"))),
        "hf-secret-9876",
      );
      assert.strictEqual(depois.settings.jocaApiKeys[0]?.last4, "9876");
      assert.notInclude(JSON.stringify(depois.settings), "hf-secret");
      assert.notInclude(JSON.stringify(depois.primeiro), "hf-secret");
      assert.strictEqual(depois.primeiro.apiKeys[0]?.stored, true);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );

  it.effect("shows what is known without waiting for a service that hangs", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const casa = yield* fs.makeTempDirectoryScoped();
      const arrancou = yield* Queue.unbounded<void>();
      const presos = Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, {
        spawn: () => Queue.offer(arrancou, undefined).pipe(Effect.andThen(Effect.never)),
      } as unknown as ChildProcessSpawner.ChildProcessSpawner["Service"]);
      const ler = (part?: "known" | "github") =>
        lerConexoes(part).pipe(
          Effect.provide(
            Layer.mergeAll(
              ServerSettings.ServerSettingsService.layerTest(),
              Layer.succeed(ServerSecretStore.ServerSecretStore, {
                get: () => Effect.succeedNone,
              } as unknown as ServerSecretStore.ServerSecretStore["Service"]),
              presos,
            ),
          ),
          Effect.provideService(HostProcess.HomeDirectory, casa),
        );

      const sabido = yield* ler("known");
      assert.deepStrictEqual(
        sabido.clis.map((cli) => cli.id),
        ["gws", "gh"],
      );

      const github = yield* ler("github").pipe(Effect.flip, Effect.forkScoped);
      yield* Queue.take(arrancou);
      yield* TestClock.adjust("10 seconds");
      assert.include((yield* Fiber.join(github)).message, "GitHub did not answer in time.");

      // The whole reading goes on without it, and says so instead of repeating an older answer.
      const tudo = yield* ler().pipe(Effect.forkScoped);
      yield* Queue.take(arrancou);
      yield* TestClock.adjust("10 seconds");
      assert.include(
        textoDasConexoes(yield* Fiber.join(tudo), {}),
        "- gh: could not be checked now",
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );
});
