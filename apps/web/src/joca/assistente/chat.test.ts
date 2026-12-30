import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { escolherChatDoJoca, foiClique, projetoDoJoca, turnoDoSistema } from "./chat";

const local = EnvironmentId.make("environment-local");
const remoto = EnvironmentId.make("environment-remote");
const RAIZ = "C:\\Users\\dono\\.joca-studio\\joca";

const projeto = (id: string, workspaceRoot: string, environmentId = local) => ({
  environmentId,
  id: ProjectId.make(id),
  workspaceRoot,
});

const chat = (
  id: string,
  createdAt: string,
  options: {
    readonly projectId?: string;
    readonly environmentId?: EnvironmentId;
    readonly settled?: boolean;
    readonly archived?: boolean;
    readonly deleted?: boolean;
    readonly subagentOf?: string;
    readonly sideChatOf?: string;
  } = {},
) => {
  const parent = options.subagentOf ?? options.sideChatOf;
  return {
    environmentId: options.environmentId ?? local,
    id: ThreadId.make(id),
    projectId: ProjectId.make(options.projectId ?? "joca"),
    createdAt,
    archivedAt: options.archived ? createdAt : null,
    deletedAt: options.deleted ? createdAt : null,
    source: { settledOverride: options.settled ? ("settled" as const) : null },
    lineage: {
      rootThreadId: ThreadId.make(parent ?? id),
      parentThreadId: parent ? ThreadId.make(parent) : null,
      relationshipToParent: options.subagentOf
        ? ("subagent" as const)
        : options.sideChatOf
          ? ("fork" as const)
          : null,
      ...(options.sideChatOf ? { sideChat: true } : {}),
    },
  };
};

const joca = projeto("joca", RAIZ);

describe("projetoDoJoca", () => {
  const projetos = [projeto("card", "C:\\Projetos\\card"), joca];

  it("finds the project whose folder is the assistant's home", () => {
    expect(projetoDoJoca(projetos, local, RAIZ)).toBe(joca);
  });

  it("matches a Windows path written with other slashes and letter case", () => {
    expect(projetoDoJoca(projetos, local, "c:/users/DONO/.joca-studio/joca/")).toBe(joca);
  });

  it("ignores the same folder in another environment", () => {
    expect(projetoDoJoca([projeto("joca", RAIZ, remoto)], local, RAIZ)).toBeNull();
  });

  it("has no project without a home or without a local environment", () => {
    expect(projetoDoJoca(projetos, local, undefined)).toBeNull();
    expect(projetoDoJoca(projetos, local, null)).toBeNull();
    expect(projetoDoJoca(projetos, null, RAIZ)).toBeNull();
  });
});

describe("escolherChatDoJoca", () => {
  it("picks the oldest open top-level thread of the project", () => {
    const escolhido = escolherChatDoJoca(
      [
        chat("novo", "2026-11-20T09:00:00.000Z"),
        chat("antigo", "2026-11-10T09:00:00.000Z"),
        chat("meio", "2026-11-15T09:00:00.000Z"),
      ],
      joca,
    );
    expect(escolhido?.id).toBe("antigo");
  });

  it("breaks a creation-time tie by id", () => {
    const escolhido = escolherChatDoJoca(
      [chat("b", "2026-11-10T09:00:00.000Z"), chat("a", "2026-11-10T09:00:00.000Z")],
      joca,
    );
    expect(escolhido?.id).toBe("a");
  });

  it("skips settled, archived and deleted threads, subagents, side chats and other projects", () => {
    const escolhido = escolherChatDoJoca(
      [
        chat("concluido", "2026-11-01T09:00:00.000Z", { settled: true }),
        chat("arquivado", "2026-11-02T09:00:00.000Z", { archived: true }),
        chat("apagado", "2026-11-03T09:00:00.000Z", { deleted: true }),
        chat("tarefa", "2026-11-04T09:00:00.000Z", { subagentOf: "aberto" }),
        chat("lateral", "2026-11-05T09:00:00.000Z", { sideChatOf: "aberto" }),
        chat("outro-projeto", "2026-11-06T09:00:00.000Z", { projectId: "card" }),
        chat("outra-maquina", "2026-11-07T09:00:00.000Z", { environmentId: remoto }),
        chat("aberto", "2026-11-08T09:00:00.000Z"),
      ],
      joca,
    );
    expect(escolhido?.id).toBe("aberto");
  });

  it("returns null when nothing is open or there is no project", () => {
    expect(
      escolherChatDoJoca([chat("concluido", "2026-11-01T09:00:00.000Z", { settled: true })], joca),
    ).toBeNull();
    expect(escolherChatDoJoca([chat("aberto", "2026-11-08T09:00:00.000Z")], null)).toBeNull();
  });
});

describe("foiClique", () => {
  it("counts less than 4 px of travel as a click", () => {
    expect(foiClique(0, 0)).toBe(true);
    expect(foiClique(2, -3)).toBe(true);
    expect(foiClique(-3.9, 0)).toBe(true);
  });

  it("counts 4 px or more as a drag", () => {
    expect(foiClique(4, 0)).toBe(false);
    expect(foiClique(3, 3)).toBe(false);
    expect(foiClique(-40, 12)).toBe(false);
  });
});

describe("turnoDoSistema", () => {
  const projection = {
    runs: [
      { id: "run-sistema", userMessageId: "joca-chefe:resumo:1" },
      { id: "run-dono", userMessageId: "m-dono" },
    ],
    messages: [
      { id: "joca-chefe:resumo:1", createdBy: "system" as const },
      { id: "m-dono", createdBy: "user" as const },
    ],
  };

  it("is true only while a turn the system started is running", () => {
    expect(turnoDoSistema(projection, "run-sistema")).toBe(true);
    expect(turnoDoSistema(projection, "run-dono")).toBe(false);
    expect(turnoDoSistema(projection, null)).toBe(false);
    expect(turnoDoSistema(null, "run-sistema")).toBe(false);
  });
});
