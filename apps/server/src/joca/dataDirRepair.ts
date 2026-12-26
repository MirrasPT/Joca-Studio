// Joca Studio — B3.9: depois do B3.6 a base de dados ainda guarda caminhos da pasta antiga
// (o scratch, as pastas dos chats, as worktrees). Muda-os no arranque só pelos comandos normais
// do T3 (`project.meta.update`, `thread.metadata.update`), nunca à mão. Idempotente.
import * as HostProcess from "@t3tools/shared/HostProcess";
import { CommandId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";

import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { JOCA_HOME_DIR_NAME, LEGACY_HOME_DIR_NAME } from "./dataDir.ts";

export interface DataDirRepairSummary {
  readonly projects: number;
  readonly threads: number;
  readonly failed: number;
}

export const repairLegacyDataDirPaths = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  // Só quando o servidor usa a pasta nova por omissão; com outra pasta (T3CODE_HOME) não há migração.
  if (path.resolve(config.baseDir) !== path.resolve(home, JOCA_HOME_DIR_NAME)) {
    return { projects: 0, threads: 0, failed: 0 } satisfies DataDirRepairSummary;
  }
  const legacyRoot = path.resolve(home, LEGACY_HOME_DIR_NAME);
  const moved = (value: string): string | undefined => {
    const relative = path.relative(legacyRoot, path.resolve(value));
    if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) return undefined;
    return path.join(config.baseDir, relative);
  };
  return yield* moverCaminhos(moved, "joca-data-dir", () => Effect.void);
});

/**
 * Points projects and chats at where their folder is now. `moved` answers the new path, or nothing
 * for one that stays. `antes` prepares the folder of a project before it is pointed there.
 */
export const moverCaminhos = Effect.fn("Joca.moverCaminhos")(function* (
  moved: (value: string) => string | undefined,
  origem: string,
  antes: (folder: string) => Effect.Effect<void, PlatformError.PlatformError>,
) {
  const summary = { projects: 0, threads: 0, failed: 0 };
  const projects = yield* ProjectService.ProjectService;
  let cursor: number | null = 0;
  while (cursor !== null) {
    const page: Effect.Success<ReturnType<typeof projects.listPage>> = yield* projects.listPage({
      cursor,
      limit: 200,
    });
    for (const project of page.projects) {
      const workspaceRoot = moved(project.workspaceRoot);
      if (workspaceRoot === undefined) continue;
      yield* antes(workspaceRoot).pipe(
        Effect.andThen(
          projects.update({
            commandId: CommandId.make(`${origem}:project:${project.id}`),
            projectId: project.id,
            workspaceRoot,
          }),
        ),
        Effect.tap(() => Effect.sync(() => void summary.projects++)),
        Effect.catch((cause) =>
          Effect.logWarning("Joca: could not move a project to the new data folder", {
            projectId: project.id,
            workspaceRoot,
            cause,
          }).pipe(Effect.tap(() => Effect.sync(() => void summary.failed++))),
        ),
      );
    }
    cursor = page.nextCursor;
  }

  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const active = yield* orchestrator.getShellSnapshot();
  const archived = yield* orchestrator.getShellSnapshot({ location: "archive" });
  const shells = new Map(
    [...active.threads, ...active.archivedThreads, ...archived.threads, ...archived.archivedThreads]
      .filter((thread) => thread.worktreePath !== null)
      .map((thread) => [thread.id, thread.worktreePath!] as const),
  );
  for (const [threadId, current] of shells) {
    const worktreePath = moved(current);
    if (worktreePath === undefined) continue;
    yield* threads
      .dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make(`${origem}:thread:${threadId}`),
        threadId,
        worktreePath,
        // Só se ninguém mudou a pasta do chat entretanto.
        expectedWorktreePath: current,
      })
      .pipe(
        Effect.tap(() => Effect.sync(() => void summary.threads++)),
        Effect.catch((cause) =>
          Effect.logWarning("Joca: could not move a thread folder to the new data folder", {
            threadId,
            worktreePath,
            cause,
          }).pipe(Effect.tap(() => Effect.sync(() => void summary.failed++))),
        ),
      );
  }
  if (summary.projects + summary.threads + summary.failed > 0) {
    yield* Effect.logInfo("Joca: moved stored paths to the new data folder", summary);
  }
  return summary as DataDirRepairSummary;
});
