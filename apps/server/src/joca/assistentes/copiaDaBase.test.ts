import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { FetchHttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { copyBeforeUpdate } from "../../persistence/copyBeforeUpdate.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import { cuidarDaCopiaDaBase, lerCopiaDaBase } from "./copiaDaBase.ts";
import * as JocaAssistentes from "./JocaAssistentes.ts";

const comBancada = Effect.provide(
  JocaAvisos.layer.pipe(
    Layer.provideMerge(
      Layer.effect(JocaAssistentes.JocaAssistentes, JocaAssistentes.make).pipe(
        Layer.provideMerge(Sqlite.layerMemory),
        Layer.provide(
          Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
            getEnvironmentId: Effect.succeed(EnvironmentId.make("env-dev")),
          }),
        ),
      ),
    ),
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provideMerge(
      Layer.mergeAll(
        ServerConfig.layerTest(process.cwd(), { prefix: "joca-copia-" }),
        SecureRandom.layerWebCrypto,
        ServerSettings.layerTest(),
        FetchHttpClient.layer,
      ),
    ),
    Layer.provideMerge(NodeServices.layer),
  ),
);

it.effect("the copy from before an update is told once and goes on the day it said", () =>
  Effect.gen(function* () {
    const avisos = (yield* JocaAvisos.JocaAvisos).todos;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { dbPath } = yield* ServerConfig.ServerConfig;
    yield* TestClock.setTime(Date.parse("2026-12-01T12:00:00.000Z"));
    yield* cuidarDaCopiaDaBase;
    assert.isNull(yield* lerCopiaDaBase);
    assert.deepEqual(yield* avisos, []);
    const pasta = path.join(path.dirname(dbPath), "antes-de-atualizar");
    const file = path.join(pasta, "statev2-178.sqlite");
    yield* fileSystem.makeDirectory(pasta, { recursive: true });
    yield* fileSystem.writeFileString(file, "cópia");
    yield* fileSystem.utimes(
      file,
      Date.parse("2026-12-01T10:00:00Z") / 1000,
      Date.parse("2026-12-01T10:00:00Z") / 1000,
    );

    yield* cuidarDaCopiaDaBase;
    yield* cuidarDaCopiaDaBase;

    const dados = yield* avisos;
    assert.equal(dados.length, 1);
    assert.include(dados[0]?.body, file);
    assert.include(dados[0]?.body, "01/12/2026");
    assert.include(dados[0]?.body, "31/12/2026");
    assert.deepEqual(yield* lerCopiaDaBase, {
      file,
      database: dbPath,
      savedAt: "2026-12-01T10:00:00.000Z",
      deleteAfter: "2026-12-31T12:00:00.000Z",
    });

    yield* TestClock.adjust("29 days");
    yield* cuidarDaCopiaDaBase;
    assert.isTrue(yield* fileSystem.exists(file));
    yield* TestClock.adjust("1 day");
    yield* cuidarDaCopiaDaBase;
    assert.deepEqual(yield* fileSystem.readDirectory(pasta), []);
    assert.isNull(yield* lerCopiaDaBase);
    assert.equal((yield* avisos).length, 1);
  }).pipe(comBancada),
);

it.effect("the copy of a second update is told again and kept its whole time", () =>
  Effect.gen(function* () {
    const avisos = (yield* JocaAvisos.JocaAvisos).todos;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { dbPath } = yield* ServerConfig.ServerConfig;
    const file = path.join(path.dirname(dbPath), "antes-de-atualizar", "statev2-178.sqlite");
    const atualizar = (dia: string) =>
      copyBeforeUpdate(178).pipe(
        Effect.provide(NodeSqliteClient.layer({ filename: dbPath })),
        Effect.andThen(TestClock.setTime(Date.parse(dia))),
        Effect.andThen(fileSystem.utimes(file, Date.parse(dia) / 1000, Date.parse(dia) / 1000)),
      );
    yield* atualizar("2026-12-01T12:00:00.000Z");
    yield* cuidarDaCopiaDaBase;
    assert.equal((yield* avisos).length, 1);

    // Back to the older version by the four steps, which leave the deadline there, and updated again.
    yield* atualizar("2027-02-01T12:00:00.000Z");
    yield* cuidarDaCopiaDaBase;

    assert.isTrue(yield* fileSystem.exists(file));
    assert.equal((yield* avisos).length, 2);
    assert.deepInclude(yield* lerCopiaDaBase, { deleteAfter: "2027-03-03T12:00:00.000Z" });
  }).pipe(comBancada),
);

it.effect("the copy stays past its day while JOCA is still coming in", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { dbPath } = yield* ServerConfig.ServerConfig;
    const pasta = path.join(path.dirname(dbPath), "antes-de-atualizar");
    const file = path.join(pasta, "statev2-178.sqlite");
    yield* fileSystem.makeDirectory(pasta, { recursive: true });
    yield* fileSystem.writeFileString(file, "cópia");
    const feita = Date.parse("2026-12-01T10:00:00Z");
    yield* fileSystem.utimes(file, feita / 1000, feita / 1000);
    yield* TestClock.setTime(feita);
    yield* sql`
      INSERT INTO assistant_imports (
        source, assistant_id, step, backup_dir, started_at, updated_at
      ) VALUES ('legacy-home', 'joca', 'verify', '', '2026-12-01', '2026-12-01')
    `;
    yield* cuidarDaCopiaDaBase;
    yield* TestClock.adjust("40 days");

    yield* cuidarDaCopiaDaBase;
    assert.isTrue(yield* fileSystem.exists(file));

    // Once it is over there are still some days to go back.
    yield* sql`UPDATE assistant_imports SET step = 'done'`;
    yield* cuidarDaCopiaDaBase;
    assert.isTrue(yield* fileSystem.exists(file));
    yield* TestClock.adjust("7 days");
    yield* cuidarDaCopiaDaBase;
    assert.isFalse(yield* fileSystem.exists(file));
  }).pipe(comBancada),
);

it.effect("a clock set back when the copy is told does not get it deleted once corrected", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { dbPath } = yield* ServerConfig.ServerConfig;
    const pasta = path.join(path.dirname(dbPath), "antes-de-atualizar");
    const file = path.join(pasta, "statev2-178.sqlite");
    yield* fileSystem.makeDirectory(pasta, { recursive: true });
    yield* fileSystem.writeFileString(file, "cópia");
    const feita = Date.parse("2026-12-01T10:00:00Z");
    yield* fileSystem.utimes(file, feita / 1000, feita / 1000);
    yield* TestClock.setTime(Date.parse("2020-01-01T12:00:00.000Z"));
    yield* cuidarDaCopiaDaBase;

    yield* TestClock.setTime(Date.parse("2026-12-02T12:00:00.000Z"));
    yield* cuidarDaCopiaDaBase;

    assert.isTrue(yield* fileSystem.exists(file));
    assert.deepInclude(yield* lerCopiaDaBase, { deleteAfter: "2026-12-31T10:00:00.000Z" });
  }).pipe(comBancada),
);
