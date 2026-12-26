// oxlint-disable effecttsgo/node-builtin-import -- instalações inventadas, em pastas temporárias, com bases reais.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as DesktopUpdates from "../../updates/DesktopUpdates.ts";
import { ElectronUpdaterQuitAndInstallError } from "../../electron/ElectronUpdater.ts";
import { makeHarness, type UpdatesHarnessOptions } from "../../updates/updatesTestHarness.ts";
import * as VersaoAnterior from "./VersaoAnterior.ts";

const base = (pasta: string, migracoes: ReadonlyArray<string>) => {
  NodeFS.mkdirSync(pasta, { recursive: true });
  const db = new NodeSqlite.DatabaseSync(NodePath.join(pasta, "statev2.sqlite"));
  db.exec("CREATE TABLE effect_sql_migrations (migration_id INTEGER, name TEXT)");
  for (const [indice, nome] of migracoes.entries()) {
    db.prepare("INSERT INTO effect_sql_migrations VALUES (?, ?)").run(indice + 1, nome);
  }
  db.close();
};

/** A 2.0.0 instalada; pede para ver e voltar à 1.0.0, que conhecia `antes`. */
const verEVoltar = (
  antes: ReadonlyArray<string> | null,
  agora: ReadonlyArray<string>,
  quitAndInstall?: UpdatesHarnessOptions["quitAndInstall"],
) => {
  const casa = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-voltar-"));
  const preparadas: string[] = [];
  const harness = makeHarness({
    appVersion: "2.0.0",
    env: { T3CODE_HOME: casa },
    ...(quitAndInstall === undefined ? {} : { quitAndInstall }),
  });
  const layerApp = Layer.succeed(VersaoAnterior.JocaAppAnterior, {
    app: {
      origem: () => Effect.succeed("saved" as const),
      preparar: (versao) =>
        Effect.sync(() => {
          preparadas.push(versao);
          harness.emit("update-downloaded", { version: versao });
        }),
      desistir: Effect.void,
    },
  });
  return Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const copias = NodePath.join(environment.homeDirectory, ".joca-studio-copias");
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        NodeFS.rmSync(environment.homeDirectory, { recursive: true, force: true });
        NodeFS.rmSync(casa, { recursive: true, force: true });
      }),
    );
    base(environment.stateDir, agora);
    if (antes !== null) {
      base(NodePath.join(copias, "2026-01-01_100000_v1.0.0", "userdata"), antes);
    }
    yield* (yield* DesktopUpdates.DesktopUpdates).configure;
    const voltar = yield* VersaoAnterior.JocaVoltar;
    const visto = yield* voltar.ver;
    const resultado = yield* voltar.voltar("1.0.0");
    const { downloadedVersion } = yield* (yield* DesktopUpdates.DesktopUpdates).getState;
    return {
      visto,
      resultado,
      preparadas,
      downloadedVersion,
      instalacoes: harness.quitAndInstalls(),
    };
  }).pipe(
    Effect.scoped,
    Effect.provide(
      VersaoAnterior.layer.pipe(
        Layer.provide(layerApp),
        Layer.provideMerge(Layer.merge(TestClock.layer(), harness.layer)),
      ),
    ),
  );
};

describe("JocaVoltar", () => {
  it.effect("recusa, sem tocar em nada, dados com uma migração que a anterior não conhece", () =>
    Effect.gen(function* () {
      const feito = yield* verEVoltar(["Inicio"], ["Inicio", "Nova"]);
      assert.deepStrictEqual(feito.visto, {
        state: "incompatible",
        version: "1.0.0",
        migrations: ["2_Nova"],
      });
      assert.strictEqual(feito.resultado.failure, "changed");
      assert.deepStrictEqual([feito.preparadas, feito.instalacoes], [[], 0]);
    }),
  );

  it.effect("volta pelo atualizador quando a anterior conhece todas as migrações", () =>
    Effect.gen(function* () {
      const feito = yield* verEVoltar(["Inicio"], ["Inicio"]);
      assert.deepStrictEqual(feito.visto, { state: "ready", version: "1.0.0", source: "saved" });
      assert.strictEqual(feito.resultado.failure, null);
      assert.deepStrictEqual([feito.preparadas, feito.instalacoes], [["1.0.0"], 1]);
    }),
  );

  it.effect("uma instalação que falha não deixa a versão anterior anunciada como pronta", () =>
    Effect.gen(function* () {
      const falha = new ElectronUpdaterQuitAndInstallError({
        channel: null,
        isSilent: true,
        isForceRunAfter: true,
        cause: "disco cheio",
      });
      const feito = yield* verEVoltar(["Inicio"], ["Inicio"], Effect.fail(falha));
      assert.strictEqual(feito.resultado.failure, "install");
      assert.strictEqual(feito.downloadedVersion, null);
    }),
  );

  it.effect("diz que não há versão anterior quando não há cópia de nenhuma", () =>
    Effect.gen(function* () {
      const feito = yield* verEVoltar(null, ["Inicio"]);
      assert.deepStrictEqual(feito.visto, { state: "none" });
      assert.deepStrictEqual([feito.preparadas, feito.instalacoes], [[], 0]);
    }),
  );
});
