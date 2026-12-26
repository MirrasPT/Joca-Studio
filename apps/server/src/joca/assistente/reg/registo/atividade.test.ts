// JOCA: REG
import {
  EnvironmentId,
  type JocaWorker,
  ProjectId,
  RunId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { liveThreadShell } from "../../../../mcp/McpToolAccess.testkit.ts";
import { hashDaAtividade, montarAtividade } from "./atividade.ts";

const idDoJoca = ProjectId.make("project:joca");
const agora = DateTime.toDateUtc(DateTime.makeUnsafe("2026-11-30T12:00:00Z"));

const shell = (id: string, extra: Record<string, unknown> = {}) => ({
  ...liveThreadShell(ThreadId.make(id)),
  projectId: idDoJoca,
  activeRunId: null,
  pendingRuntimeRequest: null,
  ...extra,
});

const rotina = (id: string, nextRunAt: string | null, enabled = true) => ({
  id: ScheduledTaskId.make(id),
  name: id,
  enabled,
  nextRunAt,
  threadId: null,
});

describe("montarAtividade", () => {
  it("shows JOCA's running and waiting threads, and only enabled routines by next run", () => {
    const snapshot = montarAtividade({
      recentes: [],
      workers: [],
      idDoJoca,
      agora,
      parado: false,
      shells: [
        shell("a", {
          activeRunId: RunId.make("run-a"),
          activityRunStartedAt: DateTime.makeUnsafe("2026-11-30T11:59:00.000Z"),
        }),
        shell("b", {
          pendingRuntimeRequest: {
            id: "p",
            kind: "command",
            createdAt: DateTime.makeUnsafe(agora),
          },
        }),
        shell("c"),
        shell("d", { projectId: ProjectId.make("outro"), activeRunId: RunId.make("run-d") }),
      ] as never,
      rotinas: [
        rotina("tarde", "2026-11-30T18:00:00.000Z"),
        rotina("cedo", "2026-11-30T13:00:00.000Z"),
        rotina("desligada", "2026-11-30T12:30:00.000Z", false),
        rotina("sem-hora", null),
      ],
    });
    expect(snapshot.doing.map((live) => [live.threadId, live.state, live.since])).toEqual([
      ["a", "working", "2026-11-30T11:59:00.000Z"],
      ["b", "waitingOwner", null],
    ]);
    expect(snapshot.next.map((item) => item.routineId)).toEqual(["cedo", "tarde"]);
    expect(snapshot.retentionDays).toBe(90);
  });

  it("gives the same hash for the same panel and another when it changes", () => {
    const base = {
      recentes: [],
      shells: [],
      idDoJoca,
      rotinas: [],
      agora,
      parado: false,
      workers: [],
    };
    const um = montarAtividade(base);
    expect(hashDaAtividade(um)).toBe(hashDaAtividade(montarAtividade(base)));
    const outro = montarAtividade({ ...base, rotinas: [rotina("x", "2026-11-30T13:00:00.000Z")] });
    expect(hashDaAtividade(outro)).not.toBe(hashDaAtividade(um));
    // Stopped, as after a restored copy: no run comes next.
    const parada = { ...base, rotinas: [rotina("x", "2026-11-30T13:00:00.000Z")], parado: true };
    expect(montarAtividade(parada).next).toEqual([]);
  });
});

// JOCA: JOCA-CHEFE
describe("JOCA's workers in the panel", () => {
  const trabalhador = (state: JocaWorker["state"]): JocaWorker => ({
    environmentId: EnvironmentId.make("environment-mac"),
    machine: "Mac",
    threadId: ThreadId.make("thread:trabalhador"),
    projectId: ProjectId.make("project:loja"),
    title: "Corrigir o checkout",
    task: "Corrige o botão de pagar",
    state,
    launchedAt: "2026-11-30T11:00:00.000Z",
    lastSummaryAt: null,
  });
  const base = { parado: false, recentes: [], shells: [], idDoJoca, rotinas: [], agora };

  it("puts the workers in the snapshot", () => {
    expect(montarAtividade({ ...base, workers: [trabalhador("working")] }).workers).toEqual([
      trabalhador("working"),
    ]);
  });

  it("changes the hash when a worker's state changes", () => {
    expect(
      hashDaAtividade(montarAtividade({ ...base, workers: [trabalhador("working")] })),
    ).not.toBe(hashDaAtividade(montarAtividade({ ...base, workers: [trabalhador("done")] })));
  });
});
