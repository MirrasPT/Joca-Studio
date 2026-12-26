// JOCA: JOCA-CHEFE
import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../../config.ts";
import { liveThreadShell } from "../../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import { JocaChefe, layer } from "./JocaChefe.ts";
import { JOCA_CHEFE_DIR, JOCA_CHEFE_FICHEIRO, type TrabalhadorNovo } from "./tipos.ts";

const AGORA = Date.parse("2026-12-01T10:00:00Z");
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const idDoJoca = ProjectId.make("project:joca");
const jocaThreadId = ThreadId.make("thread:joca");
const fioDoJoca = ThreadId.make("thread:joca-rotina");

const novo = (id: string, extra: Partial<TrabalhadorNovo> = {}): TrabalhadorNovo => ({
  environmentId: null,
  maquina: null,
  threadId: ThreadId.make(id),
  projectId: ProjectId.make("project:loja"),
  titulo: `Trabalho ${id}`,
  tarefa: "Corrige",
  modelo: null,
  jocaThreadId,
  lancadoEm: iso(AGORA),
  ...extra,
});

const correr = <A, E>(
  body: Effect.Effect<
    A,
    E,
    JocaChefe | ServerConfig.ServerConfig | FileSystem.FileSystem | Path.Path
  >,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-chefe-test-" });
    yield* TestClock.setTime(AGORA);
    return yield* body.pipe(
      Effect.provide(
        layer.pipe(
          Layer.provideMerge(
            Layer.mergeAll(
              ServerConfig.layerTest(baseDir, baseDir),
              Layer.mock(ProjectService.ProjectService)({
                getByWorkspaceRoot: () => Effect.succeedSome({ id: idDoJoca } as never),
              }),
              Layer.mock(ThreadManagementService.ThreadManagementService)({
                getThreadShell: (id) =>
                  Effect.succeed(
                    id === fioDoJoca
                      ? { ...liveThreadShell(id), projectId: idDoJoca }
                      : liveThreadShell(id),
                  ),
              }),
            ),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("JocaChefe", () => {
  it.effect(
    "records project and internal JOCA workers, and refuses only JOCA's own main chat",
    () =>
      correr(
        Effect.gen(function* () {
          const chefe = yield* JocaChefe;
          yield* chefe.registar(novo("thread:joca"));
          yield* chefe.registar(novo("thread:joca-rotina", { projectId: null }));
          yield* chefe.registar(novo("thread:loja"));
          const ficheiro = yield* chefe.lerFicheiro;
          assert.deepStrictEqual(
            ficheiro.trabalhadores.map((t) => t.chave),
            ["local:thread:loja", "local:thread:joca-rotina"],
          );
          assert.isNotNull(ficheiro.vigia);
          assert.deepStrictEqual(
            yield* chefe.chaves,
            new Set(["local:thread:loja", "local:thread:joca-rotina"]),
          );
        }),
      ),
  );

  it.effect("keeps the launch time on a second send and fills a send's project", () =>
    correr(
      Effect.gen(function* () {
        const chefe = yield* JocaChefe;
        yield* chefe.registar(novo("thread:loja"));
        yield* TestClock.adjust("1 hour");
        yield* chefe.registar(
          novo("thread:loja", {
            projectId: null,
            titulo: "",
            tarefa: "Agora o teste",
            lancadoEm: iso(AGORA + 3_600_000),
          }),
        );
        const [t] = (yield* chefe.lerFicheiro).trabalhadores;
        assert.strictEqual(t?.lancadoEm, iso(AGORA));
        assert.strictEqual(t?.tarefa, "Agora o teste");
        assert.strictEqual(t?.titulo, "Trabalho thread:loja");
        assert.strictEqual(t?.atualizadoEm, iso(AGORA + 3_600_000));
      }),
    ),
  );

  it.effect("keeps at most 50 workers and drops them after 7 days", () =>
    correr(
      Effect.gen(function* () {
        const chefe = yield* JocaChefe;
        for (let index = 0; index < 52; index++) {
          yield* chefe.registar(novo(`thread:${index}`));
          yield* TestClock.adjust("1 second");
        }
        const trabalhadores = (yield* chefe.lerFicheiro).trabalhadores;
        assert.strictEqual(trabalhadores.length, 50);
        assert.isFalse(trabalhadores.some((t) => t.threadId === "thread:0"));
        yield* TestClock.adjust("7 days");
        assert.strictEqual((yield* chefe.chaves).size, 0);
        assert.deepStrictEqual(yield* chefe.paraAtividade, []);
      }),
    ),
  );

  it.effect("shows the watch's state, and unknown for a machine it could not read", () =>
    correr(
      Effect.gen(function* () {
        const chefe = yield* JocaChefe;
        const mac = EnvironmentId.make("environment-mac");
        yield* chefe.registar(novo("thread:a"));
        yield* chefe.registar(novo("thread:b", { environmentId: mac, maquina: "Mac" }));
        yield* chefe.mudar((atual) => ({
          ...atual,
          vigia: {
            versao: 1,
            fios: {
              "local:thread:a": { estado: "acabou" },
              [`${mac}:thread:b`]: { estado: "trabalhar" },
            },
            acabados: [],
            semLigacao: [mac],
          },
        }));
        const atividade = yield* chefe.paraAtividade;
        assert.deepStrictEqual(
          atividade.map((w) => [w.threadId, w.state, w.machine]),
          [
            ["thread:b", "unknown", "Mac"],
            ["thread:a", "done", null],
          ],
        );
      }),
    ),
  );

  it.effect("starts empty from an unreadable file", () =>
    correr(
      Effect.gen(function* () {
        const chefe = yield* JocaChefe;
        const config = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const pasta = path.join(config.stateDir, JOCA_CHEFE_DIR);
        yield* fileSystem.makeDirectory(pasta, { recursive: true });
        yield* fileSystem.writeFileString(path.join(pasta, JOCA_CHEFE_FICHEIRO), "{ estragado");
        assert.deepStrictEqual((yield* chefe.lerFicheiro).trabalhadores, []);
        yield* chefe.registar(novo("thread:loja"));
        assert.strictEqual((yield* chefe.lerFicheiro).trabalhadores.length, 1);
      }),
    ),
  );
});
