// JOCA: REG — o painel de atividade: o que o JOCA fez (registo), o que está a fazer (fios vivos do
// projeto dele) e o que vem a seguir (rotinas ligadas). Puro.
import {
  JOCA_LOG_RETENTION_DAYS,
  type JocaActivityLive,
  type JocaActivitySnapshot,
  type JocaLogEntry,
  type JocaLogOrigin,
  type JocaRoutineSummary,
  type JocaWorker,
  type OrchestrationV2ThreadShell,
  type ProjectId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { eFioRestritoDoJoca } from "../../rotinas/projeto.ts";

const FEITO = 30;
const VIVOS = 20;
const A_SEGUIR = 20;

type Shell = Pick<
  OrchestrationV2ThreadShell,
  | "id"
  | "projectId"
  | "title"
  | "createdBy"
  | "lineage"
  | "deletedAt"
  | "archivedAt"
  | "activeRunId"
  | "activityRunStartedAt"
  | "pendingRuntimeRequest"
>;

type Rotina = Pick<JocaRoutineSummary, "id" | "name" | "enabled" | "nextRunAt" | "threadId">;

/** Where a thread of JOCA's project comes from: a routine's thread or a chat with the owner. */
export const origemDoFio = (
  shell: Pick<Shell, "id" | "projectId" | "title" | "createdBy" | "lineage">,
  idDoJoca: ProjectId,
  rotinas: ReadonlyArray<Pick<Rotina, "id" | "name" | "threadId">>,
): JocaLogOrigin => {
  if (!eFioRestritoDoJoca(shell, idDoJoca)) {
    return { type: "chat", threadId: shell.id, title: shell.title.slice(0, 120) };
  }
  const rotina = rotinas.find(
    (item) => item.threadId === shell.id || item.threadId === shell.lineage.rootThreadId,
  );
  return {
    type: "routine",
    routineId: rotina?.id ?? null,
    name: (rotina?.name ?? shell.title).slice(0, 80),
    threadId: shell.id,
  };
};

export const montarAtividade = (input: {
  readonly recentes: ReadonlyArray<JocaLogEntry>;
  readonly shells: ReadonlyArray<Shell>;
  readonly idDoJoca: ProjectId | null;
  readonly rotinas: ReadonlyArray<Rotina>;
  readonly agora: Date;
  /** Everything is stopped: nothing runs next until the person resumes. */
  readonly parado: boolean;
  /** JOCA-CHEFE: the workers JOCA launched, newest first (at most 20). */
  readonly workers: ReadonlyArray<JocaWorker>;
}): JocaActivitySnapshot => {
  const doing: Array<JocaActivityLive> = [];
  const idDoJoca = input.idDoJoca;
  if (idDoJoca !== null) {
    for (const shell of input.shells) {
      if (doing.length >= VIVOS) break;
      if (shell.projectId !== idDoJoca || shell.deletedAt !== null || shell.archivedAt !== null) {
        continue;
      }
      const espera = shell.pendingRuntimeRequest !== null;
      if (!espera && shell.activeRunId === null) continue;
      const desde = shell.activityRunStartedAt ?? null;
      doing.push({
        threadId: shell.id,
        title: shell.title.slice(0, 120),
        origin: origemDoFio(shell, idDoJoca, input.rotinas),
        state: espera ? "waitingOwner" : "working",
        since: desde === null ? null : DateTime.formatIso(desde),
      });
    }
  }
  const next = (input.parado ? [] : input.rotinas)
    .flatMap((rotina) =>
      rotina.enabled && rotina.nextRunAt !== null
        ? [{ routineId: rotina.id, name: rotina.name, nextRunAt: rotina.nextRunAt }]
        : [],
    )
    .toSorted((a, b) => Date.parse(a.nextRunAt) - Date.parse(b.nextRunAt))
    .slice(0, A_SEGUIR);
  return {
    done: input.recentes.slice(0, FEITO),
    doing,
    next,
    workers: input.workers.slice(0, 20),
    retentionDays: JOCA_LOG_RETENTION_DAYS,
  };
};

/** FNV-1a over the JSON: only tells "changed" from "same", never stored. */
export const hashDaAtividade = (snapshot: JocaActivitySnapshot): string => {
  const texto = JSON.stringify(snapshot);
  let hash = 0x811c9dc5;
  for (let index = 0; index < texto.length; index++) {
    hash ^= texto.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${(hash >>> 0).toString(16)}:${texto.length}`;
};
