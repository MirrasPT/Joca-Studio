import {
  type AssistantId,
  type CommandId,
  isListedThreadLineage,
  type JocaAssistant,
  JocaAssistantsError,
  type ProjectId,
  type ScheduledTaskId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import type * as SqlClient from "effect/sql/SqlClient";

import type { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import type { ScheduledTaskService } from "../../scheduledTasks/ScheduledTaskService.ts";
import { PASTA_DOS_APAGADOS } from "./criar.ts";

/** In the imported assistant's folder, which stays put: the import does not bring it back. */
export const MARCA_DE_APAGADO = ".apagado";

/** What stopped work still holds (delegated tasks, a process in the folder) lets go within this. */
export const ESPERA = { schedule: Schedule.spaced("500 millis"), times: 20 } as const;

interface Alvo {
  readonly id: AssistantId;
  readonly origin: JocaAssistant["origin"];
  readonly pasta: string;
  readonly projectId: ProjectId | null;
}

/** Stops what its chats and bots are doing, and answers the chats. */
export const pararChats = Effect.fn("JocaAssistentes.pararChats")(function* <E>(
  servicos: {
    readonly sql: SqlClient.SqlClient;
    readonly threads: ThreadManagementService["Service"];
    readonly novoComando: (acao: string) => Effect.Effect<CommandId, E>;
  },
  alvo: Pick<Alvo, "id" | "projectId">,
  /** Also the chats it opened as chats of their own, which still work under it. */
  comOsQueAbriu = false,
) {
  const { sql, threads, novoComando } = servicos;
  const bots = yield* sql<{ id: ThreadId }>`
    SELECT thread_id AS id FROM orchestration_v2_projection_threads
    WHERE deleted_at IS NULL AND archived_at IS NULL
      AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.bot.assistantId') END = ${alvo.id}
      AND (json_extract(payload_json, '$.bot.promotedAt') IS NULL
        OR (${comOsQueAbriu ? 1 : 0} AND json_extract(payload_json, '$.bot.promotedBy') = 'agent'))
      AND (${comOsQueAbriu ? 0 : 1}
        OR json_extract(payload_json, '$.bot.assistantEnvironmentId') IS NULL)
  `;
  const chats =
    alvo.projectId === null
      ? []
      : (yield* threads.getShellSnapshot({ projectId: alvo.projectId })).threads.filter(
          (shell) => shell.deletedAt === null && shell.archivedAt === null,
        );
  yield* Effect.forEach(
    new Set([...chats.map((shell) => shell.id), ...bots.map((bot) => bot.id)]),
    (threadId) =>
      novoComando("stop").pipe(
        Effect.flatMap((commandId) =>
          threads.dispatch({ type: "thread.stop", commandId, threadId }),
        ),
      ),
    { discard: true },
  );
  return chats;
});

/** Stops its chats and bots, turns its routines off and archives its chats. */
export const pararTrabalho = Effect.fn("JocaAssistentes.pararTrabalho")(function* <E>(
  servicos: {
    readonly sql: SqlClient.SqlClient;
    readonly threads: ThreadManagementService["Service"];
    readonly tasks: ScheduledTaskService["Service"];
    readonly novoComando: (acao: string) => Effect.Effect<CommandId, E>;
  },
  alvo: Alvo,
) {
  const { sql, threads, tasks, novoComando } = servicos;
  // Routines first, so none starts while the chats stop.
  const rotinas = yield* sql<{ id: ScheduledTaskId }>`
    SELECT task_id AS id FROM scheduled_tasks
    WHERE enabled = 1 AND (assistant_id = ${alvo.id} OR project_id = ${alvo.projectId})
  `;
  yield* Effect.forEach(rotinas, ({ id }) => tasks.setEnabled({ id, enabled: false }), {
    discard: true,
  });
  const chats = yield* pararChats(servicos, alvo);
  yield* Effect.forEach(
    chats.filter((shell) => isListedThreadLineage(shell.lineage)),
    (shell) =>
      novoComando("archive").pipe(
        Effect.flatMap((commandId) =>
          threads.dispatch({ type: "thread.archive", commandId, threadId: shell.id }),
        ),
        Effect.retry(ESPERA),
      ),
    { discard: true },
  );
});

/** Moves the folder to `.apagados` and returns where it is now. Finds it there if it moved already. */
export const guardarSecretaria = Effect.fn("JocaAssistentes.guardarSecretaria")(function* (input: {
  readonly raiz: string;
  readonly linha: Alvo;
  readonly dia: string;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { linha } = input;
  if (linha.origin === "legacy") {
    // Without its folder there is nothing to import again, so nothing to mark.
    if (yield* fileSystem.exists(linha.pasta)) {
      yield* fileSystem.writeFileString(path.join(linha.pasta, MARCA_DE_APAGADO), `${linha.id}\n`);
    }
    return linha.pasta;
  }
  const apagados = path.join(input.raiz, PASTA_DOS_APAGADOS);
  yield* fileSystem.makeDirectory(apagados, { recursive: true, mode: 0o700 });
  if (!(yield* fileSystem.exists(linha.pasta))) {
    const guardada = (yield* fileSystem.readDirectory(apagados)).find((nome) =>
      nome.startsWith(`${linha.id}-`),
    );
    // Deleted by hand: there is nothing left to keep.
    return guardada === undefined ? linha.pasta : path.join(apagados, guardada);
  }
  const nome = `${linha.id}-${input.dia}`;
  let destino = path.join(apagados, nome);
  // One that comes and goes between computers can leave several on the same day.
  for (let n = 2; yield* fileSystem.exists(destino); n += 1) {
    destino = path.join(apagados, `${nome}-${n}`);
  }
  yield* fileSystem.rename(linha.pasta, destino).pipe(
    Effect.retry(ESPERA),
    Effect.tapError((cause) =>
      Effect.logWarning("Could not move the assistant's folder", { cause, pasta: linha.pasta }),
    ),
    Effect.mapError(
      () =>
        new JocaAssistantsError({
          reason: "busy",
          detail: "Something is still using its folder. Close it and try again.",
        }),
    ),
  );
  return destino;
});
