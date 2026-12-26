// JOCA: ROT — o projeto do JOCA, o chat principal e os fios que correm sem o dono.
import {
  isListedThreadLineage,
  type OrchestrationV2ThreadShell,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../../../config.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import { jocaAssistantRoot } from "../JocaAssistant.ts";

/** Builds the lookup of JOCA's project, cached for a minute like the memory's (JocaMemoria.ts). */
export const idDoProjetoDoJoca = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const projects = yield* ProjectService.ProjectService;
  const casa = jocaAssistantRoot(config.baseDir, path);
  return yield* Effect.cachedWithTTL(
    projects.getByWorkspaceRoot(casa).pipe(
      Effect.map(Option.map((project) => project.id)),
      Effect.catch((error) =>
        // Before the first ensure the folder is missing, which is not worth a warning.
        error.operation === "normalize-workspace"
          ? Effect.succeedNone
          : Effect.logWarning("Could not look up the JOCA project.", error).pipe(
              Effect.as(Option.none<ProjectId>()),
            ),
      ),
    ),
    "60 seconds",
  );
});

type ShellDoChat = Pick<
  OrchestrationV2ThreadShell,
  "id" | "createdAt" | "createdBy" | "archivedAt" | "deletedAt" | "settledOverride" | "lineage"
>;

/** The oldest open top-level chat the owner made, as the web picks it (`chat.ts`). */
export const chatPrincipalDoJoca = <T extends ShellDoChat>(shells: ReadonlyArray<T>): T | null => {
  let escolhido: T | null = null;
  for (const shell of shells) {
    if (
      shell.deletedAt !== null ||
      shell.archivedAt !== null ||
      shell.settledOverride === "settled" ||
      shell.createdBy === "system" ||
      !isListedThreadLineage(shell.lineage)
    ) {
      continue;
    }
    const ordem =
      escolhido === null
        ? -1
        : DateTime.toEpochMillis(shell.createdAt) - DateTime.toEpochMillis(escolhido.createdAt) ||
          shell.id.localeCompare(escolhido.id);
    if (ordem < 0) escolhido = shell;
  }
  return escolhido;
};

/** A thread in JOCA's project that is not a top-level chat the owner made: it runs without them. */
export const eFioRestritoDoJoca = (
  shell: Pick<OrchestrationV2ThreadShell, "projectId" | "createdBy" | "lineage">,
  idDoJoca: ProjectId,
): boolean =>
  shell.projectId === idDoJoca &&
  !(shell.createdBy === "user" && isListedThreadLineage(shell.lineage));

/** The lookup where the services may be missing, as in the `/mcp` middleware: none means no JOCA. */
export const procurarProjetoDoJoca = Effect.gen(function* () {
  const config = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  const path = yield* Effect.serviceOption(Path.Path);
  const projects = yield* Effect.serviceOption(ProjectService.ProjectService);
  if (Option.isNone(config) || Option.isNone(path) || Option.isNone(projects)) {
    return Effect.succeedNone as Effect.Effect<Option.Option<ProjectId>>;
  }
  return yield* idDoProjetoDoJoca.pipe(
    Effect.provideService(ServerConfig.ServerConfig, config.value),
    Effect.provideService(Path.Path, path.value),
    Effect.provideService(ProjectService.ProjectService, projects.value),
  );
});

/** Whether a `/mcp` caller runs without the owner. A thread that cannot be read counts as one. */
export const eFioDeRotina = <E>(
  getThreadShell: (
    threadId: ThreadId,
  ) => Effect.Effect<
    Pick<OrchestrationV2ThreadShell, "projectId" | "createdBy" | "lineage"> | null,
    E
  >,
  idDoJoca: Effect.Effect<Option.Option<ProjectId>>,
  threadId: ThreadId,
): Effect.Effect<boolean> =>
  idDoJoca.pipe(
    Effect.flatMap((id) =>
      Option.isNone(id)
        ? Effect.succeed(false)
        : getThreadShell(threadId).pipe(
            Effect.map((shell) => shell === null || eFioRestritoDoJoca(shell, id.value)),
            Effect.catch((cause) =>
              Effect.logWarning(
                "Could not tell whether a thread is a JOCA routine; treating it as one",
                {
                  threadId,
                  cause,
                },
              ).pipe(Effect.as(true)),
            ),
          ),
    ),
  );
