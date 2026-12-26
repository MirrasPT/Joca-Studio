// oxlint-disable effecttsgo/node-builtin-import -- a composição copia uma pasta de dados falsa em os.tmpdir().
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";

import * as DesktopConfig from "../../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as ElectronApp from "../../electron/ElectronApp.ts";
import * as ElectronUpdater from "../../electron/ElectronUpdater.ts";
import * as AtualizadorMac from "./AtualizadorMac.ts";
import { criarAtualizadorComCopia } from "./AtualizadorWindows.ts";
import { CopiaRecusada } from "./copiaDados.ts";
import { JocaAppAnterior } from "./VersaoAnterior.ts";

function base(passos: string[]): ElectronUpdater.ElectronUpdater["Service"] {
  const nada = () => Effect.void;
  return ElectronUpdater.ElectronUpdater.of({
    setFeedURL: nada,
    setAutoDownload: nada,
    setAutoInstallOnAppQuit: nada,
    setChannel: nada,
    setAllowPrerelease: nada,
    allowDowngrade: Effect.succeed(false),
    setAllowDowngrade: nada,
    setFullChangelog: nada,
    setDisableDifferentialDownload: nada,
    checkForUpdates: () => Effect.sync(() => void passos.push("check")),
    prepareInstall: Effect.void,
    downloadUpdate: Effect.sync(() => void passos.push("download")),
    quitAndInstall: ({ isSilent, isForceRunAfter }) =>
      Effect.sync(() => void passos.push(`instalar:${isSilent}:${isForceRunAfter}`)),
    on: () => Effect.void,
  });
}

describe("AtualizadorWindows", () => {
  it.effect("se a cópia falha, não chama a instalação da base", () =>
    Effect.gen(function* () {
      const passos: string[] = [];
      const atualizador = criarAtualizadorComCopia(base(passos), () =>
        Promise.reject(new Error("disco cheio")),
      );
      const saida = yield* Effect.exit(
        atualizador.quitAndInstall({ isSilent: true, isForceRunAfter: true }),
      );
      const razao = Exit.isFailure(saida) ? saida.cause.reasons[0] : undefined;
      const falha = razao?._tag === "Fail" ? razao.error : undefined;
      assert.instanceOf(falha, ElectronUpdater.ElectronUpdaterQuitAndInstallError);
      assert.strictEqual(falha?.channel, null);
      assert.strictEqual(falha?.isSilent, true);
      assert.strictEqual(
        falha?.message,
        "Could not back up your data before updating; nothing was installed.",
      );
      assert.deepStrictEqual(passos, []);
    }),
  );

  it.effect("com um ficheiro aberto noutro programa, o erro que a pessoa vê diz qual é", () =>
    Effect.gen(function* () {
      const aberto = "C:\\Users\\dev\\.joca-studio\\assistentes\\a1\\notas.md";
      const atualizador = criarAtualizadorComCopia(base([]), () =>
        Promise.reject(
          new CopiaRecusada({ motivo: "aberto", caminho: aberto, cause: new Error("EBUSY") }),
        ),
      );
      const falha = yield* Effect.flip(
        atualizador.quitAndInstall({ isSilent: true, isForceRunAfter: true }),
      );
      assert.strictEqual(
        falha.message,
        `Could not back up your data before updating; nothing was installed. Another program has this file open: ${aberto}. Close it and try again.`,
      );
    }),
  );

  it.effect("com a cópia feita, instala uma vez com as mesmas opções, depois da cópia", () =>
    Effect.gen(function* () {
      const passos: string[] = [];
      const atualizador = criarAtualizadorComCopia(base(passos), async () => {
        passos.push("copia");
        return "C:/copias/2026-12-01_090507_v1.0.8";
      });
      yield* atualizador.quitAndInstall({ isSilent: true, isForceRunAfter: false });
      assert.deepStrictEqual(passos, ["copia", "instalar:true:false"]);

      yield* atualizador.checkForUpdates(false);
      assert.strictEqual(passos.at(-1), "check");
    }),
  );
});

// O que a `main.ts` monta em cada plataforma; de falso, só o electron-updater e a pasta do Chromium.
describe.each(["linux", "win32"] as const)("atualizador da app em %s", (plataforma) => {
  const preparar = Effect.gen(function* () {
    const casa = yield* Effect.acquireRelease(
      Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-composicao-"))),
      (pasta) => Effect.sync(() => NodeFS.rmSync(pasta, { recursive: true, force: true })),
    );
    const copias = NodePath.join(casa, ".joca-studio-copias");
    const passos: string[] = [];
    const layerAmbiente = DesktopEnvironment.layer({
      dirname: "/repo/apps/desktop/src",
      homeDirectory: casa,
      platform: plataforma,
      processArch: "x64",
      appVersion: "1.0.30",
      appPath: "/repo",
      isPackaged: true,
      resourcesPath: "/missing/resources",
      runningUnderArm64Translation: false,
    }).pipe(
      Layer.provide(
        Layer.merge(
          NodeServices.layer,
          DesktopConfig.layerTest({ T3CODE_HOME: NodePath.join(casa, ".joca-studio") }),
        ),
      ),
    );
    const layer = AtualizadorMac.criarLayer({
      atualizador: Layer.succeed(ElectronUpdater.ElectronUpdater, {
        ...base(passos),
        quitAndInstall: () =>
          Effect.sync(() => {
            const completas = NodeFS.readdirSync(copias).filter((nome) =>
              NodeFS.existsSync(NodePath.join(copias, nome, "copia-ok.json")),
            );
            passos.push(`instalar com ${completas.length} cópia`);
          }),
      }),
      dados: () => NodePath.join(casa, ".config", "electron"),
    }).pipe(
      Layer.provide(ElectronApp.layer),
      Layer.provideMerge(layerAmbiente),
      Layer.provide(Layer.succeed(HostProcess.Platform, plataforma)),
    );
    return { copias, passos, layer };
  });
  /** Escreve a base de dados do Studio e carrega em instalar. */
  const instalar = Effect.fn(function* (escreverBase: (caminho: string) => void) {
    const { stateDir } = yield* DesktopEnvironment.DesktopEnvironment;
    NodeFS.mkdirSync(stateDir, { recursive: true });
    escreverBase(NodePath.join(stateDir, "statev2.sqlite"));
    const atualizador = yield* ElectronUpdater.ElectronUpdater;
    yield* atualizador.quitAndInstall({ isSilent: true, isForceRunAfter: true });
    return yield* JocaAppAnterior;
  });

  it.live("só instala com a cópia dos dados já feita, e regista-a", () =>
    Effect.gen(function* () {
      const { copias, passos, layer } = yield* preparar;

      const { app } = yield* instalar((caminho) => {
        const sqlite = new NodeSqlite.DatabaseSync(caminho);
        sqlite.exec("PRAGMA journal_mode=WAL; CREATE TABLE t (x INTEGER);");
        sqlite.close();
      }).pipe(Effect.provide(layer));

      assert.deepStrictEqual(passos, ["instalar com 1 cópia"]);
      assert.include(
        NodeFS.readFileSync(NodePath.join(copias, "atualizacoes.log"), "utf8"),
        "cópia dos dados: feita",
      );
      assert.strictEqual(app === null, plataforma === "linux");
    }),
  );

  it.live("com uma base que não se consegue copiar, não instala", () =>
    Effect.gen(function* () {
      const { passos, layer } = yield* preparar;

      const saida = yield* Effect.exit(
        instalar((caminho) => NodeFS.writeFileSync(caminho, "isto não é uma base")).pipe(
          Effect.provide(layer),
        ),
      );

      assert.isTrue(Exit.isFailure(saida));
      assert.deepStrictEqual(passos, []);
    }),
  );
});
