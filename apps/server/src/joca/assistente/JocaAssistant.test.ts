// JOCA: ASSIST
import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { CommandId, EnvironmentId, ProjectId } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";

import * as ServerConfig from "../../config.ts";
import * as GitManager from "../../git/GitManager.ts";
import * as GitWorkflow from "../../git/GitWorkflowService.ts";
import * as RuntimeLayer from "../../orchestration-v2/runtimeLayer.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ProcessRunner from "../../processRunner.ts";
import * as ManagedProjectFolders from "../../project/ManagedProjectFolders.ts";
import * as ProjectEnrichmentService from "../../project/ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "../../project/ProjectFaviconResolver.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as RepositoryIdentityResolver from "../../project/RepositoryIdentityResolver.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import * as WorkspacePaths from "../../workspace/WorkspacePaths.ts";
import { gravarMaquina } from "../cofre/armazem.ts";
import { JOCA_COFRE_DIR } from "../cofre/tipos.ts";
import {
  JOCA_ASSISTANT_AGENTS_MD,
  JOCA_ASSISTANT_CLAUDE_MD,
  JOCA_ASSISTANT_INSTRUCOES_MD,
  JOCA_ASSISTANT_PREFERENCIAS_MD,
} from "./identidade.ts";
import * as JocaAssistant from "./JocaAssistant.ts";

const layerEnrichment = ProjectEnrichmentService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.succeed(RepositoryIdentityResolver.RepositoryIdentityResolver, {
        resolve: () => Effect.succeed(null),
      }),
      Layer.succeed(ProjectFaviconResolver.ProjectFaviconResolver, {
        invalidate: () => Effect.void,
        resolvePath: () => Effect.succeed(null),
      }),
    ),
  ),
);

const layer = (baseDir: string) =>
  JocaAssistant.layer.pipe(
    Layer.provideMerge(ManagedProjectFolders.layer),
    Layer.provideMerge(RuntimeLayer.layerProjectService),
    Layer.provideMerge(layerEnrichment),
    Layer.provideMerge(WorkspacePaths.layer),
    Layer.provideMerge(
      GitWorkflow.layer.pipe(
        Layer.provide(VcsDriverRegistry.layer.pipe(Layer.provide(VcsProcess.layer))),
        Layer.provide(Layer.mock(GitManager.GitManager)({})),
      ),
    ),
    Layer.provideMerge(GitVcsDriver.layer.pipe(Layer.provide(VcsProcess.layer))),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(ServerSettings.layerTest()),
    Layer.provideMerge(ServerConfig.layerTest(baseDir, baseDir)),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

const withJoca = <A, E>(
  body: (input: {
    readonly baseDir: string;
  }) => Effect.Effect<
    A,
    E,
    | JocaAssistant.JocaAssistant
    | ProjectService.ProjectService
    | ServerSettings.ServerSettingsService
    | ServerConfig.ServerConfig
    | SecureRandom.SecureRandom
    | NodeServices.NodeServices
    | Scope.Scope
  >,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-assistant-" });
    return yield* body({ baseDir }).pipe(Effect.provide(layer(baseDir)));
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

/** JOCA as an older version made it: its folder and its project. */
const comJoca = Effect.fnUntraced(function* (baseDir: string) {
  const projects = yield* ProjectService.ProjectService;
  const fileSystem = yield* FileSystem.FileSystem;
  const folder = JocaAssistant.jocaAssistantRoot(baseDir, yield* Path.Path);
  yield* fileSystem.makeDirectory(folder);
  const { project } = yield* projects.bootstrap({
    commandId: CommandId.make("joca-de-antes"),
    projectId: ProjectId.make("joca-de-antes"),
    title: "JOCA",
    workspaceRoot: folder,
  });
  return { folder, project };
});

it.effect("puts back what is missing in JOCA's folder and answers with its project", () =>
  withJoca(({ baseDir }) =>
    Effect.gen(function* () {
      const joca = yield* JocaAssistant.JocaAssistant;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { folder, project } = yield* comJoca(baseDir);

      assert.deepStrictEqual(yield* joca.ensure, { projectId: project.id, workspaceRoot: folder });

      assert.deepStrictEqual(yield* joca.root, Option.some(folder));
      assert.equal((yield* fileSystem.stat(path.join(folder, "memoria"))).type, "Directory");
      assert.equal(
        yield* fileSystem.readFileString(path.join(folder, "AGENTS.md")),
        JOCA_ASSISTANT_AGENTS_MD,
      );
      assert.equal(
        yield* fileSystem.readFileString(path.join(folder, "CLAUDE.md")),
        JOCA_ASSISTANT_CLAUDE_MD,
      );
    }),
  ),
);

it.effect(
  "never makes a JOCA: without one, or after it was deleted, it is a chat of no project",
  () =>
    withJoca(({ baseDir }) =>
      Effect.gen(function* () {
        const joca = yield* JocaAssistant.JocaAssistant;
        const projects = yield* ProjectService.ProjectService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const folder = JocaAssistant.jocaAssistantRoot(baseDir, path);

        const [solto, outro] = yield* Effect.all([joca.ensure, joca.ensure], {
          concurrency: "unbounded",
        });

        assert.deepStrictEqual(outro, solto);
        assert.notEqual(solto.workspaceRoot, folder);
        assert.isFalse(yield* fileSystem.exists(folder));
        assert.equal((yield* projects.snapshot).projects.length, 1);

        yield* comJoca(baseDir);
        yield* fileSystem.writeFileString(path.join(folder, ".apagado"), "");
        assert.deepStrictEqual(yield* joca.ensure, solto);
      }),
    ),
);

it.effect("leaves an identity the owner rewrote alone", () =>
  withJoca(({ baseDir }) =>
    Effect.gen(function* () {
      const joca = yield* JocaAssistant.JocaAssistant;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { folder } = yield* comJoca(baseDir);
      yield* fileSystem.writeFileString(path.join(folder, "AGENTS.md"), "# Mine\n");

      yield* joca.ensure;
      yield* joca.ensure;

      assert.equal(yield* fileSystem.readFileString(path.join(folder, "AGENTS.md")), "# Mine\n");
      assert.equal(
        yield* fileSystem.readFileString(path.join(folder, "CLAUDE.md")),
        JOCA_ASSISTANT_CLAUDE_MD,
      );
      // JOCA: JOCA-V2 — an older home still gets the office files, once.
      assert.equal(
        yield* fileSystem.readFileString(path.join(folder, "INSTRUCOES.md")),
        JOCA_ASSISTANT_INSTRUCOES_MD,
      );
      assert.equal(
        yield* fileSystem.readFileString(path.join(folder, "PREFERENCIAS.md")),
        JOCA_ASSISTANT_PREFERENCIAS_MD,
      );
      yield* fileSystem.writeFileString(path.join(folder, "PREFERENCIAS.md"), "Minhas.\n");
      yield* joca.ensure;
      assert.equal(
        yield* fileSystem.readFileString(path.join(folder, "PREFERENCIAS.md")),
        "Minhas.\n",
      );
    }),
  ),
);

it.effect("keeps JOCA's chat out of auto-settle, and puts that back after a change", () =>
  withJoca(({ baseDir }) =>
    Effect.gen(function* () {
      const joca = yield* JocaAssistant.JocaAssistant;
      const settings = yield* ServerSettings.ServerSettingsService;
      yield* comJoca(baseDir);
      const { projectId } = yield* joca.ensure;
      const stored = settings.getSettings.pipe(
        Effect.map(({ projectSettingsOverrides }) => projectSettingsOverrides[projectId]),
      );
      assert.deepEqual(yield* stored, {
        sidebarAutoSettleAfterDays: null,
        sidebarAutoSettleOnMerge: false,
      });

      yield* settings.updateSettings({
        projectSettingsOverrides: {
          [projectId]: { sidebarAutoSettleAfterDays: 3, defaultAutoPull: true },
        },
      });
      yield* joca.ensure;

      assert.deepEqual(yield* stored, {
        sidebarAutoSettleAfterDays: null,
        sidebarAutoSettleOnMerge: false,
        defaultAutoPull: true,
      });
    }),
  ),
);

// JOCA: JOCA-CHEFE
it.effect("refuses to open JOCA here when its home is another machine", () =>
  withJoca(({ baseDir }) =>
    Effect.gen(function* () {
      const joca = yield* JocaAssistant.JocaAssistant;
      const projects = yield* ProjectService.ProjectService;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      yield* gravarMaquina(
        path.join(config.stateDir, JOCA_COFRE_DIR),
        EnvironmentId.make("environment-mac"),
      );

      const failure = yield* Effect.flip(joca.ensure);

      assert.equal(failure.reason, "elsewhere");
      assert.equal(failure.message, "The assistant lives on another machine; open it there.");
      assert.lengthOf((yield* projects.snapshot).projects, 0);

      const { folder } = yield* comJoca(baseDir);
      yield* gravarMaquina(path.join(config.stateDir, JOCA_COFRE_DIR), null);
      assert.equal((yield* joca.ensure).workspaceRoot, folder);
    }),
  ),
);

it.effect("is not available when the data dir sits inside a Git checkout", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const checkout = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-assistant-repo-" });
    yield* ProcessRunner.ProcessRunner.pipe(
      Effect.flatMap((runner) =>
        runner.run({ command: "git", args: ["-C", checkout, "init", "--quiet"] }),
      ),
      Effect.provide(ProcessRunner.layer),
    );
    const baseDir = path.join(checkout, ".t3");
    yield* fileSystem.makeDirectory(baseDir);
    yield* Effect.gen(function* () {
      const joca = yield* JocaAssistant.JocaAssistant;
      assert.isTrue(Option.isNone(yield* joca.root));
      const failure = yield* Effect.flip(joca.ensure);
      assert.equal(failure.reason, "unavailable");
      assert.isFalse(yield* fileSystem.exists(JocaAssistant.jocaAssistantRoot(baseDir, path)));
    }).pipe(Effect.provide(layer(baseDir)));
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);
