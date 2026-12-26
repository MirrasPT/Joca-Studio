// JOCA: BARRA-CHATS
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { ProjectId, type ServerSettingsError, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import * as EventStore from "../../orchestration-v2/EventStore.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as JocaEncurtarTitulos from "./JocaEncurtarTitulos.ts";
import { JOCA_BARRA_DIR, JOCA_BARRA_TITULOS } from "./tipos.ts";

const AGORA = Date.parse("2026-12-01T10:00:00Z");
const idDoJoca = ProjectId.make("project:joca");
const loja = ProjectId.make("project:loja");
const LONGO = "Fix the login page redirect";

type Fio = {
  readonly id: string;
  readonly title?: string;
  readonly projectId?: ProjectId;
  readonly archivedAt?: string | null;
  readonly titleRenamed?: boolean;
  readonly eventos?: ReadonlyArray<{ readonly commandId: string | null; readonly title: string }>;
};

const gerado = (id: string, extra: Partial<Fio> = {}): Fio => ({
  id,
  titleRenamed: false,
  ...extra,
});

const montar = (
  fios: ReadonlyArray<Fio>,
  definicoes: { threadTitleInstructions?: string } = {},
  aposReposicao = false,
) => {
  const despachos: Array<{
    readonly type: string;
    readonly commandId: string;
    readonly threadId: string;
    readonly regenerateTitle?: boolean;
  }> = [];
  // In memory, so every step finishes inside TestClock.adjust; real file I/O would race it.
  const ficheiros = new Map<string, string>();
  const naoExiste = (method: string) =>
    PlatformError.systemError({ _tag: "NotFound", module: "FileSystem", method });
  const memoria = FileSystem.makeNoop({
    readFileString: (caminho) =>
      Effect.suspend(() => {
        const texto = ficheiros.get(caminho);
        return texto === undefined
          ? Effect.fail(naoExiste("readFileString"))
          : Effect.succeed(texto);
      }),
    writeFileString: (caminho, texto) => Effect.sync(() => void ficheiros.set(caminho, texto)),
    makeDirectory: () => Effect.void,
    rename: (de, para) =>
      Effect.suspend(() => {
        const texto = ficheiros.get(de);
        if (texto === undefined) return Effect.fail(naoExiste("rename"));
        ficheiros.delete(de);
        ficheiros.set(para, texto);
        return Effect.void;
      }),
  });
  const porId = new Map(fios.map((fio) => [fio.id, fio]));
  const servicos = (baseDir: string) =>
    Layer.mergeAll(
      ServerConfig.layerTest(baseDir, baseDir),
      ServerSettings.layerTest(definicoes),
      Layer.mock(ProjectService.ProjectService)({
        getByWorkspaceRoot: () => Effect.succeedSome({ id: idDoJoca } as never),
      }),
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        listProjectThreads: () =>
          Effect.succeed(
            fios.map(
              (fio) =>
                ({
                  id: ThreadId.make(fio.id),
                  projectId: fio.projectId ?? loja,
                  title: fio.title ?? LONGO,
                }) as never,
            ),
          ),
        getThreadRecords: (threadId) => {
          const fio = porId.get(threadId);
          if (fio === undefined) return Effect.die(new Error(`no thread ${threadId}`));
          return Effect.succeed({
            thread: {
              id: threadId,
              projectId: fio.projectId ?? loja,
              title: fio.title ?? LONGO,
              archivedAt: fio.archivedAt ?? null,
              titleRegeneration: null,
              ...(fio.titleRenamed === undefined ? {} : { titleRenamed: fio.titleRenamed }),
            },
          } as never);
        },
        dispatch: (command) =>
          Effect.sync(() => {
            despachos.push(command as never);
            return {} as never;
          }),
      }),
      Layer.mock(EventStore.EventStoreV2)({
        read: (input) =>
          Stream.fromIterable(
            (porId.get(input?.threadId ?? "")?.eventos ?? []).map(
              (evento, sequence) =>
                ({
                  sequence,
                  commandId: evento.commandId,
                  event: { type: "thread.metadata-updated", payload: { title: evento.title } },
                }) as never,
            ),
          ),
      }),
    ).pipe(Layer.provide(NodeServices.layer));

  const correr = <A, E>(
    body: (input: {
      readonly arrancar: Effect.Effect<
        void,
        PlatformError.PlatformError | ServerSettingsError,
        Scope.Scope | Path.Path | SqlClient.SqlClient
      >;
      readonly estado: Effect.Effect<JocaEncurtarTitulos.FicheiroDosTitulos | null>;
    }) => Effect.Effect<
      A,
      E,
      Scope.Scope | FileSystem.FileSystem | Path.Path | SqlClient.SqlClient
    >,
  ) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-encurtar-" });
      yield* TestClock.setTime(AGORA);
      if (aposReposicao) {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE assistants_control (suspended_at TEXT, suspended_by TEXT)`;
        yield* sql`INSERT INTO assistants_control VALUES ('2026-12-01', 'restore')`;
      }
      const camada = servicos(baseDir);
      const config = yield* ServerConfig.ServerConfig.pipe(Effect.provide(camada));
      const caminho = path.join(config.stateDir, JOCA_BARRA_DIR, JOCA_BARRA_TITULOS);
      const arrancar = JocaEncurtarTitulos.make.pipe(
        Effect.flatMap((servico) => servico.start()),
        Effect.provide(camada),
        Effect.provideService(FileSystem.FileSystem, memoria),
      );
      const estado = Effect.sync(() => {
        const texto = ficheiros.get(caminho);
        return texto === undefined
          ? null
          : (JSON.parse(texto) as JocaEncurtarTitulos.FicheiroDosTitulos);
      });
      return yield* body({ arrancar, estado });
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.merge(NodeServices.layer, NodeSqliteClient.layer({ filename: ":memory:" })),
      ),
    );

  return { despachos, correr };
};

it.effect("leaves the titles alone after a restore, until the person takes things up again", () => {
  const { despachos, correr } = montar([gerado("a")], {}, true);
  return correr(({ arrancar, estado }) =>
    Effect.gen(function* () {
      yield* arrancar;
      yield* TestClock.adjust("5 minutes");
      assert.strictEqual(despachos.length, 0);
      assert.isNull(yield* estado);
    }),
  );
});

it.effect("asks for a new title only on generated long titles, one every 20 seconds", () => {
  const { despachos, correr } = montar([
    gerado("a"),
    gerado("b"),
    { id: "renomeado", titleRenamed: true },
    { id: "antigo-renomeado", eventos: [{ commandId: "rename-1", title: LONGO }] },
    gerado("arquivado", { archivedAt: "2026-11-01T00:00:00.000Z" }),
    gerado("curto", { title: "Login redirect fix" }),
    gerado("do-joca", { projectId: idDoJoca }),
    {
      id: "antigo-gerado",
      eventos: [
        { commandId: "cmd-1:title-complete", title: LONGO },
        { commandId: "branch-1", title: LONGO },
      ],
    },
  ]);
  return correr(({ arrancar, estado }) =>
    Effect.gen(function* () {
      yield* arrancar;
      yield* TestClock.adjust("2 minutes");
      assert.strictEqual(despachos.length, 0);
      yield* TestClock.adjust("20 seconds");
      assert.deepStrictEqual(despachos, [
        {
          type: "thread.metadata.update",
          commandId: "joca-barra:titulo:a",
          threadId: "a",
          regenerateTitle: true,
        },
      ]);
      yield* TestClock.adjust("40 seconds");
      assert.deepStrictEqual(
        despachos.map((despacho) => despacho.threadId),
        ["a", "b"],
      );
      yield* TestClock.adjust("10 minutes");
      assert.deepStrictEqual(
        despachos.map((despacho) => despacho.threadId),
        ["a", "b", "antigo-gerado"],
      );
      const fim = yield* estado;
      assert.strictEqual(fim?.motivo, "feito");
      assert.isString(fim?.feitoEm);
      assert.deepStrictEqual(fim?.tentados, [
        "a",
        "b",
        "renomeado",
        "antigo-renomeado",
        "arquivado",
        "antigo-gerado",
      ]);
    }),
  );
});

it.effect("runs once per machine: a second start dispatches nothing", () => {
  const { despachos, correr } = montar([gerado("a"), gerado("b"), gerado("c")]);
  return correr(({ arrancar }) =>
    Effect.gen(function* () {
      yield* arrancar;
      yield* TestClock.adjust("2 minutes");
      yield* TestClock.adjust("60 seconds");
      assert.strictEqual(despachos.length, 3);
      yield* arrancar;
      yield* TestClock.adjust("1 hour");
      assert.strictEqual(despachos.length, 3);
    }),
  );
});

it.effect("resumes after a restart without repeating the threads it already tried", () => {
  const { despachos, correr } = montar([gerado("a"), gerado("b"), gerado("c")]);
  return correr(({ arrancar, estado }) =>
    Effect.gen(function* () {
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* arrancar;
          yield* TestClock.adjust("2 minutes");
          yield* TestClock.adjust("40 seconds");
        }),
      );
      assert.deepStrictEqual((yield* estado)?.tentados, ["a", "b"]);
      assert.isNull((yield* estado)?.feitoEm);
      yield* arrancar;
      yield* TestClock.adjust("10 minutes");
      assert.deepStrictEqual(
        despachos.map((despacho) => despacho.threadId),
        ["a", "b", "c"],
      );
    }),
  );
});

it.effect("stops at 300 threads", () => {
  const { despachos, correr } = montar(
    Array.from({ length: 305 }, (_, index) => gerado(`fio-${index}`)),
  );
  return correr(({ arrancar, estado }) =>
    Effect.gen(function* () {
      yield* arrancar;
      yield* TestClock.adjust("3 hours");
      assert.strictEqual(despachos.length, 300);
      assert.strictEqual((yield* estado)?.motivo, "feito");
    }),
  );
});

it.effect("leaves every title alone when the user has title instructions", () => {
  const { despachos, correr } = montar([gerado("a")], {
    threadTitleInstructions: "Prefix every title with the team name.",
  });
  return correr(({ arrancar, estado }) =>
    Effect.gen(function* () {
      yield* arrancar;
      yield* TestClock.adjust("1 hour");
      assert.strictEqual(despachos.length, 0);
      const fim = yield* estado;
      assert.strictEqual(fim?.motivo, "instrucoes");
      assert.isString(fim?.feitoEm);
    }),
  );
});
