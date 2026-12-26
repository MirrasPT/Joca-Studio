import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  chatParaAbrir,
  chatsDoProjeto,
  contarEstados,
  estadoDoChat,
  filtrarPorTexto,
  grupoDoProjeto,
  projetosDoMenu,
} from "./navegacao.logic";

const environmentId = EnvironmentId.make("environment-local");
const agora = "2026-11-17T12:00:00.000Z";

const grupo = (
  projectKey: string,
  options: {
    readonly isScratch?: true;
    readonly pinned?: boolean;
    readonly archived?: boolean;
  } = {},
) => ({
  projectKey,
  pinned: options.pinned ?? false,
  archived: options.archived ?? false,
  ...(options.isScratch ? { isScratch: options.isScratch } : {}),
  memberProjectRefs: [{ environmentId, projectId: projectKey }],
});

const chat = (
  id: string,
  options: {
    readonly projectId?: string;
    readonly createdAt: string;
    readonly settled?: boolean;
    readonly snoozedUntil?: string;
    readonly archived?: boolean;
    readonly subagentOf?: string;
    readonly bot?: boolean;
    readonly promoted?: boolean;
  },
) => ({
  environmentId,
  id: ThreadId.make(id),
  projectId: options.projectId ?? "card",
  createdAt: options.createdAt,
  updatedAt: options.createdAt,
  latestUserAuthoredMessageAt: options.createdAt,
  bot: options.bot ? { promotedAt: options.promoted ? options.createdAt : null } : null,
  archivedAt: options.archived ? options.createdAt : null,
  settledOverride: options.settled ? ("settled" as const) : null,
  snoozedUntil: options.snoozedUntil ?? null,
  snoozedAt: options.snoozedUntil ? options.createdAt : null,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  // JOCA: ordenacao-sidebar — the "working" order reads the thread's state.
  pendingSubagentRequest: null,
  pendingGuestMessageCount: 0,
  runtime: null,
  blockedOnThreadWait: false,
  lineage: {
    rootThreadId: ThreadId.make(options.subagentOf ?? id),
    parentThreadId: options.subagentOf ? ThreadId.make(options.subagentOf) : null,
    relationshipToParent: options.subagentOf ? ("subagent" as const) : null,
  },
});

const nada: ReadonlySet<string> = new Set();

describe("projetosDoMenu", () => {
  it("lists no project first, then pinned, then the rest, without archived projects", () => {
    const ordem = projetosDoMenu([
      grupo("a"),
      grupo("b", { pinned: true }),
      grupo("solto", { isScratch: true }),
      grupo("velho", { archived: true }),
      grupo("c"),
    ]).map((g) => g.projectKey);
    expect(ordem).toEqual(["solto", "b", "a", "c"]);
  });

  it("finds the group holding a project", () => {
    const grupos = [grupo("a"), grupo("card")];
    expect(grupoDoProjeto(grupos, { environmentId, id: "card" })?.projectKey).toBe("card");
    expect(grupoDoProjeto(grupos, { environmentId, id: "outro" })).toBeNull();
  });
});

describe("chatsDoProjeto", () => {
  it("lists the project's threads newest first, with settled ones apart", () => {
    const chats = [
      chat("antigo", { createdAt: "2026-11-10T09:00:00.000Z" }),
      chat("novo", { createdAt: "2026-11-16T09:00:00.000Z" }),
      chat("feito", { createdAt: "2026-11-15T09:00:00.000Z", settled: true }),
      chat("arquivado", { createdAt: "2026-11-16T10:00:00.000Z", archived: true }),
      chat("tarefa", { createdAt: "2026-11-16T11:00:00.000Z", subagentOf: "novo" }),
      chat("doutro", { createdAt: "2026-11-16T12:00:00.000Z", projectId: "outro" }),
    ];
    const { abertos, concluidos } = chatsDoProjeto(chats, grupo("card"), nada, "updated_at");
    expect(abertos.map((c) => c.id)).toEqual(["novo", "antigo"]);
    expect(concluidos.map((c) => c.id)).toEqual(["feito"]);
  });

  it("excludes bot chats until they are promoted", () => {
    const chats = [
      chat("normal", { createdAt: "2026-11-10T09:00:00.000Z" }),
      chat("bot", { createdAt: "2026-11-16T09:00:00.000Z", bot: true }),
      chat("promovido", { createdAt: "2026-11-15T09:00:00.000Z", bot: true, promoted: true }),
    ];
    const { abertos } = chatsDoProjeto(chats, grupo("card"), nada, "updated_at");
    expect(abertos.map((c) => c.id)).toEqual(["promovido", "normal"]);
    expect(chatParaAbrir(chats, grupo("card"), nada, "updated_at", agora)?.id).toBe("promovido");
    const semPai = new Set([`${environmentId}:bot`]);
    const comEle = chatsDoProjeto(chats, grupo("card"), nada, "updated_at", semPai);
    expect(comEle.abertos.map((c) => c.id)).toEqual(["bot", "promovido", "normal"]);
  });
});

describe("chatParaAbrir", () => {
  it("opens the newest thread that is neither settled nor snoozed", () => {
    const chats = [
      chat("antigo", { createdAt: "2026-11-10T09:00:00.000Z" }),
      chat("adiado", {
        createdAt: "2026-11-16T09:00:00.000Z",
        snoozedUntil: "2026-11-18T09:00:00.000Z",
      }),
      chat("feito", { createdAt: "2026-11-17T09:00:00.000Z", settled: true }),
    ];
    expect(chatParaAbrir(chats, grupo("card"), nada, "updated_at", agora)?.id).toBe("antigo");
  });

  it("returns null when the project has nothing to open, so a new thread starts", () => {
    const chats = [chat("feito", { createdAt: "2026-11-17T09:00:00.000Z", settled: true })];
    expect(chatParaAbrir(chats, grupo("card"), nada, "updated_at", agora)).toBeNull();
  });
});

describe("filtrarPorTexto", () => {
  it("matches ignoring case and accents, and keeps everything for an empty search", () => {
    const nomes = ["Explorar repositório", "Card", "Farol"];
    expect(filtrarPorTexto(nomes, "REPOSITORIO", (n) => n)).toEqual(["Explorar repositório"]);
    expect(filtrarPorTexto(nomes, "  ", (n) => n)).toEqual(nomes);
  });
});

// JOCA: U6-ESTADOS
describe("estadoDoChat", () => {
  const base = {
    hasActionableProposedPlan: false,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    interactionMode: "default",
    latestRun: null,
    runtime: null,
    blockedOnThreadWait: false,
    lastVisitedAt: agora,
  } as const;
  const run = (completedAt: string) =>
    ({ status: "completed", completedAt }) as unknown as Parameters<
      typeof estadoDoChat
    >[0]["latestRun"];
  const runtime = (status: string) =>
    ({ status }) as unknown as Parameters<typeof estadoDoChat>[0]["runtime"];

  it("pede atenção com pergunta ou aprovação", () => {
    expect(estadoDoChat({ ...base, hasPendingUserInput: true })).toBe("espera");
    expect(estadoDoChat({ ...base, hasPendingApprovals: true })).toBe("espera");
  });

  it("acabou de trabalhar e ainda não foi aberto", () => {
    expect(estadoDoChat({ ...base, latestRun: run("2026-11-17T12:05:00.000Z") })).toBe("porLer");
  });

  it("está a trabalhar enquanto corre, mesmo à espera de um subagente", () => {
    expect(estadoDoChat({ ...base, runtime: runtime("running") })).toBe("trabalhar");
    expect(estadoDoChat({ ...base, runtime: runtime("running"), blockedOnThreadWait: true })).toBe(
      "trabalhar",
    );
  });

  it("está parado quando acabou e já foi lido", () => {
    expect(estadoDoChat(base)).toBe("parado");
    expect(estadoDoChat({ ...base, latestRun: run("2026-11-17T11:00:00.000Z") })).toBe("parado");
    expect(estadoDoChat({ ...base, runtime: runtime("idle") })).toBe("parado");
  });

  it("conta os chats por estado", () => {
    expect(
      contarEstados([
        base,
        { ...base, runtime: runtime("running") },
        { ...base, hasPendingUserInput: true },
        { ...base, latestRun: run("2026-11-17T12:05:00.000Z") },
        base,
      ]),
    ).toEqual({ espera: 1, porLer: 1, trabalhar: 1, parado: 2 });
  });
});
