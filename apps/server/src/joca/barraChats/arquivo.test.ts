// JOCA: BARRA-CHATS
import { describe, expect, it } from "@effect/vitest";
import {
  type OrchestrationV2ThreadShell,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import { deveArquivarSozinho } from "./arquivo.ts";

const AGORA = Date.parse("2026-12-01T10:00:00Z");
const HORA = 3_600_000;
const fio = ThreadId.make("thread:trabalho");

const bot: OrchestrationV2ThreadShell["bot"] = {
  launcher: { environmentId: null, threadId: ThreadId.make("thread:lancador") },
  assistantId: null,
  assistantEnvironmentId: null,
  launchedAt: "2026-12-01T09:00:00.000Z",
  promotedAt: null,
  promotedBy: null,
};

/** A bot chat (launched by another chat) whose run finished well `horas` ago. */
const acabado = (
  horas = 25,
  extra: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell => ({
  ...liveThreadShell(fio, { activeRunId: null }),
  projectId: ProjectId.make("project:loja"),
  createdBy: "agent",
  creationSource: "mcp",
  bot,
  status: "completed",
  latestRunId: RunId.make("run-1"),
  latestRunCompletedAt: DateTime.makeUnsafe(AGORA - horas * HORA),
  ...extra,
});

const contexto = {
  agoraMs: AGORA,
  jaArquivados: [] as ReadonlyArray<{ threadId: string; runId: string }>,
};
const decide = (shell: OrchestrationV2ThreadShell, outro: Partial<typeof contexto> = {}) =>
  deveArquivarSozinho(shell, { ...contexto, ...outro });

const pedido = (kind: "command" | "user_input") => ({
  id: RuntimeRequestId.make("pedido-1"),
  kind,
  createdAt: DateTime.makeUnsafe(AGORA),
});

describe("deveArquivarSozinho", () => {
  it("archives a bot chat that finished well over a day ago", () => {
    expect(decide(acabado())).toBe(true);
  });

  it("stays in its chat for a day after the end", () => {
    expect(decide(acabado(23))).toBe(false);
    expect(decide(acabado(24))).toBe(true);
  });

  it("keeps a chat that failed or was interrupted", () => {
    expect(decide(acabado(25, { status: "failed" }))).toBe(false);
    expect(decide(acabado(25, { status: "interrupted" }))).toBe(false);
    expect(decide(acabado(25, { lastErrorClass: "usage_limit" as never }))).toBe(false);
  });

  it("keeps a chat waiting on the owner", () => {
    expect(decide(acabado(25, { pendingRuntimeRequest: pedido("command") }))).toBe(false);
    expect(decide(acabado(25, { pendingRuntimeRequest: pedido("user_input") }))).toBe(false);
    expect(decide(acabado(25, { hasActionableProposedPlan: true }))).toBe(false);
    expect(decide(acabado(25, { pendingGuestMessageCount: 1 }))).toBe(false);
    expect(decide(acabado(25, { blockedOnThreadWait: true }))).toBe(false);
    expect(decide(acabado(25, { pendingBackgroundTasks: [{} as never] }))).toBe(false);
  });

  it("keeps a chat still working", () => {
    expect(decide(acabado(25, { status: "running" }))).toBe(false);
    expect(decide(acabado(25, { activeRunId: RunId.make("run-2") }))).toBe(false);
  });

  it("never archives the owner's own chat nor a bot chat the owner wrote in", () => {
    expect(decide(acabado(25, { bot: undefined }))).toBe(false);
    expect(
      decide(acabado(25, { latestUserAuthoredMessageAt: DateTime.makeUnsafe(AGORA - 30 * HORA) })),
    ).toBe(false);
  });

  it("leaves pinned and already archived chats alone", () => {
    expect(decide(acabado(25, { pinnedAt: DateTime.makeUnsafe(AGORA) }))).toBe(false);
    expect(decide(acabado(25, { archivedAt: DateTime.makeUnsafe(AGORA) }))).toBe(false);
  });

  it("archives once per run: the owner unarchiving keeps it until a new run", () => {
    const jaArquivados = [{ threadId: fio, runId: "run-1" }];
    expect(decide(acabado(), { jaArquivados })).toBe(false);
    expect(decide(acabado(25, { latestRunId: RunId.make("run-2") }), { jaArquivados })).toBe(true);
  });
});
