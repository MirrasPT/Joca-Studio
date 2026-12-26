import { assert, describe, expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  type OrchestrationV2ThreadShell,
  ProjectId,
  RuntimeRequestId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { ThreadManagementService } from "../../../../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../../../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../../../peer/PeerMcpClient.ts";
import { JocaChefe } from "../../chefe/JocaChefe.ts";
import {
  avisosDaVigia,
  compararTrabalhadores,
  lidoDoDetalhe,
  semTrabalhadoresDoJoca,
  type TrabalhadorLido,
  verificarTrabalhadores,
} from "./trabalhadores.ts";

const agora = DateTime.toDateUtc(DateTime.makeUnsafe("2026-11-30T10:00:00.000Z"));
const minutosAtras = (n: number) => agora.getTime() - n * 60_000;
const casa = EnvironmentId.make("casa-portatil");

const fio = (parcial: Partial<TrabalhadorLido> = {}): TrabalhadorLido => ({
  environmentId: null,
  maquina: null,
  threadId: ThreadId.make("fio-1"),
  projectId: ProjectId.make("site"),
  titulo: "Corrigir o login",
  status: "running",
  runId: "run-1",
  pedido: null,
  classeDoErro: null,
  paragemPedida: false,
  atualizadoEm: minutosAtras(1),
  ...parcial,
});

// JOCA: JOCA-V2 — «continua» only with autoNudge on; the default never sends it.
const comparar = (anterior: unknown, lidos: ReadonlyArray<TrabalhadorLido>) =>
  compararTrabalhadores(anterior, lidos, agora, 30, { autoNudge: true });
const trabalhar = comparar(null, [fio()]).estado;

describe("compararTrabalhadores", () => {
  it("a pending approval or question makes a notice and zero actions", () => {
    for (const tipo of ["aprovacao", "pergunta"] as const) {
      const pedido = { id: RuntimeRequestId.make(`pedido-${tipo}`), tipo };
      const { mudancas, acoes } = comparar(trabalhar, [
        fio({ status: "failed", classeDoErro: "transport_error", pedido }),
      ]);
      assert.strictEqual(acoes.length, 0);
      const [aviso] = avisosDaVigia(mudancas);
      assert.strictEqual(aviso!.title, "À espera de ti: Corrigir o login");
      assert.isTrue(aviso!.urgent);
      assert.deepStrictEqual(aviso!.action, {
        type: tipo === "aprovacao" ? "approval" : "question",
        threadId: ThreadId.make("fio-1"),
        requestId: pedido.id,
      });
    }
  });

  it("never sends «continua» unless autoNudge is on", () => {
    const falhou = fio({ status: "failed", classeDoErro: "transport_error" });
    const { acoes, mudancas } = compararTrabalhadores(trabalhar, [falhou], agora, 30);
    assert.strictEqual(acoes.length, 0);
    assert.strictEqual(avisosDaVigia(mudancas)[0]!.title, "Erro em Corrigir o login");
  });

  it("a network failure gets one «continua», once per run", () => {
    const falhou = fio({ status: "failed", classeDoErro: "transport_error" });
    const primeira = comparar(trabalhar, [falhou]);
    assert.deepStrictEqual(primeira.acoes, [
      {
        tipo: "continuar",
        threadId: falhou.threadId,
        projectId: falhou.projectId,
        motivo: "falha-de-rede",
      },
    ]);
    assert.include(avisosDaVigia(primeira.mudancas)[0]!.body, "Repeti com «continua».");
    const segunda = comparar(primeira.estado, [falhou]);
    assert.strictEqual(segunda.acoes.length, 0);
    assert.strictEqual(segunda.mudancas.length, 0);
  });

  it("at most two «continua» per thread per hour", () => {
    let estado: unknown = trabalhar;
    let total = 0;
    for (const run of ["run-2", "run-3", "run-4"]) {
      const resultado = comparar(estado, [fio({ status: "interrupted", runId: run })]);
      total += resultado.acoes.length;
      estado = resultado.estado;
    }
    assert.strictEqual(total, 2);
  });

  it("an error that is not a network failure only warns", () => {
    const { acoes, mudancas } = comparar(trabalhar, [
      fio({ status: "failed", classeDoErro: "provider_error" }),
    ]);
    assert.strictEqual(acoes.length, 0);
    assert.strictEqual(avisosDaVigia(mudancas)[0]!.title, "Erro em Corrigir o login");
  });

  it("a run the owner stopped is left alone", () => {
    const { acoes, mudancas } = comparar(trabalhar, [
      fio({ status: "interrupted", paragemPedida: true }),
    ]);
    assert.strictEqual(acoes.length, 0);
    assert.strictEqual(mudancas.length, 0);
  });

  it("another machine never gets actions, nor approve buttons", () => {
    const remoto = fio({ environmentId: casa, maquina: "Portátil" });
    const anterior = comparar(null, [remoto]).estado;
    const falhou = comparar(anterior, [{ ...remoto, status: "interrupted" }]);
    assert.strictEqual(falhou.acoes.length, 0);
    // JOCA: JOCA-V2 — a remote «waiting» alone is not the owner's turn.
    assert.strictEqual(comparar(anterior, [{ ...remoto, status: "waiting" }]).mudancas.length, 0);
    const espera = comparar(anterior, [
      { ...remoto, pedido: { id: RuntimeRequestId.make("pedido-r"), tipo: "pergunta" } },
    ]);
    const [aviso] = avisosDaVigia(espera.mudancas);
    assert.strictEqual(aviso!.title, "À espera de ti: Corrigir o login");
    assert.isUndefined(aviso!.action);
    assert.deepStrictEqual(aviso!.target, { environmentId: casa, threadId: remoto.threadId });
  });

  it("joins everything that finished into one notice", () => {
    const outro = fio({ threadId: ThreadId.make("fio-2"), titulo: "Traduzir o site" });
    const anterior = comparar(null, [fio(), outro]).estado;
    const { mudancas, estado } = comparar(anterior, [
      fio({ status: "completed" }),
      { ...outro, status: "completed" },
    ]);
    const avisos = avisosDaVigia(mudancas);
    assert.strictEqual(avisos.length, 1);
    assert.strictEqual(avisos[0]!.title, "Acabou: Corrigir o login, Traduzir o site");
    assert.strictEqual(avisos[0]!.kind, "done");
    assert.strictEqual(estado.acabados.length, 2);
  });

  it("does not announce old completions on the very first run", () => {
    assert.strictEqual(comparar(null, [fio({ status: "completed" })]).mudancas.length, 0);
  });

  it("warns once when a running thread stops making progress", () => {
    const parado = fio({ atualizadoEm: minutosAtras(45) });
    const primeira = comparar(trabalhar, [parado]);
    assert.strictEqual(
      avisosDaVigia(primeira.mudancas)[0]!.title,
      "Parado há 45 min: Corrigir o login",
    );
    assert.strictEqual(comparar(primeira.estado, [parado]).mudancas.length, 0);
  });
});

// JOCA: JOCA-CHEFE
describe("semTrabalhadoresDoJoca", () => {
  it("drops JOCA's workers by key, here and on other machines", () => {
    const remoto = fio({ environmentId: casa, threadId: ThreadId.make("fio-2") });
    const lidos = [fio(), remoto, fio({ threadId: ThreadId.make("fio-3") })];
    expect(
      semTrabalhadoresDoJoca(lidos, new Set(["local:fio-1", `${casa}:fio-2`])).map(
        (lido) => lido.threadId,
      ),
    ).toEqual(["fio-3"]);
    expect(semTrabalhadoresDoJoca(lidos, new Set())).toBe(lidos);
  });
});

describe("verificarTrabalhadores", () => {
  const shell = (parcial: Record<string, unknown>) =>
    ({
      id: ThreadId.make("fio-1"),
      projectId: ProjectId.make("site"),
      title: "Corrigir o login",
      status: "running",
      latestRunId: "run-1",
      pendingRuntimeRequest: null,
      lastErrorClass: null,
      latestRunStopRequested: false,
      updatedAt: DateTime.makeUnsafe(minutosAtras(1)),
      archivedAt: null,
      deletedAt: null,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: "fio-1" },
      ...parcial,
    }) as unknown as OrchestrationV2ThreadShell;
  const shells = [
    shell({
      pendingRuntimeRequest: {
        id: RuntimeRequestId.make("pedido-1"),
        kind: "command",
        createdAt: DateTime.makeUnsafe(minutosAtras(2)),
      },
    }),
    shell({ id: ThreadId.make("rotina"), projectId: ProjectId.make("joca"), status: "failed" }),
    shell({
      id: ThreadId.make("sub"),
      status: "failed",
      lineage: { parentThreadId: "fio-1", relationshipToParent: "subagent", rootThreadId: "fio-1" },
    }),
  ];

  const verificar = (leituras: object = {}) =>
    verificarTrabalhadores({ kind: "workers", stalledMinutes: 30 }, null, {
      rotina: { id: ScheduledTaskId.make("vigia"), nome: "Vigia dos trabalhadores" },
      agora,
      fuso: "Europe/Lisbon",
      jocaProjectId: ProjectId.make("joca"),
      manha: null,
    }).pipe(
      Effect.provideService(ThreadManagementService, {
        listActiveShellIndex: () =>
          Effect.succeed(shells.map((s) => ({ ...s, mayBeLive: true, hasRemoteTasks: false }))),
        getThreadShell: (id: ThreadId) => Effect.succeed(shells.find((s) => s.id === id) ?? null),
        ...leituras,
      } as unknown as ThreadManagementService["Service"]),
    );

  it.effect("confirms on the card what only its reason says it deletes", () =>
    Effect.gen(function* () {
      const { avisos } = yield* verificar({
        getThreadRecords: () =>
          Effect.succeed({
            turnItems: [
              { type: "approval_request", requestKind: "command", reason: "rm -rf ./build" },
            ],
          }),
      });
      const [aviso] = avisos;
      assert.strictEqual(aviso?.action?.type, "approval");
      assert.strictEqual(aviso?.confirm, true);
      assert.strictEqual(aviso?.incomplete, true);
      assert.include(aviso?.body, "rm -rf ./build");
    }),
  );

  // JOCA: JOCA-CHEFE
  it.effect("leaves JOCA's workers to the chief and keeps watching the others", () =>
    Effect.gen(function* () {
      const comChefe = yield* verificar().pipe(
        Effect.provideService(JocaChefe, {
          chaves: Effect.succeed(new Set(["local:fio-1"])),
        } as unknown as JocaChefe["Service"]),
      );
      assert.deepStrictEqual(comChefe.avisos, []);
      const semChefe = yield* verificar();
      assert.deepStrictEqual(
        semChefe.avisos.map((a) => a.title),
        ["À espera de ti: Corrigir o login"],
      );
    }),
  );

  it.effect(
    "reads this server's threads outside JOCA's project and warns about an unreachable machine",
    () =>
      Effect.gen(function* () {
        const resultado = yield* verificarTrabalhadores(
          { kind: "workers", stalledMinutes: 30 },
          null,
          {
            rotina: { id: ScheduledTaskId.make("vigia"), nome: "Vigia dos trabalhadores" },
            agora,
            fuso: "Europe/Lisbon",
            jocaProjectId: ProjectId.make("joca"),
            manha: null,
          },
        ).pipe(
          Effect.provideService(ThreadManagementService, {
            listActiveShellIndex: () =>
              Effect.succeed(shells.map((s) => ({ ...s, mayBeLive: true, hasRemoteTasks: false }))),
            getThreadShell: (id: ThreadId) =>
              Effect.succeed(shells.find((s) => s.id === id) ?? null),
          } as unknown as ThreadManagementService["Service"]),
          Effect.provideService(PeerLinks.PeerLinks, {
            list: Effect.succeed([{ environmentId: casa, label: "Portátil", status: "reachable" }]),
          } as unknown as PeerLinks.PeerLinks["Service"]),
          Effect.provideService(PeerMcpClient.PeerMcpClient, {
            call: () => Effect.die("offline"),
          } as unknown as PeerMcpClient.PeerMcpClient["Service"]),
        );
        assert.isTrue(resultado.fire);
        assert.strictEqual(resultado.acoes.length, 0);
        assert.deepStrictEqual(
          resultado.avisos.map((a) => a.title),
          ["À espera de ti: Corrigir o login", "Sem ligação a Portátil"],
        );
        assert.deepStrictEqual(Object.keys((resultado.state as { fios: object }).fios), [
          "local:fio-1",
        ]);
      }),
  );
});

// JOCA: BARRA-CHATS
describe("lidoDoDetalhe", () => {
  it("reads an archived worker on another machine like one from the list", () => {
    const detalhe = {
      threadId: ThreadId.make("fio-arquivado"),
      projectId: ProjectId.make("site"),
      title: "Corrigir o login",
      status: "completed",
      latestRunId: "run-7",
      archived: true,
      updatedAt: "2026-11-30T09:40:00.000Z",
    } as unknown as Parameters<typeof lidoDoDetalhe>[1];
    expect(lidoDoDetalhe({ environmentId: casa, label: "Portátil" }, detalhe)).toEqual(
      fio({
        environmentId: casa,
        maquina: "Portátil",
        threadId: ThreadId.make("fio-arquivado"),
        status: "completed",
        runId: "run-7",
        atualizadoEm: minutosAtras(20),
      }),
    );
  });
});
