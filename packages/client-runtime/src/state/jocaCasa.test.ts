import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  ambienteDaCasa,
  casaDoJoca,
  escolherChatDoJoca,
  projetoDoJoca,
  projetosDoJoca,
  semProjetosDoJoca,
  type JocaHost,
} from "./jocaCasa.ts";

const A = EnvironmentId.make("environment-a");
const B = EnvironmentId.make("environment-b");
const C = EnvironmentId.make("environment-c");
const D = EnvironmentId.make("environment-d");
const host = (environmentId: EnvironmentId): JocaHost => ({
  environmentId,
  label: `machine ${environmentId}`,
});

describe("casaDoJoca with the local computer preferred", () => {
  it("opens the local computer when it keeps the vault or has not answered yet", () => {
    for (const hostLocal of [null, undefined]) {
      expect(
        casaDoJoca({
          candidatos: [{ environmentId: A, host: hostLocal }],
          preferir: { environmentId: A, host: hostLocal },
        }),
      ).toEqual({ tipo: "uma", environmentId: A });
    }
  });

  it("has no home when the local computer has no assistant folder", () => {
    expect(
      casaDoJoca({
        candidatos: [{ environmentId: B, host: null }],
        preferir: { environmentId: A, host: null },
      }),
    ).toEqual({ tipo: "nenhuma" });
  });

  it("follows the vault machine the local computer points to", () => {
    expect(
      casaDoJoca({
        candidatos: [
          { environmentId: A, host: undefined },
          { environmentId: B, host: undefined },
        ],
        preferir: { environmentId: B, host: host(A) },
      }),
    ).toEqual({ tipo: "uma", environmentId: A });
  });

  it("reports the vault machine as out of reach when this app is not connected to it", () => {
    expect(
      casaDoJoca({
        candidatos: [{ environmentId: B, host: undefined }],
        preferir: { environmentId: B, host: host(A) },
      }),
    ).toEqual({ tipo: "fora", host: host(A) });
  });
});

describe("casaDoJoca without a chosen home (JOCA-CHEFE)", () => {
  it("uses the other computer's JOCA instead of creating one here", () => {
    for (const hostLocal of [null, undefined]) {
      expect(
        casaDoJoca({
          candidatos: [
            { environmentId: A, host: hostLocal },
            { environmentId: B, host: undefined, temJoca: true },
          ],
          preferir: { environmentId: A, host: hostLocal, escolhida: false },
        }),
      ).toEqual({ tipo: "uma", environmentId: B });
    }
  });

  it("lists several other computers with JOCA, never the local one", () => {
    expect(
      casaDoJoca({
        candidatos: [
          { environmentId: A, host: null },
          { environmentId: B, host: null, temJoca: true },
          { environmentId: C, host: null, temJoca: true },
        ],
        preferir: { environmentId: A, host: null },
      }),
    ).toEqual({ tipo: "varias", environmentId: B, outras: [C] });
  });

  it("opens its own JOCA when both computers already have one", () => {
    expect(
      casaDoJoca({
        candidatos: [
          { environmentId: A, host: null, temJoca: true },
          { environmentId: B, host: null, temJoca: true },
        ],
        preferir: { environmentId: A, host: null, escolhida: false },
      }),
    ).toEqual({ tipo: "varias", environmentId: A, outras: [B] });
  });

  it("keeps the local computer once it was chosen", () => {
    expect(
      casaDoJoca({
        candidatos: [
          { environmentId: A, host: null },
          { environmentId: B, host: null, temJoca: true },
        ],
        preferir: { environmentId: A, host: null, escolhida: true },
      }),
    ).toEqual({ tipo: "uma", environmentId: A });
  });

  it("stays local when no other computer has JOCA", () => {
    expect(
      casaDoJoca({
        candidatos: [
          { environmentId: A, host: null },
          { environmentId: B, host: null, temJoca: false },
        ],
        preferir: { environmentId: A, host: null, escolhida: false },
      }),
    ).toEqual({ tipo: "uma", environmentId: A });
  });

  it("still follows a machine the local computer points to", () => {
    expect(
      casaDoJoca({
        candidatos: [
          { environmentId: A, host: undefined, temJoca: true },
          { environmentId: B, host: undefined, temJoca: true },
        ],
        preferir: { environmentId: B, host: host(A), escolhida: true },
      }),
    ).toEqual({ tipo: "uma", environmentId: A });
  });
});

describe("casaDoJoca on the phone", () => {
  it("lets the chosen machine vote for itself", () => {
    expect(
      casaDoJoca({
        candidatos: [
          { environmentId: A, host: null, temJoca: true },
          { environmentId: B, host: null, escolhida: true },
        ],
      }),
    ).toEqual({ tipo: "uma", environmentId: B });
  });

  it("prefers free machines that already have JOCA", () => {
    expect(
      casaDoJoca({
        candidatos: [
          { environmentId: A, host: null },
          { environmentId: B, host: null, temJoca: true },
        ],
      }),
    ).toEqual({ tipo: "uma", environmentId: B });
    expect(
      casaDoJoca({
        candidatos: [
          { environmentId: A, host: null, temJoca: true },
          { environmentId: B, host: undefined },
          { environmentId: C, host: null, temJoca: true },
        ],
      }),
    ).toEqual({ tipo: "varias", environmentId: A, outras: [C] });
  });

  it("picks the machine the others point to", () => {
    expect(
      casaDoJoca({
        candidatos: [
          { environmentId: B, host: host(A) },
          { environmentId: A, host: null },
        ],
      }),
    ).toEqual({ tipo: "uma", environmentId: A });
  });

  it("reports the pointed machine as out of reach when it is not connected", () => {
    expect(casaDoJoca({ candidatos: [{ environmentId: B, host: host(A) }] })).toEqual({
      tipo: "fora",
      host: host(A),
    });
  });

  it("lists every computer with its own vault, first by order", () => {
    expect(
      casaDoJoca({
        candidatos: [
          { environmentId: A, host: null },
          { environmentId: B, host: null },
        ],
      }),
    ).toEqual({ tipo: "varias", environmentId: A, outras: [B] });
  });

  it("treats an unknown answer as keeping the vault", () => {
    expect(casaDoJoca({ candidatos: [{ environmentId: A, host: undefined }] })).toEqual({
      tipo: "uma",
      environmentId: A,
    });
    expect(
      casaDoJoca({
        candidatos: [
          { environmentId: A, host: undefined },
          { environmentId: B, host: undefined },
        ],
      }),
    ).toEqual({ tipo: "varias", environmentId: A, outras: [B] });
  });

  it("prefers a machine known to keep the vault over one that has not answered", () => {
    expect(
      casaDoJoca({
        candidatos: [
          { environmentId: A, host: undefined },
          { environmentId: B, host: null },
          { environmentId: C, host: undefined },
        ],
      }),
    ).toEqual({ tipo: "varias", environmentId: B, outras: [A, C] });
  });

  it("breaks a tie between pointed machines by the order of the candidates", () => {
    expect(
      casaDoJoca({
        candidatos: [
          { environmentId: C, host: host(B) },
          { environmentId: D, host: host(A) },
          { environmentId: A, host: null },
          { environmentId: B, host: null },
        ],
      }),
    ).toEqual({ tipo: "uma", environmentId: A });
  });

  it("picks the most pointed machine", () => {
    expect(
      casaDoJoca({
        candidatos: [
          { environmentId: A, host: null },
          { environmentId: B, host: null },
          { environmentId: C, host: host(B) },
          { environmentId: D, host: host(B) },
        ],
      }),
    ).toEqual({ tipo: "uma", environmentId: B });
  });

  it("has no home without candidates", () => {
    expect(casaDoJoca({ candidatos: [] })).toEqual({ tipo: "nenhuma" });
  });
});

describe("ambienteDaCasa", () => {
  it("uses the home of one or the first of several, and nothing otherwise", () => {
    expect(ambienteDaCasa({ tipo: "uma", environmentId: A })).toBe(A);
    expect(ambienteDaCasa({ tipo: "varias", environmentId: B, outras: [A] })).toBe(B);
    expect(ambienteDaCasa({ tipo: "fora", host: host(A) })).toBeNull();
    expect(ambienteDaCasa({ tipo: "nenhuma" })).toBeNull();
  });
});

// Os mesmos casos de `apps/web/src/joca/assistente/chat.test.ts`.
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

describe("projetosDoJoca and semProjetosDoJoca", () => {
  const RAIZ_REMOTA = "/Users/dono/.joca-studio/joca";
  const raizes = (environmentId: string) =>
    environmentId === local ? RAIZ : environmentId === remoto ? RAIZ_REMOTA : undefined;
  const jocaLocal = projeto("joca-local", RAIZ);
  const jocaRemoto = projeto("joca-remoto", RAIZ_REMOTA, remoto);
  const codigo = projeto("codigo", "C:\\Projetos\\JOCA");
  const codigoRemoto = projeto("codigo-remoto", "/Users/dono/Projetos/JOCA", remoto);
  const todos = [codigo, jocaLocal, codigoRemoto, jocaRemoto];

  it("finds JOCA's project in every environment", () => {
    expect(projetosDoJoca(todos, raizes)).toEqual([jocaLocal, jocaRemoto]);
  });

  it("leaves only the code projects", () => {
    expect(semProjetosDoJoca(todos, raizes)).toEqual([codigo, codigoRemoto]);
  });

  it("leaves out every assistant's folder when it gets the machine's config", () => {
    const configs = (environmentId: string) =>
      environmentId === local
        ? { jocaWorkspaceRoot: RAIZ, jocaAssistantProjectIds: ["codigo", "codigo-remoto"] }
        : undefined;
    expect(semProjetosDoJoca(todos, configs)).toEqual([codigoRemoto, jocaRemoto]);
  });

  it("returns the same array when nothing is removed", () => {
    const semJoca = [codigo, codigoRemoto];
    expect(semProjetosDoJoca(semJoca, raizes)).toBe(semJoca);
    expect(semProjetosDoJoca(todos, () => null)).toBe(todos);
  });
});
