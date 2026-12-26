import type { JocaNotice } from "@t3tools/contracts";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  agruparPorDia,
  avisosPorMaquina,
  contarPorLer,
  criarAvisosDasMaquinas,
  estadoDoFio,
  juntarNotificacoes,
  marcarNasMaquinas,
  paraMarcarComoLidas,
  pedidoJaNaoEspera,
  pedidosDeRegraDoChat,
  type FioParaNotificar,
} from "./jocaNotificacoes.ts";

const AGORA = Date.parse("2026-12-03T15:00:00.000Z");
const ENV = EnvironmentId.make("environment-a");

function fio(id: string, mudar: Partial<FioParaNotificar> = {}): FioParaNotificar {
  return {
    environmentId: ENV,
    id: ThreadId.make(id),
    projectId: ProjectId.make("project-a"),
    title: `Chat ${id}`,
    archivedAt: null,
    deletedAt: null,
    updatedAt: "2026-12-03T12:00:00.000Z",
    lastVisitedAt: "2026-12-03T10:00:00.000Z",
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingUserInputAt: null,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    latestRun: null,
    runtime: null,
    ...mudar,
  };
}

const corrida = (status: string, completedAt: string | null) =>
  ({
    runId: "run-1",
    status,
    requestedAt: null,
    startedAt: null,
    completedAt,
    assistantMessageId: null,
  }) as unknown as FioParaNotificar["latestRun"];

function aviso(id: string, mudar: Partial<JocaNotice> = {}): JocaNotice {
  return {
    id,
    kind: "done",
    status: "open",
    title: `Aviso ${id}`,
    body: "",
    createdAt: "2026-12-03T11:00:00.000Z",
    urgent: false,
    quiet: false,
    source: { type: "routine" },
    ...mudar,
  } as JocaNotice;
}

describe("estadoDoFio", () => {
  it("põe aprovações e perguntas por ler até o dono abrir o fio", () => {
    expect(estadoDoFio(fio("a", { hasPendingApprovals: true }))).toMatchObject({
      tipo: "aprovacao",
      porLer: true,
    });
    expect(estadoDoFio(fio("b", { pendingSubagentRequest: "user_input" }))).toMatchObject({
      tipo: "pergunta",
      porLer: true,
    });
    const visto = fio("c", {
      hasPendingUserInput: true,
      pendingUserInputAt: "2026-12-03T09:00:00.000Z",
    });
    expect(estadoDoFio(visto)).toMatchObject({ tipo: "pergunta", porLer: false });
  });

  it("conta «Acabou» por ler só depois da última visita", () => {
    const depois = fio("a", { latestRun: corrida("completed", "2026-12-03T11:00:00.000Z") });
    const antes = fio("b", { latestRun: corrida("completed", "2026-12-03T09:00:00.000Z") });
    const nunca = fio("c", {
      lastVisitedAt: null,
      latestRun: corrida("completed", "2026-12-03T11:00:00.000Z"),
    });
    expect(estadoDoFio(depois)).toMatchObject({ tipo: "acabou", porLer: true });
    expect(estadoDoFio(antes)).toMatchObject({ tipo: "acabou", porLer: false });
    expect(estadoDoFio(nunca)).toMatchObject({ tipo: "acabou", porLer: false });
  });

  it("separa o limite de uso dos outros erros e ignora quem ainda trabalha", () => {
    const runtime = (status: string, lastErrorClass: string | null) =>
      ({ status, lastErrorClass }) as unknown as FioParaNotificar["runtime"];
    expect(estadoDoFio(fio("a", { runtime: runtime("failed", "usage_limit") }))?.tipo).toBe(
      "limite",
    );
    expect(
      estadoDoFio(fio("b", { latestRun: corrida("failed", "2026-12-03T11:00:00.000Z") })),
    ).toMatchObject({ tipo: "erro", porLer: true });
    expect(estadoDoFio(fio("c", { runtime: runtime("running", null) }))).toBeNull();
  });
});

it("mostra num chat só os pedidos de regra dele que ainda esperam", () => {
  const regra = (id: string, thread: string, mudar: Partial<JocaNotice> = {}) =>
    aviso(id, {
      kind: "needsYou",
      action: {
        type: "rule",
        requestId: id,
        threadId: ThreadId.make(thread),
        actionKind: "publish",
      },
      expiresAt: "2026-12-04T11:00:00.000Z",
      ...mudar,
    });
  const avisos = [
    regra("novo", "a", { createdAt: "2026-12-03T12:00:00.000Z" }),
    regra("velho", "a"),
    regra("outro", "b"),
    regra("feito", "a", { status: "approved" }),
    regra("passou", "a", { expiresAt: "2026-12-03T14:00:00.000Z" }),
  ];
  expect(pedidosDeRegraDoChat(avisos, "a", AGORA).map(({ id }) => id)).toEqual(["velho", "novo"]);
});

describe("juntarNotificacoes", () => {
  it("não diz que precisa de ti o que já foi respondido", () => {
    const tipos = (status: JocaNotice["status"]) =>
      juntarNotificacoes({
        agora: AGORA,
        avisos: [aviso("x", { kind: "needsYou", status })],
        fios: [],
      }).map(({ tipo }) => tipo);
    expect(tipos("open")).toEqual(["precisaDeTi"]);
    for (const status of ["approved", "declined", "expired", "seen"] as const) {
      expect(tipos(status)).toEqual(["aviso"]);
    }
  });

  it("ordena do mais recente, esconde arquivados e fios que um aviso aberto já cobre", () => {
    const entradas = juntarNotificacoes({
      agora: AGORA,
      avisos: [
        aviso("x", {
          kind: "needsYou",
          createdAt: "2026-12-03T14:00:00.000Z",
          action: { type: "approval", threadId: ThreadId.make("coberto"), requestId: "r" } as never,
        }),
        aviso("y", { status: "seen", createdAt: "2026-12-03T08:00:00.000Z" }),
      ],
      fios: [
        fio("coberto", { hasPendingApprovals: true }),
        fio("arquivado", {
          archivedAt: "2026-12-03T12:00:00.000Z",
          latestRun: corrida("completed", "2026-12-03T11:00:00.000Z"),
        }),
        fio("feito", { latestRun: corrida("completed", "2026-12-03T13:00:00.000Z") }),
      ],
    });
    expect(entradas.map((entrada) => entrada.chave)).toEqual([
      "aviso:x",
      `fio:${ENV}:feito`,
      "aviso:y",
    ]);
    expect(entradas[0]?.tipo).toBe("precisaDeTi");
    expect(contarPorLer(entradas)).toBe(2);
  });

  it("lista um chat uma só vez, pela entrada dele, com o aviso de chat aberto ou já visto", () => {
    for (const status of ["open", "seen"] as const) {
      const lista = juntarNotificacoes({
        avisos: [
          aviso("c", {
            status,
            source: { type: "system", chat: true },
            target: { environmentId: ENV, threadId: ThreadId.make("a") },
          }),
        ],
        fios: [fio("a", { hasPendingApprovals: true })],
        agora: AGORA,
      });
      expect(lista.map((entrada) => entrada.origem)).toEqual(["chat"]);
    }
  });

  it("deixa cair lidas com mais de 7 dias, mas guarda as por ler", () => {
    const entradas = juntarNotificacoes({
      agora: AGORA,
      avisos: [
        aviso("velho-lido", { status: "seen", createdAt: "2026-11-20T12:00:00.000Z" }),
        aviso("velho-aberto", { createdAt: "2026-11-20T12:00:00.000Z" }),
      ],
      fios: [],
    });
    expect(entradas.map((entrada) => entrada.chave)).toEqual(["aviso:velho-aberto"]);
  });
});

describe("agruparPorDia e paraMarcarComoLidas", () => {
  const entradas = juntarNotificacoes({
    agora: AGORA,
    avisos: [
      aviso("feito"),
      aviso("decide", { kind: "needsYou", createdAt: "2026-12-02T12:00:00.000Z" }),
    ],
    fios: [
      fio("acabou", { latestRun: corrida("completed", "2026-12-03T12:30:00.000Z") }),
      fio("pergunta", {
        hasPendingUserInput: true,
        pendingUserInputAt: "2026-12-03T12:15:00.000Z",
      }),
    ],
  });

  it("agrupa por dia local, pela ordem da lista", () => {
    const grupos = agruparPorDia(entradas);
    expect(grupos.map((grupo) => grupo.entradas.length)).toEqual([3, 1]);
  });

  it("marca tudo como lido, menos o que espera uma decisão", () => {
    const { avisos, fios } = paraMarcarComoLidas(entradas);
    expect(avisos.map(({ id }) => id)).toEqual(["feito", "decide"]);
    expect(fios.map((f) => f.id)).toEqual(["acabou", "pergunta"]);
    const pagar = juntarNotificacoes({
      agora: AGORA,
      avisos: [aviso("pagar", { kind: "needsYou", action: { type: "payment" } as never })],
      fios: [],
    });
    expect(paraMarcarComoLidas(pagar).avisos).toEqual([]);
    const longa = juntarNotificacoes({
      agora: AGORA,
      avisos: [aviso("longa", { kind: "needsYou", action: { type: "longRun" } as never })],
      fios: [],
    });
    expect(paraMarcarComoLidas(longa).avisos).toEqual([]);
  });

  it("um «precisa de ti» já lido continua a cobrir o mesmo pedido no fio", () => {
    const lista = juntarNotificacoes({
      agora: AGORA,
      avisos: [
        aviso("lido", {
          kind: "needsYou",
          status: "seen",
          createdAt: "2026-12-03T12:20:00.000Z",
          target: { environmentId: null, threadId: ThreadId.make("pergunta") },
        }),
      ],
      fios: [
        fio("pergunta", {
          hasPendingUserInput: true,
          pendingUserInputAt: "2026-12-03T12:15:00.000Z",
        }),
      ],
    });
    expect(lista.map((entrada) => entrada.chave)).toEqual(["aviso:lido"]);
  });
});

describe("the notices of every machine", () => {
  const casa = EnvironmentId.make("casa");
  const outra = EnvironmentId.make("outra");
  const antiga = EnvironmentId.make("antiga");
  const respostas = new Map([
    [
      casa,
      [
        aviso("repetido", { quiet: true }),
        aviso("daqui", { createdAt: "2026-12-03T12:00:00.000Z" }),
      ],
    ],
    [
      outra,
      [
        aviso("repetido"),
        aviso("alarme", {
          kind: "alarm",
          createdAt: "2026-12-03T14:00:00.000Z",
          target: { environmentId: null, threadId: ThreadId.make("chat") },
        }),
      ],
    ],
  ]);
  const lista = AtomRegistry.make().get(
    criarAvisosDasMaquinas({
      configs: Atom.make(
        new Map([
          [outra, { jocaWorkspaceRoot: "C:\\Users\\dev\\joca" }],
          [casa, { jocaWorkspaceRoot: "C:\\Users\\dev\\joca" }],
          // A server from before notices is not asked.
          [antiga, {}],
        ]),
      ),
      casa: Atom.make<EnvironmentId | null>(casa),
      avisos: (environmentId) => {
        const notices = respostas.get(environmentId);
        if (notices === undefined) throw new Error("asked a machine without notices");
        return Atom.make(AsyncResult.success({ notices, openCount: notices.length }));
      },
    }),
  );

  it("lists each notice once, newest first, with the machine it lives on", () => {
    expect(lista?.notices.map(({ id, maquina }) => [id, maquina])).toEqual([
      ["alarme", outra],
      ["daqui", casa],
      // The copy that calls, not the quiet one a restore brought.
      ["repetido", outra],
    ]);
    expect(lista?.openCount).toBe(3);
    expect(lista?.notices[0]?.target?.environmentId).toBe(outra);
  });

  it("splits what is marked by the machine that holds it", () => {
    const marcar = (lista?.notices ?? []).filter(({ id }) => id !== "repetido");
    expect([...avisosPorMaquina([...marcar, { id: "gone" }])]).toEqual([
      [outra, ["alarme"]],
      [casa, ["daqui"]],
      [undefined, ["gone"]],
    ]);
  });

  it("names the ones that stayed unmarked, on the machine that failed only", async () => {
    const resultado = await marcarNasMaquinas(lista?.notices ?? [], (maquina) =>
      Promise.resolve(
        maquina === outra ? { _tag: "Failure", error: "desligada" } : { _tag: "Success" },
      ),
    );
    expect(resultado).toEqual({
      _tag: "Failure",
      error: "desligada",
      falhados: ["outra|alarme", "outra|repetido"],
    });
  });
});

describe("two machines with the same notice id", () => {
  const casa = EnvironmentId.make("casa");
  const outra = EnvironmentId.make("outra");
  const juntos = (daCasa: JocaNotice, daOutra: JocaNotice) => {
    const respostas = new Map([
      [casa, daCasa],
      [outra, daOutra],
    ]);
    return AtomRegistry.make().get(
      criarAvisosDasMaquinas({
        configs: Atom.make(
          new Map([...respostas.keys()].map((id) => [id, { jocaWorkspaceRoot: "C:\\joca" }])),
        ),
        casa: Atom.make<EnvironmentId | null>(casa),
        avisos: (environmentId) => {
          const notice = respostas.get(environmentId)!;
          const openCount = notice.status === "open" ? 1 : 0;
          return Atom.make(AsyncResult.success({ notices: [notice], openCount }));
        },
      }),
    )!;
  };
  const visto = (lista: ReturnType<typeof juntos>) => ({
    openCount: lista.openCount,
    notices: lista.notices.map(({ maquina, status }) => [maquina, status]),
  });

  it("never hides an open one behind a closed one", () => {
    expect(visto(juntos(aviso("x", { status: "approved" }), aviso("x")))).toEqual({
      openCount: 1,
      notices: [[outra, "open"]],
    });
    // The quiet copy a restore brought, still unanswered, behind the answered original.
    expect(visto(juntos(aviso("x", { status: "seen" }), aviso("x", { quiet: true })))).toEqual({
      openCount: 1,
      notices: [[outra, "open"]],
    });
  });

  it("shows both of two that call, each with its own name in the bell", () => {
    const lista = juntos(aviso("x"), aviso("x"));
    expect(visto(lista)).toEqual({
      openCount: 2,
      notices: [
        [casa, "open"],
        [outra, "open"],
      ],
    });
    const entradas = juntarNotificacoes({ avisos: lista.notices, fios: [], agora: AGORA });
    expect(entradas.map(({ chave }) => chave)).toEqual(["aviso:casa|x", "aviso:outra|x"]);
  });

  it("shows both when the second one asks something else", () => {
    const outroPedido = aviso("x", { quiet: true, createdAt: "2026-12-03T12:30:00.000Z" });
    expect(juntos(aviso("x"), outroPedido).notices).toHaveLength(2);
  });
});

it("does not take a request that was only read for one that was answered", () => {
  const lido = (action: unknown) =>
    ({ kind: "needsYou", status: "seen", action }) as unknown as JocaNotice;
  const aEspera = { hasPendingApprovals: true, hasPendingUserInput: false };
  const nada = { hasPendingApprovals: false, hasPendingUserInput: false };
  for (const type of ["approval", "question"]) {
    expect(pedidoJaNaoEspera(lido({ type }), null)).toBe(false);
    expect(pedidoJaNaoEspera(lido({ type }), aEspera)).toBe(false);
    expect(pedidoJaNaoEspera(lido({ type }), nada)).toBe(true);
  }
  // A step of a chat that says nothing more: nobody knows.
  expect(pedidoJaNaoEspera(lido(undefined), nada)).toBe(false);
  // Reading never closes what is decided on the card.
  expect(pedidoJaNaoEspera(lido({ type: "rule" }), null)).toBe(true);
});
