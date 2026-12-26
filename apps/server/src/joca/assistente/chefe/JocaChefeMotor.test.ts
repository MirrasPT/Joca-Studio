// JOCA: JOCA-CHEFE
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EnvironmentId,
  // JOCA: PROATIVIDADE
  JOCA_PROACTIVITY_DEFAULT,
  type JocaProactivity,
  MessageId,
  type OrchestrationV2ThreadShell,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../../config.ts";
import { liveThreadShell } from "../../../mcp/McpToolAccess.testkit.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../../peer/PeerMcpClient.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import { JocaAssistentes } from "../../assistentes/JocaAssistentes.ts";
// JOCA: PROATIVIDADE
import * as ServerSettings from "../../../serverSettings.ts";
import { gravarMaquina } from "../../cofre/armazem.ts";
import { JOCA_COFRE_DIR } from "../../cofre/tipos.ts";
import { type EntradaNova, JocaRegisto } from "../reg/tipos.ts";
import * as JocaAvisos from "../rotinas/avisos/JocaAvisos.ts";
import type { AvisoNovo } from "../rotinas/tipos.ts";
import { JocaChefe, layer as layerJocaChefe } from "./JocaChefe.ts";
import * as JocaChefeMotor from "./JocaChefeMotor.ts";
import { JOCA_CHEFE_PREFIXO_RESUMO, type TrabalhadorNovo } from "./tipos.ts";

const AGORA = Date.parse("2026-12-01T10:00:00Z");
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const idDoJoca = ProjectId.make("project:joca");
const chatDoJoca = ThreadId.make("thread:joca");
const loja = ThreadId.make("thread:loja");
const alheio = ThreadId.make("thread:alheio");
const outro = ThreadId.make("thread:outro");

const acabado = (id: ThreadId, run: string): OrchestrationV2ThreadShell => ({
  ...liveThreadShell(id, { activeRunId: null }),
  projectId: ProjectId.make("project:loja"),
  status: "completed",
  latestRunId: RunId.make(run),
  updatedAt: DateTime.makeUnsafe(AGORA),
});

const novo = (id: ThreadId): TrabalhadorNovo => ({
  environmentId: null,
  maquina: null,
  threadId: id,
  projectId: ProjectId.make("project:loja"),
  titulo: `Trabalho ${id}`,
  tarefa: "Corrige o checkout",
  modelo: null,
  jocaThreadId: chatDoJoca,
  lancadoEm: iso(AGORA),
});

const montar = (extra: Layer.Layer<never> = Layer.empty) => {
  const shells = new Map<ThreadId, OrchestrationV2ThreadShell>([
    [loja, acabado(loja, "run-1")],
    [alheio, acabado(alheio, "run-9")],
    [outro, { ...liveThreadShell(outro), updatedAt: DateTime.makeUnsafe(AGORA) }],
  ]);
  const enviados: Array<ThreadManagementService.ThreadManagementSendInput> = [];
  const avisos: Array<AvisoNovo> = [];
  const registadas: Array<EntradaNova> = [];
  const leituras: Array<ThreadId> = [];
  const resposta = { texto: "Ficou feito: o botão já paga." };
  const servicos = (baseDir: string) =>
    Layer.mergeAll(
      Layer.succeed(JocaAssistentes, {
        autoridadeDoFio: () => Effect.succeed({ tipo: "nenhuma" }),
      } as never),
      extra,
      ServerConfig.layerTest(baseDir, baseDir),
      SecureRandom.layerWebCrypto,
      Layer.mock(Orchestrator.OrchestratorV2)({}),
      Layer.mock(ProjectService.ProjectService)({
        getByWorkspaceRoot: () => Effect.succeedSome({ id: idDoJoca } as never),
        getById: () => Effect.succeedSome({ title: "Loja" } as never),
      }),
      Layer.mock(JocaAvisos.JocaAvisos)({
        criar: (aviso) => Effect.sync(() => (avisos.push(aviso), {} as never)),
      }),
      Layer.mock(JocaRegisto)({
        registar: (entrada) => Effect.sync(() => void registadas.push(entrada)),
        // JOCA: PROATIVIDADE
        desde: () => Effect.succeed([]),
      }),
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (id) =>
          Effect.sync(() => {
            leituras.push(id);
            return shells.get(id) ?? null;
          }),
        getShellSnapshot: () =>
          Effect.succeed({
            schemaVersion: 1,
            snapshotSequence: 0,
            threads: [{ ...liveThreadShell(chatDoJoca), projectId: idDoJoca }],
            archivedThreads: [],
          } as never),
        sendToThread: (input) =>
          Effect.sync(() => {
            enviados.push(input);
            return {} as never;
          }),
        getThreadRecords: () =>
          Effect.succeed({
            messages: [
              {
                id: MessageId.make("m1"),
                role: "assistant",
                text: resposta.texto,
                streaming: false,
                createdAt: DateTime.makeUnsafe(AGORA),
              },
            ],
          } as never),
      }),
    );
  const correr = <A, E>(
    body: (
      motor: Effect.Success<typeof JocaChefeMotor.make>,
      chefe: JocaChefe["Service"],
    ) => Effect.Effect<
      A,
      E,
      | ServerConfig.ServerConfig
      | NodeServices.NodeServices
      | FileSystem.FileSystem
      | Path.Path
      | SecureRandom.SecureRandom
    >,
  ) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-chefe-motor-" });
      yield* TestClock.setTime(AGORA);
      return yield* Effect.gen(function* () {
        const motor = yield* JocaChefeMotor.make;
        return yield* body(motor, yield* JocaChefe);
      }).pipe(Effect.provide(layerJocaChefe.pipe(Layer.provideMerge(servicos(baseDir)))));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
  return { shells, enviados, avisos, registadas, leituras, resposta, correr };
};

const fimDoRun = (messageId: string, status = "completed") =>
  ({
    type: "run.updated",
    threadId: chatDoJoca,
    payload: { id: RunId.make("run-resumo"), status, userMessageId: messageId },
  }) as never;

it.effect("asks JOCA once per finish, and only for its own workers", () => {
  const { shells, enviados, avisos, registadas, leituras, correr } = montar();
  return correr((motor, chefe) =>
    Effect.gen(function* () {
      yield* chefe.registar(novo(loja));
      yield* motor.varrer();
      assert.strictEqual(enviados.length, 1);
      const [envio] = enviados;
      assert.strictEqual(envio?.threadId, chatDoJoca);
      assert.strictEqual(envio?.mode, "queue");
      assert.strictEqual(envio?.createdBy, "system");
      assert.isTrue(envio?.messageId.startsWith(JOCA_CHEFE_PREFIXO_RESUMO));
      assert.include(envio?.text, "«Trabalho thread:loja» (Loja · esta máquina) acabou.");
      assert.notInclude(leituras, alheio);
      assert.deepStrictEqual(avisos, []);
      assert.deepStrictEqual(
        registadas.map((entrada) => [entrada.kind, entrada.result]),
        [["watch", "sent"]],
      );

      yield* motor.varrer();
      assert.strictEqual(enviados.length, 1);

      shells.set(loja, acabado(loja, "run-2"));
      yield* motor.varrer();
      assert.strictEqual(enviados.length, 2);
      const [t] = (yield* chefe.lerFicheiro).trabalhadores;
      assert.strictEqual(t?.resumos.length, 2);
    }),
  );
});

it.effect("announces a worker launched over a day ago once, then lets it go", () => {
  const { enviados, avisos, correr } = montar();
  return correr((motor, chefe) =>
    Effect.gen(function* () {
      yield* chefe.registar(novo(loja));
      yield* chefe.registar(novo(outro));
      yield* chefe.mudar((atual) => ({
        ...atual,
        trabalhadores: atual.trabalhadores.map((t) =>
          t.threadId === loja ? { ...t, atualizadoEm: iso(AGORA - 30 * 3_600_000) } : t,
        ),
      }));
      for (let i = 0; i < 4; i++) {
        yield* motor.varrer();
        yield* TestClock.adjust("2 minutes");
      }
      assert.strictEqual(enviados.length + avisos.length, 1);
      assert.deepStrictEqual(
        (yield* chefe.lerFicheiro).trabalhadores.map((t) => t.threadId),
        [outro],
      );
    }),
  );
});

it.effect("gives only the watch's notice over the per-worker and hourly caps", () => {
  const { shells, enviados, avisos, correr } = montar();
  const antes = (minutos: number) => iso(AGORA - minutos * 60_000);
  return correr((motor, chefe) =>
    Effect.gen(function* () {
      yield* chefe.registar(novo(loja));
      yield* chefe.mudar((atual) => ({
        ...atual,
        trabalhadores: atual.trabalhadores.map((t) => ({
          ...t,
          resumos: [antes(300), antes(200), antes(100)],
        })),
      }));
      yield* motor.varrer();
      assert.deepStrictEqual(enviados, []);
      assert.deepStrictEqual(
        avisos.map((aviso) => [aviso.kind, aviso.title]),
        [["done", "Acabou: Trabalho thread:loja"]],
      );

      avisos.length = 0;
      yield* chefe.registar(novo(outro));
      yield* chefe.mudar((atual) => ({
        ...atual,
        trabalhadores: atual.trabalhadores.map((t) => ({
          ...t,
          resumos: t.threadId === outro ? Array.from({ length: 10 }, (_, i) => antes(i)) : [],
        })),
      }));
      shells.set(loja, acabado(loja, "run-2"));
      yield* TestClock.adjust("1 minute");
      yield* motor.varrer();
      assert.deepStrictEqual(enviados, []);
      assert.deepStrictEqual(
        avisos.map((aviso) => aviso.title),
        ["Acabou: Trabalho thread:loja"],
      );
    }),
  );
});

// JOCA: JOCA-V2 — a doubt now also wakes JOCA's chat; the urgent notice stays.
it.effect("brings a worker's doubt to JOCA's chat and still tells the owner directly", () => {
  const { shells, enviados, avisos, correr } = montar();
  shells.set(outro, {
    ...liveThreadShell(outro),
    updatedAt: DateTime.makeUnsafe(AGORA),
    pendingRuntimeRequest: {
      id: RuntimeRequestId.make("pedido-1"),
      kind: "command",
      createdAt: DateTime.makeUnsafe(AGORA),
    },
  });
  return correr((motor, chefe) =>
    Effect.gen(function* () {
      yield* chefe.registar(novo(outro));
      yield* motor.varrer();
      assert.strictEqual(enviados.length, 1);
      assert.strictEqual(enviados[0]!.mode, "queue");
      assert.strictEqual(enviados[0]!.createdBy, "system");
      assert.include(enviados[0]!.text, "parou com uma dúvida ou pedido para o dono");
      assert.include(enviados[0]!.text, "joca_worker_manage");
      assert.deepStrictEqual(
        avisos.map((aviso) => [aviso.kind, aviso.urgent, aviso.action?.type]),
        [["needsYou", true, "approval"]],
      );
      // A doubt awaits no summary notice.
      assert.deepStrictEqual((yield* chefe.lerFicheiro).resumosPedidos, []);
    }),
  );
});

// JOCA: JOCA-V2
it.effect("sends one message for workers that changed in the same sweep", () => {
  const { shells, enviados, avisos, correr } = montar();
  shells.set(outro, acabado(outro, "run-3"));
  return correr((motor, chefe) =>
    Effect.gen(function* () {
      yield* chefe.registar(novo(loja));
      yield* chefe.registar(novo(outro));
      yield* motor.varrer();
      assert.strictEqual(enviados.length, 1);
      assert.include(enviados[0]!.text, "2 trabalhadores têm novidades");
      const pedidos = (yield* chefe.lerFicheiro).resumosPedidos;
      assert.deepStrictEqual(
        pedidos.map((pedido) => pedido.messageId),
        [enviados[0]!.messageId, enviados[0]!.messageId],
      );
      yield* motor.aoEvento(fimDoRun(enviados[0]!.messageId));
      assert.strictEqual(avisos.length, 1);
      assert.include(avisos[0]!.title, "e mais 1");
      assert.deepStrictEqual((yield* chefe.lerFicheiro).resumosPedidos, []);
    }),
  );
});

it.effect("turns JOCA's answer into a notice, or says it did not summarise", () => {
  const { shells, enviados, avisos, resposta, correr } = montar();
  return correr((motor, chefe) =>
    Effect.gen(function* () {
      yield* chefe.registar(novo(loja));
      yield* motor.varrer();
      const messageId = enviados[0]!.messageId;
      yield* motor.aoEvento(fimDoRun(messageId));
      assert.deepStrictEqual(
        avisos.map((aviso) => [aviso.title, aviso.body, aviso.target?.threadId]),
        [["Resumo: «Trabalho thread:loja»", "Ficou feito: o botão já paga.", loja]],
      );
      assert.deepStrictEqual((yield* chefe.lerFicheiro).resumosPedidos, []);
      // The same event again finds no request and says nothing.
      yield* motor.aoEvento(fimDoRun(messageId));
      assert.strictEqual(avisos.length, 1);
      // A run that is not ours is ignored.
      yield* motor.aoEvento(fimDoRun("mensagem-do-dono"));
      assert.strictEqual(avisos.length, 1);

      resposta.texto = "";
      avisos.length = 0;
      shells.set(loja, acabado(loja, "run-2"));
      yield* motor.varrer();
      yield* motor.aoEvento(fimDoRun(enviados[1]!.messageId));
      assert.deepStrictEqual(
        avisos.map((aviso) => aviso.title),
        ["Acabou: «Trabalho thread:loja»"],
      );
    }),
  );
});

it.effect("says JOCA did not summarise after an hour without an answer", () => {
  const { enviados, avisos, correr } = montar();
  return correr((motor, chefe) =>
    Effect.gen(function* () {
      yield* chefe.registar(novo(loja));
      yield* motor.varrer();
      assert.strictEqual(enviados.length, 1);
      yield* TestClock.adjust("61 minutes");
      yield* motor.varrer();
      assert.deepStrictEqual(
        avisos.map((aviso) => [aviso.title, aviso.body]),
        [
          [
            "Acabou: «Trabalho thread:loja»",
            "O assistente não resumiu este trabalho; abre-o para ver o resultado.",
          ],
        ],
      );
      assert.deepStrictEqual((yield* chefe.lerFicheiro).resumosPedidos, []);
    }),
  );
});

it.effect("does not sweep when JOCA lives on another machine", () => {
  const { enviados, leituras, correr } = montar();
  return correr((motor, chefe) =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const path = yield* Path.Path;
      yield* chefe.registar(novo(loja));
      leituras.length = 0;
      yield* gravarMaquina(
        path.join(config.stateDir, JOCA_COFRE_DIR),
        EnvironmentId.make("environment-pc"),
      );
      yield* motor.varrer();
      assert.deepStrictEqual(leituras, []);
      assert.deepStrictEqual(enviados, []);
    }),
  );
});

// JOCA: BARRA-CHATS — a worker the bot-chat archive put away is still summarised.
it.effect("still summarises a local worker once it is archived", () => {
  const { shells, enviados, correr } = montar();
  shells.set(loja, { ...acabado(loja, "run-1"), archivedAt: DateTime.makeUnsafe(AGORA) });
  return correr((motor, chefe) =>
    Effect.gen(function* () {
      yield* chefe.registar(novo(loja));
      yield* motor.varrer();
      assert.strictEqual(enviados.length, 1);
      yield* motor.varrer();
      assert.strictEqual(enviados.length, 1);
    }),
  );
});

// JOCA: BARRA-CHATS
it.effect("reads by id a worker on another machine that its thread list leaves out", () => {
  const casa = EnvironmentId.make("environment-casa");
  const remoto = ThreadId.make("thread:remoto");
  const ferramentas: Array<string> = [];
  const peers = Layer.mergeAll(
    Layer.mock(PeerLinks.PeerLinks)({
      disabled: undefined,
      list: Effect.succeed([{ environmentId: casa, label: "Casa", status: "reachable" }] as never),
    }),
    Layer.mock(PeerMcpClient.PeerMcpClient)({
      call: (pedido: { readonly tool: string }) =>
        Effect.sync(() => {
          ferramentas.push(pedido.tool);
          return (
            pedido.tool === "t3_thread_list"
              ? { threads: [] }
              : {
                  thread: {
                    threadId: remoto,
                    projectId: ProjectId.make("project:loja"),
                    title: "Trabalho remoto",
                    status: "completed",
                    latestRunId: RunId.make("run-r1"),
                    archived: true,
                    updatedAt: iso(AGORA),
                  },
                }
          ) as never;
        }),
    } as never),
  );
  const { enviados, correr } = montar(peers);
  return correr((motor, chefe) =>
    Effect.gen(function* () {
      yield* chefe.registar({ ...novo(remoto), environmentId: casa, maquina: "Casa" });
      yield* motor.varrer();
      assert.deepStrictEqual(ferramentas, ["t3_thread_list", "t3_thread_read"]);
      assert.strictEqual(enviados.length, 1);
      yield* motor.varrer();
      assert.strictEqual(enviados.length, 1);
    }),
  );
});

// JOCA: JOCA-V2 — the owner already dealt with the worker: no summary, no notice.
it.effect("does not summarise a worker the owner already answered", () => {
  const { shells, enviados, correr } = montar();
  shells.set(loja, {
    ...acabado(loja, "run-1"),
    latestUserAuthoredMessageAt: DateTime.makeUnsafe(AGORA + 60_000),
  });
  return correr((motor, chefe) =>
    Effect.gen(function* () {
      yield* chefe.registar(novo(loja));
      yield* motor.varrer();
      assert.strictEqual(enviados.length, 0);
    }),
  );
});

// JOCA: JOCA-V2
it.effect("drops a worker the owner settled", () => {
  const { shells, enviados, correr } = montar();
  shells.set(loja, { ...acabado(loja, "run-1"), settledOverride: "settled" });
  return correr((motor, chefe) =>
    Effect.gen(function* () {
      yield* chefe.registar(novo(loja));
      yield* motor.varrer();
      assert.strictEqual(enviados.length, 0);
      assert.deepStrictEqual((yield* chefe.lerFicheiro).trabalhadores, []);
    }),
  );
});

// JOCA: PROATIVIDADE — the owner's profile and quiet hours decide what wakes JOCA's chat.
const definicoes = (
  proatividade: Partial<JocaProactivity>,
  jocaQuietHours: { readonly start: string; readonly end: string } | null = null,
) =>
  Layer.mock(ServerSettings.ServerSettingsService)({
    getSettings: Effect.succeed({
      jocaPerson:
        jocaQuietHours === null
          ? {}
          : {
              jocaQuietHours: {
                value: JSON.stringify(jocaQuietHours),
                revision: 1,
                updatedAt: "2026-11-30T12:00:00.000Z",
              },
            },
      jocaProactivity: { ...JOCA_PROACTIVITY_DEFAULT, ...proatividade },
    } as never),
  });

it.effect("a passive JOCA is not woken by a finish; the owner gets the notice", () => {
  const { enviados, avisos, correr } = montar(definicoes({ level: "passive" }));
  return correr((motor, chefe) =>
    Effect.gen(function* () {
      yield* chefe.registar(novo(loja));
      yield* motor.varrer();
      assert.deepStrictEqual(enviados, []);
      assert.deepStrictEqual(
        avisos.map((aviso) => aviso.title),
        ["Acabou: Trabalho thread:loja"],
      );
    }),
  );
});

it.effect("with wakeOnWorkerDone off, a finish does not wake JOCA", () => {
  const { enviados, correr } = montar(definicoes({ wakeOnWorkerDone: false }));
  return correr((motor, chefe) =>
    Effect.gen(function* () {
      yield* chefe.registar(novo(loja));
      yield* motor.varrer();
      assert.deepStrictEqual(enviados, []);
    }),
  );
});

it.effect("in quiet hours only a doubt wakes JOCA", () => {
  const { shells, enviados, correr } = montar(definicoes({}, { start: "00:00", end: "23:59" }));
  shells.set(outro, {
    ...liveThreadShell(outro),
    updatedAt: DateTime.makeUnsafe(AGORA),
    pendingRuntimeRequest: {
      id: RuntimeRequestId.make("pedido-1"),
      kind: "command",
      createdAt: DateTime.makeUnsafe(AGORA),
    },
  });
  return correr((motor, chefe) =>
    Effect.gen(function* () {
      yield* chefe.registar(novo(loja));
      yield* chefe.registar(novo(outro));
      yield* motor.varrer();
      assert.strictEqual(enviados.length, 1);
      assert.include(enviados[0]!.text, "parou com uma dúvida ou pedido para o dono");
      assert.notInclude(enviados[0]!.text, "acabou");
    }),
  );
});
