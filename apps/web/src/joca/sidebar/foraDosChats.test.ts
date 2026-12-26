import { AssistantId, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { idDaCopiaDoBot } from "@t3tools/shared/jocaBots";
import { describe, expect, it } from "vite-plus/test";

import {
  algumChatAEspera,
  arrumarChats,
  mostraGrupoDasRotinas,
  pastasSabidas,
  projetosComChats,
  projetosDosAssistentes,
  semProjetosDeAssistentes,
} from "./foraDosChats";

const bot = (promotedAt: string | null) => ({
  launcher: { environmentId: null, threadId: ThreadId.make("lancador") },
  assistantId: null,
  assistantEnvironmentId: null,
  launchedAt: "2026-12-01T10:00:00.000Z",
  promotedAt,
  promotedBy: promotedAt === null ? null : ("user" as const),
});

const chat = (id: string, extra: object = {}) => ({
  environmentId: "casa",
  projectId: "codigo",
  id: ThreadId.make(id),
  createdAt: "2026-12-01T10:00:00.000Z",
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
  bot: null,
  ...extra,
});

const assistentes = {
  projetos: ["casa:pasta-da-ana"],
  permanentes: ["casa:chat-da-ana"],
  sabidas: ["casa:pasta-da-ana"],
  botsSemPai: new Set(["casa:orfao"]),
};
const ids = (chats: ReadonlyArray<{ readonly id: string }>) => chats.map(({ id }) => id);

describe("arrumarChats", () => {
  it("keeps out the assistants' chats, and the bots whose chat is here", () => {
    const { chats, rotinas, permanentes } = arrumarChats(
      [
        chat("meu"),
        chat("chat-da-ana", { projectId: "pasta-da-ana" }),
        chat("ajudante", { projectId: "pasta-da-ana", bot: bot(null) }),
        chat("outra-maquina", { environmentId: "portatil", projectId: "pasta-da-ana" }),
        chat("bot", { bot: bot(null) }),
        chat("bot-promovido", { bot: bot("2026-12-02T10:00:00.000Z") }),
        chat("orfao", { bot: bot(null) }),
        chat("orfao", { bot: bot(null), environmentId: "portatil" }),
      ],
      assistentes,
      new Set(),
    );
    expect(ids(chats)).toEqual(["meu", "outra-maquina", "bot-promovido", "orfao"]);
    expect(rotinas).toEqual([]);
    // Kept apart, for the search to reach.
    expect(ids(permanentes)).toEqual(["chat-da-ana"]);
  });

  it("lists a bot that became a chat, even one that lives in an assistant's folder", () => {
    const naPasta = { projectId: "pasta-da-ana" };
    const subagente = ThreadId.make("subagente");
    const linhagem = { parentThreadId: subagente, rootThreadId: ThreadId.make("chat-da-ana") };
    const { chats } = arrumarChats(
      [
        chat("bot", { ...naPasta, bot: bot(null) }),
        chat("bot-promovido", { ...naPasta, bot: bot("2026-12-02T10:00:00.000Z") }),
        chat(idDaCopiaDoBot(subagente), {
          ...naPasta,
          lineage: { ...linhagem, relationshipToParent: "fork" },
        }),
      ],
      { ...assistentes, sabidas: [] },
      new Set(),
    );
    expect(ids(chats)).toEqual(["bot-promovido", idDaCopiaDoBot(subagente)]);
    const pastas = [
      { environmentId: "casa", id: "pasta-da-ana" },
      { environmentId: "casa", id: "codigo" },
    ];
    expect(projetosComChats(pastas, assistentes.projetos, chats)).toEqual([pastas[0]]);
    expect(projetosComChats(pastas, assistentes.projetos, [chat("meu")])).toEqual([]);
  });

  describe("a chat in an assistant's folder that is neither its own, a bot nor a routine's", () => {
    const casa = EnvironmentId.make("casa");
    const pasta = { environmentId: casa, id: "pasta-da-ana", workspaceRoot: "/dados/ana" };
    const listar = (maquina: ReturnType<Parameters<typeof pastasSabidas>[2]>) => {
      const permanentes = (maquina.assistentes ?? []).flatMap(({ mainThreadId }) =>
        mainThreadId === null ? [] : [`casa:${mainThreadId}`],
      );
      const { projetos, botsSemPai } = assistentes;
      const { chats } = arrumarChats(
        [
          chat("chat-da-ana", { projectId: "pasta-da-ana" }),
          chat("perdido", { projectId: "pasta-da-ana" }),
        ],
        {
          projetos,
          permanentes,
          botsSemPai,
          sabidas: pastasSabidas([pasta], projetos, () => maquina),
        },
        new Set(),
      );
      return ids(chats);
    };
    const ana = {
      id: AssistantId.make("ana"),
      state: "ready" as const,
      projectId: ProjectId.make("pasta-da-ana"),
      mainThreadId: ThreadId.make("chat-da-ana"),
    };

    it("is listed once its machine's list arrived", () => {
      expect(listar({ aviso: null, assistentes: [ana], rotinasLidas: true })).toEqual(["perdido"]);
    });

    it("waits for that list, so the permanent chat never flashes", () => {
      for (const aviso of ["connecting", "loading"] as const) {
        expect(listar({ aviso, assistentes: null, rotinasLidas: true })).toEqual([]);
      }
      expect(listar({ aviso: null, assistentes: [ana], rotinasLidas: false })).toEqual([]);
      const aPreparar = { ...ana, mainThreadId: null };
      expect(listar({ aviso: null, assistentes: [aPreparar], rotinasLidas: true })).toEqual([]);
    });

    it("is listed with the permanent one when that list won't come, or nothing leads to them", () => {
      for (const aviso of ["old-version", "unreadable", "off"] as const) {
        expect(listar({ aviso, assistentes: null, rotinasLidas: true })).toEqual([
          "chat-da-ana",
          "perdido",
        ]);
      }
    });
  });

  it("groups a routine's chats, newest first, until the person makes one a chat", () => {
    const { chats, rotinas } = arrumarChats(
      [
        chat("meu"),
        chat("ontem"),
        chat("bot-da-rotina", { bot: bot(null), createdAt: "2026-12-03T10:00:00.000Z" }),
        chat("na-pasta", { projectId: "pasta-da-ana", createdAt: "2026-12-02T10:00:00.000Z" }),
        chat("chat-da-ana", { projectId: "pasta-da-ana" }),
        chat("promovido", { projectId: "pasta-da-ana", bot: bot("2026-12-04T10:00:00.000Z") }),
        chat("na-pasta", { environmentId: "portatil" }),
      ],
      assistentes,
      new Set(
        ["ontem", "bot-da-rotina", "na-pasta", "chat-da-ana", "promovido"].map(
          (id) => `casa:${id}`,
        ),
      ),
    );
    expect(chats.map(({ environmentId, id }) => `${environmentId}:${id}`)).toEqual([
      "casa:meu",
      "casa:promovido",
      "portatil:na-pasta",
    ]);
    expect(ids(rotinas)).toEqual(["bot-da-rotina", "na-pasta", "ontem"]);
  });
});

it("shows a hidden routines group only while one of its chats waits", () => {
  expect(mostraGrupoDasRotinas("escondido", 3, 0)).toBe(false);
  expect(mostraGrupoDasRotinas("escondido", 3, 1)).toBe(true);
  expect(mostraGrupoDasRotinas("fechado", 0, 0)).toBe(false);
});

it("keeps a deleted assistant's folder out of the person's projects", () => {
  const casa = EnvironmentId.make("casa");
  const pasta = (id: string, workspaceRoot: string) => ({ environmentId: casa, id, workspaceRoot });
  const ana = {
    id: AssistantId.make("ana"),
    projectId: ProjectId.make("pasta-da-ana"),
    mainThreadId: null,
    state: "ready" as const,
  };
  const ler = (assistentesVivos: ReadonlyArray<typeof ana>) => () => ({
    ids: [],
    pasta: undefined,
    assistentes: assistentesVivos,
  });
  const antes = projetosDosAssistentes(
    [],
    [pasta("codigo", "C:/Users/dev/codigo"), pasta("pasta-da-ana", "C:/Users/dev/assistentes/ana")],
    ler([ana]),
  );
  expect(antes).toEqual(["casa:pasta-da-ana"]);
  const depois = [
    pasta("codigo", "C:/Users/dev/codigo"),
    pasta("pasta-da-ana", "C:/Users/dev/assistentes/.apagados/ana-2026-12-23"),
  ];
  expect(projetosDosAssistentes(antes, depois, ler([]))).toEqual(["casa:pasta-da-ana"]);
});

it("drops an assistant's folder by its id, never by its name", () => {
  const projetos = [
    { environmentId: "casa", id: "pasta-da-ana", title: "Ana" },
    { environmentId: "casa", id: "codigo", title: "Ana" },
    { environmentId: "portatil", id: "pasta-da-ana", title: "Ana" },
  ];
  expect(semProjetosDeAssistentes(projetos, assistentes.projetos)).toEqual(projetos.slice(1));
  expect(semProjetosDeAssistentes(projetos, [])).toBe(projetos);
});

it("a subagent waiting for me does not light the Chats dot, which has no row for it", () => {
  const aEspera = (id: string, extra: object = {}) => ({
    ...chat(id, extra),
    environmentId: EnvironmentId.make("casa"),
    archivedAt: null,
    hasPendingApprovals: true,
  });
  const subagente = aEspera("subagente", {
    lineage: {
      parentThreadId: ThreadId.make("chat-da-ana"),
      relationshipToParent: "subagent",
      rootThreadId: ThreadId.make("chat-da-ana"),
    },
  });
  const algum = (chats: ReadonlyArray<unknown>) =>
    algumChatAEspera(chats as Parameters<typeof algumChatAEspera>[0], new Set());
  expect(algum([subagente])).toBe(false);
  expect(algum([subagente, aEspera("meu")])).toBe(true);
});
