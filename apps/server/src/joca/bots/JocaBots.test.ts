import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  AssistantId,
  CommandId,
  EnvironmentId,
  EventId,
  JOCA_PROACTIVITY_DEFAULT,
  MessageId,
  NodeId,
  OrchestratorMcpFailure,
  type OrchestrationV2BotOrigin,
  type OrchestrationV2ConversationMessage,
  ProjectId,
  RunId,
  ScheduledTaskId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { botOcupado, idDaCopiaDoBot, JOCA_BOTS_MAXIMO } from "@t3tools/shared/jocaBots";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { FetchHttpClient } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import type * as Tool from "effect/ai/Tool";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { CodexProviderCapabilities } from "../../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as CommandReceiptStore from "../../orchestration-v2/CommandReceiptStore.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import * as OrchestratorMcpService from "../../mcp/OrchestratorMcpService.ts";
import * as OrchestratorHandlers from "../../mcp/toolkits/orchestrator/handlers.ts";
import { OrchestratorToolkit } from "../../mcp/toolkits/orchestrator/tools.ts";
import { ProjectToolkit } from "../../mcp/toolkits/project/tools.ts";
import * as ThreadHandlers from "../../mcp/toolkits/thread/handlers.ts";
import { ThreadToolkit } from "../../mcp/toolkits/thread/tools.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as PeerForwarding from "../../peer/PeerForwarding.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../peer/PeerMcpClient.ts";
import * as ServerSettings from "../../serverSettings.ts";
import {
  makeMessage,
  makeProviderThread,
  makeRun,
  makeThread,
  makeTurnItem,
  messageUpdatedEvent,
  providerThreadUpdatedEvent,
  runEvent,
  TEST_PROVIDER_DRIVER,
  TEST_PROVIDER_INSTANCE_ID,
  threadCreatedEvent,
  turnItemUpdatedEvent,
} from "../../../testkit/PersistenceFixtures.ts";
import * as ProviderReplayHarness from "../../../testkit/ProviderReplayHarness.ts";
import { JocaAssistentes } from "../assistentes/JocaAssistentes.ts";
import { JocaChefe, layer as layerJocaChefe } from "../assistente/chefe/JocaChefe.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import { QuemAbreOChat } from "../assistentes/quemAbre.ts";
import { comAssistenteConfirmado } from "../assistentes/remetente.ts";
import { retomar } from "../copias/retomar.ts";
import { pararTudoDeTeste } from "../copias/parar.testkit.ts";
import { botsVivos } from "./consulta.ts";
import { largarReserva, origemPara, promover } from "./JocaBots.ts";
import * as JocaBotsMotor from "./JocaBotsMotor.ts";
import { type EstadosNoPar, handlersLayer, toolkit } from "./mcp.ts";
import { botsNoutrasMaquinas } from "./noPar.ts";
import * as remotos from "./remotos.ts";
import { resultadosRetidos } from "./retidos.ts";

const AGORA = DateTime.makeUnsafe("2026-12-01T10:00:00.000Z");
const projectId = ProjectId.make("project:loja");
const pai = ThreadId.make("thread:pai");
const umBot = ThreadId.make("thread:bot");

const layerSettings = ServerSettings.layerTest();
const layerDb = SqlitePersistence.layerMemory;
const layerCore = ProviderReplayHarness.layerWithRegistry(
  { name: "joca-bots" },
  ProviderAdapterRegistry.layerFromAdapters([
    {
      instanceId: TEST_PROVIDER_INSTANCE_ID,
      driver: TEST_PROVIDER_DRIVER,
      getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
      planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
      openSession: () => Effect.die("No provider process needed here"),
    } as ProviderAdapter.ProviderAdapter["Service"],
  ]),
  { databaseLayer: layerDb, runEffectWorker: false },
);
const layerBase = Layer.mergeAll(
  layerDb,
  layerCore,
  CommandReceiptStore.layer.pipe(Layer.provide(layerDb)),
  layerSettings,
);
const layerMaquina = ServerEnvironment.layer.pipe(
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provide(layerSettings),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "joca-bots-" })),
  Layer.provideMerge(NodeServices.layer),
);
const layerTest = Layer.mergeAll(
  layerBase,
  ThreadManagementService.layer.pipe(Layer.provide(layerBase)),
  JocaAvisos.layer.pipe(
    Layer.provide(layerSettings),
    Layer.provide(FetchHttpClient.layer),
    Layer.provideMerge(layerMaquina),
  ),
  remotos.layer.pipe(Layer.provide(layerMaquina)),
  // No linked machine and no assistant, unless a test brings its own.
  Layer.succeed(PeerLinks.PeerLinks, {
    list: Effect.succeed([]),
    get: () => Effect.succeedNone,
  } as never),
  Layer.succeed(PeerMcpClient.PeerMcpClient, {} as never),
  Layer.succeed(JocaAssistentes, {
    autoridadeDoFio: () => Effect.succeed({ tipo: "nenhuma" }),
  } as never),
).pipe(Layer.provideMerge(NodeCrypto.layer));

const origem = (launcher: ThreadId): OrchestrationV2BotOrigin => ({
  launcher: { environmentId: null, threadId: launcher },
  assistantId: AssistantId.make("assistant-a"),
  assistantEnvironmentId: null,
  launchedAt: DateTime.formatIso(AGORA),
  promotedAt: null,
  promotedBy: null,
});

type Fio = Parameters<typeof makeThread>[2];

const criar = Effect.fn("test.criar")(function* (threadId: ThreadId, extra: Fio = {}) {
  const sink = yield* EventSink.EventSinkV2;
  yield* sink.write({
    events: [
      threadCreatedEvent(`criar:${threadId}`, makeThread(threadId, AGORA, { projectId, ...extra })),
    ],
  });
});

/** A finished run with its answer, as a provider leaves it. */
const acabar = Effect.fn("test.acabar")(function* (
  threadId: ThreadId,
  resposta: string,
  pedido: Partial<OrchestrationV2ConversationMessage> = {},
) {
  const sink = yield* EventSink.EventSinkV2;
  const providerThread = makeProviderThread(threadId, `provider:${threadId}` as never, AGORA);
  const run = makeRun(threadId, RunId.make(`run:${threadId}`), AGORA, {
    providerThreadId: providerThread.id,
  });
  yield* sink.write({
    events: [
      providerThreadUpdatedEvent(`provider:${threadId}`, providerThread),
      runEvent(`run:${threadId}`, "run.created", run),
      messageUpdatedEvent(
        `pedido:${threadId}`,
        makeMessage(threadId, run.userMessageId, AGORA, {
          role: "user",
          runId: run.id,
          ...pedido,
        }),
      ),
      messageUpdatedEvent(
        `resposta:${threadId}`,
        makeMessage(threadId, MessageId.make(`resposta:${threadId}`), AGORA, {
          runId: run.id,
          text: resposta,
        }),
      ),
    ],
  });
});

const ler = (threadId: ThreadId) =>
  Effect.flatMap(ThreadManagementService.ThreadManagementService, (threads) =>
    threads.getThreadShell(threadId),
  );
const vivos = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  botsVivos(sql, { arquivados: false }),
).pipe(Effect.map((bots) => bots.map((bot) => bot.threadId)));
const mandar = (
  type: "thread.archive" | "thread.unarchive" | "thread.delete",
  threadId: ThreadId,
) =>
  Effect.flatMap(ThreadManagementService.ThreadManagementService, (threads) =>
    threads.dispatch({ type, commandId: CommandId.make(`${type}:${threadId}`), threadId }),
  );

it.effect("two promotions at once make one chat and keep its messages", () =>
  Effect.gen(function* () {
    yield* criar(pai);
    yield* criar(umBot, { bot: origem(pai) });
    yield* acabar(umBot, "Está feito.");
    expect(yield* vivos).toEqual([umBot]);

    const feitas = yield* Effect.forEach(
      ["a", "b"],
      (requestId) => promover({ threadId: umBot, requestId, by: "user" }),
      { concurrency: "unbounded" },
    );
    expect(feitas).toEqual([
      { threadId: umBot, copied: false },
      { threadId: umBot, copied: false },
    ]);
    expect(yield* vivos).toEqual([]);
    const shell = yield* ler(umBot);
    expect(shell?.bot).toMatchObject({ launcher: { threadId: pai }, promotedBy: "user" });
    expect(shell?.bot?.promotedAt).not.toBeNull();
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const { messages } = yield* threads.getThreadRecords(umBot, ["messages"]);
    expect(messages).toHaveLength(2);

    // No longer part of the chat that launched it.
    yield* mandar("thread.delete", pai);
    expect((yield* ler(umBot))?.archivedAt).toBeNull();
  }).pipe(Effect.provide(layerTest)),
);

it.effect("the server writes who opened a chat, whatever the command says", () =>
  Effect.gen(function* () {
    const threads = yield* ThreadManagementService.ThreadManagementService;
    yield* criar(pai);
    yield* acabar(pai, "Feito.");
    const abrir = (threadId: ThreadId) =>
      threads.dispatch({
        type: "thread.create",
        commandId: CommandId.make(`abrir:${threadId}`),
        threadId,
        projectId,
        title: "Chat",
        modelSelection: { instanceId: TEST_PROVIDER_INSTANCE_ID, model: "m" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
    const copiar = (threadId: ThreadId, sourceThreadId = pai) =>
      threads.dispatch({
        type: "thread.fork",
        commandId: CommandId.make(`copiar:${threadId}`),
        sourceThreadId,
        targetThreadId: threadId,
        sourcePoint: { type: "latest_stable" },
        sideChat: true,
        createdBy: "user",
        creationSource: "web",
      });
    const id = (nome: string) => ThreadId.make(`thread:${nome}`);
    const assistantId = AssistantId.make("assistant-a");
    const como = (dele: AssistantId | null) =>
      Effect.provideService(QuemAbreOChat, {
        launcher: { environmentId: null, threadId: pai },
        assistantId: dele,
        assistantEnvironmentId: null,
      });

    yield* abrir(id("da-pessoa"));
    yield* copiar(id("copia-da-pessoa"));
    expect((yield* ler(id("da-pessoa")))?.bot).toBeUndefined();
    expect((yield* ler(id("copia-da-pessoa")))?.bot).toBeUndefined();

    yield* abrir(id("dele")).pipe(como(assistantId));
    yield* copiar(id("copia-dele")).pipe(como(assistantId));
    for (const nome of ["dele", "copia-dele"]) {
      expect((yield* ler(id(nome)))?.bot).toMatchObject({ assistantId, promotedBy: "agent" });
    }
    expect(yield* vivos).toEqual([]);
    // Nobody to answer for it: it does not open.
    const recusa = yield* Effect.exit(abrir(id("de-ninguem")).pipe(como(null)));
    expect(Exit.isFailure(recusa)).toBe(true);
    expect(yield* ler(id("de-ninguem"))).toBeNull();
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a stopped subagent opens once as a copy; a working one is refused", () =>
  Effect.gen(function* () {
    const filho = ThreadId.make("thread:subagente");
    const ocupado = ThreadId.make("thread:subagente-ocupado");
    const lineage = {
      parentThreadId: pai,
      relationshipToParent: "subagent",
      rootThreadId: pai,
    } as const;
    yield* criar(pai);
    yield* criar(filho, { lineage });
    yield* acabar(filho, "Encontrei o erro.");
    yield* criar(ocupado, { lineage });
    const sink = yield* EventSink.EventSinkV2;
    yield* sink.write({
      events: [
        runEvent(
          "run:ocupado",
          "run.created",
          makeRun(ocupado, RunId.make("run:ocupado"), AGORA, { status: "running" }),
        ),
      ],
    });

    const copia = { threadId: idDaCopiaDoBot(filho), copied: true };
    const feitas = yield* Effect.forEach(
      ["a", "b"],
      (requestId) => promover({ threadId: filho, requestId, by: "user" }),
      { concurrency: "unbounded" },
    );
    expect(feitas).toEqual([copia, copia]);
    const nova = yield* ler(copia.threadId);
    expect(nova?.bot).toBeUndefined();
    expect(nova?.lineage.relationshipToParent).not.toBe("subagent");

    const recusa = yield* Effect.exit(promover({ threadId: ocupado, requestId: "c", by: "user" }));
    expect(Exit.isFailure(recusa) && JSON.stringify(recusa.cause)).toContain('"busy"');
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a chat takes its bots, and their bots, into the archive, back, and when deleted", () =>
  Effect.gen(function* () {
    const neto = ThreadId.make("thread:bot-do-bot");
    const outro = ThreadId.make("thread:outro");
    yield* criar(pai);
    yield* criar(umBot, { bot: origem(pai) });
    yield* criar(neto, { bot: origem(umBot) });
    yield* criar(outro);

    yield* mandar("thread.archive", pai);
    expect((yield* ler(umBot))?.archivedAt).not.toBeNull();
    expect((yield* ler(neto))?.archivedAt).not.toBeNull();
    expect((yield* ler(outro))?.archivedAt).toBeNull();

    yield* mandar("thread.unarchive", pai);
    expect(yield* vivos).toEqual([umBot, neto]);

    yield* mandar("thread.delete", pai);
    expect(yield* ler(umBot)).toBeNull();
    expect(yield* ler(neto)).toBeNull();
    expect(yield* ler(outro)).not.toBeNull();
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a bot's result reaches its chat once, also when the server restarts in between", () =>
  Effect.gen(function* () {
    yield* criar(pai);
    yield* criar(umBot, { bot: { ...origem(pai), assistantId: null } });
    // The bot ended while nothing was listening: only the stored state tells.
    yield* acabar(umBot, "O botão de pagar já funciona.", doPai());
    const recebidas = Effect.gen(function* () {
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const { messages } = yield* threads.getThreadRecords(pai, ["messages"]);
      return messages.map((message) => message.text);
    });

    yield* (yield* JocaBotsMotor.make).varrer();
    expect(yield* recebidas).toEqual([expect.stringContaining("O botão de pagar já funciona.")]);
    const outroArranque = yield* JocaBotsMotor.make;
    yield* outroArranque.varrer();
    yield* outroArranque.varrer();
    expect(yield* recebidas).toHaveLength(1);

    // A later result comes alone, not along with the ones from before the restart.
    const outroBot = ThreadId.make("thread:outro-bot");
    yield* criar(outroBot, { bot: { ...origem(pai), assistantId: null } });
    yield* acabar(outroBot, "Já há testes.", doPai());
    yield* (yield* JocaBotsMotor.make).varrer();
    const [, segunda, ...mais] = yield* recebidas;
    expect(segunda).toContain("Já há testes.");
    expect(segunda).not.toContain("O botão de pagar");
    expect(mais).toEqual([]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect.each(["restore", "owner"] as const)(
  "stopped by %s no result wakes a chat that waits, and resuming hands it over once",
  (quem) =>
    Effect.gen(function* () {
      const normal = ThreadId.make("thread:pai-normal");
      const outroBot = ThreadId.make("thread:outro-bot");
      yield* criar(pai);
      yield* criar(umBot, { bot: { ...origem(pai), assistantId: null } });
      yield* acabar(umBot, "Está feito.", doPai());
      yield* criar(normal);
      yield* criar(outroBot, { bot: { ...origem(normal), assistantId: null } });
      yield* acabar(outroBot, "Também este.", doPai(normal));
      const { ligar } = yield* pararTudoDeTeste(quem, [pai]);
      // A server that starts while still held, then sweeps and hears the bot end.
      const motor = yield* JocaBotsMotor.make;
      yield* motor.start();
      yield* TestClock.adjust("1 second");
      yield* motor.varrer();
      expect(yield* recebidas(pai)).toEqual([]);
      // A project's own chat goes on as if nothing had been stopped.
      expect(yield* recebidas(normal)).toHaveLength(quem === "owner" ? 1 : 0);

      yield* ligar;
      // No time passes: resuming alone hands it over.
      yield* retomar;
      expect(yield* recebidas(pai)).toEqual([expect.stringContaining("Está feito.")]);
      yield* retomar;
      yield* motor.varrer();
      expect(yield* recebidas(pai)).toHaveLength(1);
      expect(yield* recebidas(normal)).toHaveLength(1);
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("a routine's bot is left to the routines, which hand over its result themselves", () =>
  Effect.gen(function* () {
    yield* criar(pai);
    yield* criar(umBot, { bot: { ...origem(pai), assistantId: null } });
    yield* acabar(umBot, "[NADA]", { scheduledTaskId: ScheduledTaskId.make("email") });
    yield* (yield* JocaBotsMotor.make).varrer();
    const threads = yield* ThreadManagementService.ThreadManagementService;
    expect((yield* threads.getThreadRecords(pai, ["messages"])).messages).toEqual([]);
  }).pipe(Effect.provide(layerTest)),
);

const DEPOIS = DateTime.add(AGORA, { hours: 1 });
const recebidas = (threadId: ThreadId) =>
  Effect.flatMap(ThreadManagementService.ThreadManagementService, (threads) =>
    threads.getThreadRecords(threadId, ["messages"]),
  ).pipe(
    Effect.map(({ messages }) =>
      messages.filter((message) => message.notification !== undefined).map(({ text }) => text),
    ),
  );
const varrer = Effect.flatMap(JocaBotsMotor.make, (motor) => motor.varrer());
const avisosDe = Effect.flatMap(JocaAvisos.JocaAvisos, (avisos) => avisos.todos);

/** Turn `n` of a chat: who asked for it, how it stands, and what it answered. */
const turno = Effect.fn("test.turno")(function* (
  threadId: ThreadId,
  n: number,
  {
    resposta = `resposta ${n}`,
    paradoPor,
    pedido = {},
    streaming = false,
    ...run
  }: Omit<Partial<Parameters<typeof makeRun>[3] & {}>, "id"> & {
    readonly resposta?: string;
    readonly paradoPor?: "pessoa" | "agente";
    readonly pedido?: Partial<OrchestrationV2ConversationMessage>;
    readonly streaming?: boolean;
  } = {},
) {
  const sink = yield* EventSink.EventSinkV2;
  const em = DateTime.add(AGORA, { minutes: n });
  const providerThread = makeProviderThread(threadId, `provider:${threadId}` as never, AGORA);
  const id = RunId.make(`run:${threadId}:${n}`);
  const emCurso = run.status === "running" || run.status === "queued";
  const atual = makeRun(threadId, id, em, {
    ordinal: n,
    providerThreadId: providerThread.id,
    completedAt: emCurso ? null : em,
    ...run,
  });
  const vez = `${id}:${atual.status}`;
  yield* sink.write({
    events: [
      providerThreadUpdatedEvent(`provider:${vez}`, providerThread),
      runEvent(vez, "run.updated", atual),
      messageUpdatedEvent(
        `pedido:${vez}`,
        makeMessage(threadId, atual.userMessageId, em, { role: "user", runId: id, ...pedido }),
      ),
      ...(emCurso
        ? []
        : [
            messageUpdatedEvent(
              `resposta:${vez}`,
              makeMessage(threadId, MessageId.make(`resposta:${id}`), em, {
                runId: id,
                text: resposta,
                streaming,
              }),
            ),
          ]),
      ...(paradoPor === undefined
        ? []
        : [
            turnItemUpdatedEvent(
              `parar:${vez}`,
              makeTurnItem(threadId, TurnItemId.make(`parar:${id}`), em, {
                type: "run_interrupt_request",
                runId: id,
                message: paradoPor === "pessoa" ? "Stopped by user" : "No longer needed",
              }),
            ),
          ]),
    ],
  });
});
const doPai = (launcher: ThreadId = pai) => ({
  createdBy: "agent" as const,
  senderThreadId: launcher,
});
const semAssistente = (launcher: ThreadId) => ({ ...origem(launcher), assistantId: null });

it.effect("archiving a chat leaves its working bots to finish, then puts them away", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    const [ocupado, meio, neto, naFila, parado] = [
      "ocupado",
      "meio",
      "neto",
      "na-fila",
      "parado",
    ].map((id) => ThreadId.make(`thread:${id}`)) as [
      ThreadId,
      ThreadId,
      ThreadId,
      ThreadId,
      ThreadId,
    ];
    yield* criar(pai);
    for (const [id, launcher] of [
      [ocupado, pai],
      [meio, pai],
      [neto, meio],
      [naFila, pai],
      [parado, pai],
    ] as const) {
      yield* criar(id, { bot: semAssistente(launcher) });
    }
    yield* turno(ocupado, 1, { status: "running", pedido: doPai() });
    yield* turno(meio, 1, { pedido: doPai() });
    yield* turno(neto, 1, { status: "running", pedido: doPai(meio) });
    yield* turno(naFila, 1, { status: "queued", pedido: doPai() });

    yield* mandar("thread.archive", pai);
    const arquivados = Effect.gen(function* () {
      const lista: Array<ThreadId> = [];
      for (const id of [ocupado, meio, neto, naFila, parado]) {
        if ((yield* ler(id))?.archivedAt !== null) lista.push(id);
      }
      return lista;
    });
    expect(yield* arquivados).toEqual([parado]);

    yield* turno(ocupado, 1, { pedido: doPai(), resposta: "A loja está pronta." });
    yield* varrer;
    expect(yield* arquivados).toEqual([ocupado, parado]);
    // Its chat takes no more messages, so the person is told where the work is.
    expect(yield* recebidas(pai)).toEqual([]);
    const avisos = yield* avisosDe;
    expect(avisos.map((aviso) => aviso.target?.threadId)).toContain(ocupado);
    expect(JSON.stringify(avisos)).toContain("arquivado");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a bot made a chat halfway still hands over that turn, and nothing after it", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* criar(pai);
    const promovido = DateTime.formatIso(DateTime.add(AGORA, { minutes: 1, seconds: 30 }));
    yield* criar(umBot, {
      bot: { ...semAssistente(pai), promotedAt: promovido, promotedBy: "user" },
    });
    yield* turno(umBot, 1, { pedido: doPai(), resposta: "O relatório está feito." });
    yield* turno(umBot, 2, { pedido: doPai(), resposta: "Já é outra conversa." });
    yield* varrer;
    yield* varrer;
    const textos = yield* recebidas(pai);
    expect(textos).toHaveLength(1);
    expect(textos[0]).toContain("O relatório está feito.");
    expect(textos[0]).toContain("now a chat of its own");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("talking to a bot does not wake its chat, but does not lose the work it asked for", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    const interrompido = ThreadId.make("thread:interrompido");
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* turno(umBot, 1, { pedido: doPai(), resposta: "Trabalho pedido." });
    yield* turno(umBot, 2, { resposta: "Só conversa." });
    yield* criar(interrompido, { bot: semAssistente(pai) });
    yield* turno(interrompido, 1, {
      status: "interrupted",
      completedAt: DateTime.add(AGORA, { minutes: 3 }),
      pedido: doPai(),
      paradoPor: "pessoa",
      resposta: "",
    });
    yield* turno(interrompido, 2, { resposta: "Acabei com a correção da pessoa." });
    yield* varrer;
    const textos = (yield* recebidas(pai)).join("\n");
    expect(textos).toContain("Trabalho pedido.");
    expect(textos).not.toContain("Só conversa.");
    expect(textos).toContain("Acabei com a correção da pessoa.");
    expect(textos).not.toContain("stopped your bot");
  }).pipe(Effect.provide(layerTest)),
);

// JOCA: C-IDLE — the app's own save answers nobody, however it ends.
it.effect.each([
  { status: "completed" },
  { status: "interrupted" },
  { status: "failed" },
  // What a restart in the middle of the save goes on with is the save too.
  { status: "completed", continued: true },
] as const)("an automatic save is no news for the bot's launcher: $status/$continued", (test) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* turno(umBot, 1, { pedido: doPai(), resposta: "A loja está pronta." });
    yield* varrer;
    yield* turno(umBot, 2, {
      status: "continued" in test ? "interrupted" : test.status,
      userMessageId: MessageId.make(`idle-save:${umBot}:1`),
      resposta: "AUTO-SAVE",
      pedido: {
        text: "/save --auto",
        createdBy: "agent",
        creationSource: "server",
        idleCompaction: "beforeCacheExpires",
      },
    });
    if ("continued" in test) {
      yield* turno(umBot, 3, {
        status: test.status,
        restartContinuationOfRunId: RunId.make(`run:${umBot}:2`),
        pedido: {
          createdBy: "agent",
          creationSource: "server",
          notification: { source: { kind: "system" }, outcome: "updated", summary: "Restarted" },
        },
      });
    }
    yield* mandar("thread.archive", umBot);
    yield* varrer;
    expect(yield* recebidas(pai)).toHaveLength(1);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("work that fails after an automatic save is still told", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    const save = MessageId.make(`idle-save:${umBot}:0`);
    yield* turno(umBot, 1, { pedido: doPai(), resposta: "A loja está pronta." });
    yield* turno(umBot, 2, {
      userMessageId: save,
      pedido: {
        createdBy: "agent",
        creationSource: "server",
        idleCompaction: "beforeCacheExpires",
      },
    });
    yield* varrer;
    yield* turno(umBot, 3, { status: "failed", pedido: doPai(), resposta: "" });
    yield* varrer;
    const textos = yield* recebidas(pai);
    expect(textos).toHaveLength(2);
    expect(textos[1]).toContain("ended: failed");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("hands over every result missed while off, in one message, as they really ended", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    const parado = ThreadId.make("thread:parado");
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* turno(umBot, 1, { pedido: doPai(), resposta: "Primeira." });
    // The turn ended before the last write of its answer.
    yield* turno(umBot, 2, { pedido: doPai(), resposta: "Segunda.", streaming: true });
    yield* criar(parado, { bot: semAssistente(pai) });
    yield* turno(parado, 1, { status: "interrupted", paradoPor: "pessoa", pedido: doPai() });
    yield* varrer;
    const textos = yield* recebidas(pai);
    expect(textos).toHaveLength(1);
    expect(textos[0]).toContain("Primeira.");
    expect(textos[0]).toContain("Segunda.");
    expect(textos[0]).toContain("The user stopped your bot");
    yield* varrer;
    expect(yield* recebidas(pai)).toHaveLength(1);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a restart in the middle of a bot's work gives one end, that of the continuation", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(
      DateTime.toEpochMillis(DateTime.add(AGORA, { minutes: 1, seconds: 5 })),
    );
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* turno(umBot, 1, { status: "interrupted", pedido: doPai(), resposta: "A meio" });
    yield* varrer;
    expect(yield* recebidas(pai)).toEqual([]);
    yield* turno(umBot, 2, {
      restartContinuationOfRunId: RunId.make(`run:${umBot}:1`),
      pedido: { createdBy: "agent" },
      resposta: "Agora sim.",
    });
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* varrer;
    expect(yield* recebidas(pai)).toEqual([expect.stringContaining("Agora sim.")]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a result a restart cut off before its chat read it is handed over again, once", () =>
  Effect.gen(function* () {
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* turno(umBot, 1, { resposta: "Já há testes.", pedido: doPai() });
    yield* varrer;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const { runs } = yield* threads.getThreadRecords(pai, ["runs"]);
    const cortada = runs[0]!;
    const sink = yield* EventSink.EventSinkV2;
    const cancelar = runEvent("cortada", "run.updated", {
      ...cortada,
      status: "cancelled",
      startedAt: null,
      completedAt: DEPOIS,
    });
    // The person taking it out of the queue is not a restart: it stays out.
    yield* sink.write({ events: [cancelar] });
    yield* varrer;
    expect(yield* recebidas(pai)).toHaveLength(1);

    yield* sink.write({
      events: [
        turnItemUpdatedEvent(
          "reinicio",
          makeTurnItem(
            pai,
            TurnItemId.make(`turn-item:run:${cortada.id}:signal:server-recovery`),
            DEPOIS,
            { type: "system_notice", runId: cortada.id, message: "The server restarted." },
          ),
        ),
      ],
    });
    yield* varrer;
    yield* varrer;
    expect(yield* recebidas(pai)).toEqual([
      expect.stringContaining("Já há testes."),
      expect.stringContaining("Já há testes."),
    ]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("quiet hours hold back only what a routine asked for", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    const settings = yield* ServerSettings.ServerSettingsService;
    const escolhido = (value: unknown) => ({
      value: JSON.stringify(value),
      revision: 1,
      updatedAt: "2026-11-30T12:00:00.000Z",
    });
    yield* settings.updatePersonEntries((held) => ({
      ...held,
      jocaQuietHours: escolhido({ start: "10:30", end: "11:30" }),
      jocaQuietTimeZone: escolhido("UTC"),
    }));
    const daRotina = ThreadId.make("thread:pai-da-rotina");
    const outroBot = ThreadId.make("thread:outro-bot");
    yield* criar(pai);
    yield* turno(pai, 1);
    yield* criar(umBot, { bot: origem(pai) });
    yield* turno(umBot, 2, { pedido: doPai(), resposta: "Pedido pela pessoa." });
    yield* criar(daRotina);
    yield* turno(daRotina, 1, {
      pedido: { createdBy: "agent", scheduledTaskId: ScheduledTaskId.make("manha") },
    });
    yield* criar(outroBot, { bot: origem(daRotina) });
    yield* turno(outroBot, 2, { pedido: doPai(daRotina), resposta: "Pedido pela rotina." });

    yield* varrer;
    expect(yield* recebidas(pai)).toEqual([expect.stringContaining("Pedido pela pessoa.")]);
    expect(yield* recebidas(daRotina)).toEqual([]);
    expect(resultadosRetidos(daRotina)).toMatchObject([
      { threadId: outroBot, reason: "quiet-hours" },
    ]);

    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.add(AGORA, { hours: 2 })));
    yield* varrer;
    expect(yield* recebidas(daRotina)).toEqual([expect.stringContaining("Pedido pela rotina.")]);
    expect(resultadosRetidos()).toEqual([]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a damaged chat above never keeps a bot's result for good", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    const sql = yield* SqlClient.SqlClient;
    const [avo, estragado, neto] = ["avo", "estragado", "neto"].map((nome) =>
      ThreadId.make(`thread:${nome}`),
    ) as [ThreadId, ThreadId, ThreadId];
    // `pai` is a bot, and the chat that launched it cannot be read: nobody can tell who asked.
    yield* criar(avo);
    yield* turno(avo, 1);
    yield* criar(pai, { bot: origem(avo) });
    yield* turno(pai, 2, { pedido: doPai(avo), status: "running" });
    yield* criar(umBot, { bot: origem(pai) });
    yield* turno(umBot, 3, { pedido: doPai(), resposta: "Já está." });
    // The chat that launched `neto` is the damaged one.
    yield* criar(estragado);
    yield* turno(estragado, 1);
    yield* criar(neto, { bot: origem(estragado) });
    yield* turno(neto, 2, { pedido: doPai(estragado), resposta: "Também está." });
    yield* sql`UPDATE orchestration_v2_projection_runs SET payload_json = '{'
      WHERE thread_id = ${avo}`;
    yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json = '{'
      WHERE thread_id = ${estragado}`;

    yield* varrer;
    expect(yield* recebidas(pai)).toEqual([expect.stringContaining("Já está.")]);
    const doNeto = (yield* avisosDe).filter((aviso) => aviso.target?.threadId === neto);
    expect(doNeto).toMatchObject([
      { kind: "needsYou", body: expect.stringContaining("Não consigo ler o chat que o lançou.") },
    ]);
    yield* varrer;
    expect(yield* recebidas(pai)).toHaveLength(1);
    expect((yield* avisosDe).filter((aviso) => aviso.target?.threadId === neto)).toHaveLength(1);
  }).pipe(Effect.provide(layerTest)),
);

it.effect(
  "an assistant's own setting decides whether its bots wake it, not the general one",
  () => {
    const assistentes = Layer.succeed(JocaAssistentes, {
      autoridadeDoFio: () =>
        Effect.succeed({
          tipo: "assistente",
          assistantId: AssistantId.make("assistant-a"),
          environmentId: null,
          papel: "conversa",
        }),
      obter: () =>
        Effect.succeed({ proactivity: { ...JOCA_PROACTIVITY_DEFAULT, level: "passive" } }),
    } as never);
    return Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
      yield* criar(pai);
      yield* turno(pai, 1, { pedido: daRotina });
      yield* criar(umBot, { bot: origem(pai) });
      yield* turno(umBot, 2, { pedido: doPai() });
      yield* varrer;
      expect(yield* recebidas(pai)).toEqual([]);
      expect((yield* avisosDe).map((aviso) => aviso.target?.threadId)).toEqual([umBot]);
    }).pipe(Effect.provide(assistentes.pipe(Layer.provideMerge(layerTest))));
  },
);

it.effect("an archived chat a routine still uses takes results; a chat on the move waits", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    const deMudanca = ThreadId.make("thread:de-mudanca");
    const outroBot = ThreadId.make("thread:outro-bot");
    const sql = yield* SqlClient.SqlClient;
    yield* criar(pai, { archivedAt: AGORA });
    yield* sql`
      INSERT INTO scheduled_tasks (
        task_id, title, prompt, enabled, schedule_json, project_id, thread_id,
        workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode,
        created_by, creation_source, created_at, updated_at, last_run_status, run_count
      ) VALUES (
        'manha', 'Manhã', 'Faz', 1, '{}', ${projectId}, ${pai}, '{}', '{}', 'full-access',
        'default', 'user', 'web', '2026-12-01', '2026-12-01', 'never', 0
      )
    `;
    // The routine ran there after the person archived it.
    yield* turno(pai, 1, {
      pedido: { createdBy: "agent", scheduledTaskId: ScheduledTaskId.make("manha") },
    });
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* turno(umBot, 1, { pedido: doPai(), resposta: "Feito para a rotina." });
    yield* criar(deMudanca, {
      handoff: {
        state: "departing",
        handoffId: "mudanca",
        environmentId: EnvironmentId.make("environment-mac"),
        label: "Mac",
      },
    });
    yield* criar(outroBot, { bot: semAssistente(deMudanca) });
    yield* turno(outroBot, 1, { pedido: doPai(deMudanca) });
    yield* varrer;
    expect(yield* recebidas(pai)).toEqual([expect.stringContaining("Feito para a rotina.")]);
    expect((yield* ler(umBot))?.archivedAt).toBeNull();
    expect(resultadosRetidos(deMudanca)).toMatchObject([
      { threadId: outroBot, reason: "chat-moving" },
    ]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect(
  "news the person closed does not come back, nor wakes the chat when settings change",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
      const settings = yield* ServerSettings.ServerSettingsService;
      const avisos = yield* JocaAvisos.JocaAvisos;
      const { jocaProactivity } = yield* settings.getSettings;
      yield* settings.updateSettings({ jocaProactivity: { ...jocaProactivity, level: "passive" } });
      yield* criar(pai);
      yield* turno(pai, 1, { pedido: daRotina });
      yield* criar(umBot, { bot: origem(pai) });
      yield* turno(umBot, 2, { status: "interrupted", paradoPor: "pessoa", pedido: doPai() });
      yield* varrer;
      const [aviso] = yield* avisosDe;
      expect(aviso).toBeDefined();
      expect(`${aviso!.title} ${aviso!.body}`).not.toMatch(/erro/i);
      yield* avisos.atualizar(aviso!.id, (atual) => ({ ...atual, status: "seen" }));

      yield* varrer;
      yield* settings.updateSettings({
        jocaProactivity: { ...jocaProactivity, level: "proactive" },
      });
      yield* varrer;
      expect((yield* avisosDe).map(({ status }) => status)).toEqual(["seen"]);
      expect(yield* recebidas(pai)).toEqual([]);
    }).pipe(Effect.provide(layerTest)),
);

it.effect("refuses a bot past the third level or the most at work, in words an agent can use", () =>
  Effect.gen(function* () {
    const lancar = (threadId: ThreadId) =>
      origemPara({ thread: { threadId } } as never, { novo: ThreadId.make("thread:novo") }).pipe(
        Effect.flip,
        Effect.map(({ message }) => message),
        Effect.orElseSucceed(() => "aceite"),
      );
    const niveis = [1, 2, 3].map((nivel) => ThreadId.make(`thread:nivel-${nivel}`));
    yield* criar(pai);
    for (const [i, id] of niveis.entries()) {
      yield* criar(id, { bot: semAssistente(niveis[i - 1] ?? pai) });
    }
    expect(yield* lancar(niveis[1]!)).toBe("aceite");
    expect(yield* lancar(niveis[2]!)).toContain("3 levels deep");

    for (let i = 0; i < JOCA_BOTS_MAXIMO; i++) {
      const id = ThreadId.make(`thread:cheio-${i}`);
      // Half of them under a bot: they count for the chat at the top.
      yield* criar(id, { bot: semAssistente(i % 2 === 0 ? pai : niveis[0]!) });
      if (i > 0) yield* turno(id, 1, { status: "running", pedido: doPai() });
    }
    expect(yield* lancar(pai)).toBe("aceite");
    yield* turno(ThreadId.make("thread:cheio-0"), 1, { status: "running", pedido: doPai() });
    expect(yield* lancar(pai)).toContain(`the most is ${JOCA_BOTS_MAXIMO}`);
    expect(yield* lancar(niveis[0]!)).toContain(`the most is ${JOCA_BOTS_MAXIMO}`);
  }).pipe(Effect.provide(layerTest)),
);

const mac = EnvironmentId.make("environment-mac");
const noMac = ThreadId.make("thread:no-mac");

/** A linked machine that answers with `responder`; what it was asked is kept in `pedidos`. */
const comMac = (
  responder: (tool: string, args: Record<string, unknown>) => unknown,
  estado: { ligado: boolean; retirado?: boolean } = { ligado: true },
) => {
  const ligacao = () => ({
    environmentId: mac,
    label: "Mac",
    status: estado.ligado ? "reachable" : "unreachable",
  });
  const pedidos: Array<{ readonly tool: string; readonly args: Record<string, unknown> }> = [];
  const layer = Layer.mergeAll(
    Layer.succeed(PeerLinks.PeerLinks, {
      list: Effect.sync(() => (estado.retirado === true ? [] : [ligacao()])),
      get: () =>
        Effect.sync(() => (estado.retirado === true ? Option.none() : Option.some(ligacao()))),
    } as never),
    Layer.succeed(PeerMcpClient.PeerMcpClient, {
      call: ({ tool, arguments: args }: { tool: string; arguments: Record<string, unknown> }) =>
        Effect.suspend(() => {
          pedidos.push({ tool, args });
          const resposta = responder(tool, args);
          return typeof resposta === "string"
            ? Effect.fail(
                new OrchestratorMcpFailure({
                  code: resposta === "gone" ? "thread_not_found" : "invalid_request",
                  message: resposta,
                }),
              )
            : Effect.succeed(resposta);
        }),
    } as never),
  ).pipe(Layer.provideMerge(layerTest));
  return { layer, pedidos };
};
const registarNoMac = Effect.gen(function* () {
  yield* criar(pai);
  yield* (yield* remotos.JocaBotsRemotos).registar({
    environmentId: mac,
    threadId: noMac,
    launcherThreadId: pai,
    title: "Relatório",
    ofAssistant: false,
    launchRunId: RunId.make("run:mac"),
  });
});
const seguidos = Effect.flatMap(remotos.JocaBotsRemotos, (servico) => servico.listar);
const acabadoNoMac = {
  threadId: noMac,
  state: "ended",
  title: "Relatório",
  projectId,
  runId: RunId.make("run:mac"),
  outcome: "completed",
  text: "Feito no Mac.",
};

const ANTIGA = "Linked environment refused: Tool 'joca_bot_peer' not found";

it.effect("a machine from before bots gives back only what its launch asked for", () => {
  const umaPerdida = ThreadId.make("thread:apagada-no-mac");
  const fio = { projectId, title: "Relatório" };
  let acabou = false;
  const { layer, pedidos } = comMac((tool, { threadId }) => {
    if (tool === "joca_bot_peer") return ANTIGA;
    if (threadId === umaPerdida) return "gone";
    // The person went on talking to it: the last run is theirs.
    if (tool === "t3_thread_read") {
      return {
        thread: {
          ...fio,
          threadId,
          status: "completed",
          latestRunId: "run:pessoa",
          activeRunId: null,
        },
      };
    }
    return acabou
      ? { threadId, runId: "run:mac", status: "completed", timedOut: false }
      : { threadId, runId: "run:mac", status: "running", timedOut: true };
  });
  return Effect.gen(function* () {
    yield* registarNoMac;
    yield* (yield* remotos.JocaBotsRemotos).registar({
      environmentId: mac,
      threadId: umaPerdida,
      launcherThreadId: pai,
      title: "Apagado",
      ofAssistant: false,
      launchRunId: RunId.make("run:apagada"),
    });
    yield* varrer;
    // One that is gone there is told, and does not keep the others from being read.
    expect((yield* avisosDe).map(({ target }) => target?.threadId)).toEqual([umaPerdida]);
    expect(yield* recebidas(pai)).toEqual([]);
    expect((yield* seguidos).map(({ threadId }) => threadId)).toEqual([noMac]);

    acabou = true;
    yield* varrer;
    yield* varrer;
    expect(yield* recebidas(pai)).toEqual([expect.stringContaining(`environmentId ${mac}`)]);
    expect(yield* seguidos).toEqual([]);
    expect(pedidos.find(({ tool }) => tool === "t3_thread_wait")?.args).toMatchObject({
      runId: "run:mac",
      untilDelegatedWorkSettled: true,
    });
  }).pipe(Effect.provide(layer));
});

it.effect("a machine off for days is asked before its bots are forgotten", () => {
  const estado = { ligado: false };
  const { layer } = comMac(() => ({ bots: [acabadoNoMac] }), estado);
  return Effect.gen(function* () {
    yield* registarNoMac;
    yield* TestClock.adjust("5 days");
    yield* varrer;
    yield* varrer;
    expect(yield* seguidos).toHaveLength(1);
    expect((yield* seguidos).filter(remotos.porAcabarFora)).toEqual([]);
    expect(yield* avisosDe).toMatchObject([{ body: expect.stringMatching(/Relatório.*Mac/) }]);
    estado.ligado = true;
    yield* varrer;
    expect(yield* recebidas(pai)).toEqual([expect.stringContaining("Feito no Mac.")]);
    // The same answer again is no news, so its time runs from the result on.
    yield* TestClock.adjust("2 days");
    yield* varrer;
    expect(yield* seguidos).toHaveLength(1);
    yield* TestClock.adjust("25 hours");
    yield* varrer;
    expect(yield* seguidos).toEqual([]);
    expect(yield* recebidas(pai)).toHaveLength(1);
  }).pipe(Effect.provide(layer));
});

it.effect("a bot made a chat elsewhere hands over that turn, and is followed no more", () => {
  const { layer } = comMac(() => ({ bots: [{ ...acabadoNoMac, promoted: true }] }));
  return Effect.gen(function* () {
    yield* registarNoMac;
    yield* varrer;
    expect(yield* recebidas(pai)).toEqual([expect.stringContaining("now a chat of its own")]);
    expect(yield* seguidos).toEqual([]);
  }).pipe(Effect.provide(layer));
});

it.effect("a bot elsewhere goes to the archive with its chat and comes back with it", () => {
  const { layer, pedidos } = comMac((tool) =>
    tool === "t3_thread_organize" ? "Thread is already archived" : { bots: [acabadoNoMac] },
  );
  const arrumados = () =>
    pedidos.filter(({ tool }) => tool === "t3_thread_organize").map(({ args }) => args.action);
  return Effect.gen(function* () {
    yield* registarNoMac;
    yield* varrer;
    yield* mandar("thread.archive", pai);
    yield* varrer;
    yield* varrer;
    expect(arrumados()).toEqual(["archive"]);
    expect(yield* seguidos).toHaveLength(1);
    yield* mandar("thread.unarchive", pai);
    yield* varrer;
    expect(arrumados()).toEqual(["archive", "unarchive"]);
  }).pipe(Effect.provide(layer));
});

it.effect("a launch elsewhere whose reply was lost is found and followed", () => {
  const { layer } = comMac((_tool, args) =>
    (args.threadIds as ReadonlyArray<string>).length === 0
      ? {
          bots: [],
          launched: [
            { threadId: noMac, launcherThreadId: pai, title: "Relatório", ofAssistant: false },
          ],
        }
      : { bots: [acabadoNoMac] },
  );
  return Effect.gen(function* () {
    yield* criar(pai);
    const servico = yield* remotos.JocaBotsRemotos;
    const em = DateTime.formatIso(yield* DateTime.now);
    yield* servico.vaiLancar({
      environmentId: mac,
      em,
      launcherThreadId: pai,
      title: "Relatório",
    });
    yield* TestClock.adjust("11 minutes");
    yield* varrer;
    expect(yield* recebidas(pai)).toEqual([expect.stringContaining("Feito no Mac.")]);
    // Who asked for it is told by when it was launched, not by when it was found.
    expect(yield* seguidos).toMatchObject([{ launchedAt: em }]);
    expect(yield* servico.porConfirmar).toEqual([]);
  }).pipe(Effect.provide(layer));
});

it.effect("a launch lost on a machine from before bots is told, not taken as done", () => {
  const { layer } = comMac(() => ANTIGA);
  return Effect.gen(function* () {
    yield* criar(pai);
    const servico = yield* remotos.JocaBotsRemotos;
    const em = DateTime.formatIso(yield* DateTime.now);
    const pedido = { environmentId: mac, launcherThreadId: pai, em };
    yield* servico.vaiLancar({ ...pedido, title: "Relatório" });
    yield* servico.vaiLancar({ ...pedido, title: "Outro" });
    // This one answered, so there is nothing to tell.
    yield* servico.registar({ ...pedido, threadId: noMac, title: "Outro", ofAssistant: false });
    yield* TestClock.adjust("11 minutes");
    yield* varrer;
    yield* varrer;
    expect(yield* avisosDe).toMatchObject([
      { title: "Por confirmar: Relatório", body: expect.stringContaining("Mac") },
    ]);
    expect(yield* servico.porConfirmar).toEqual([]);
  }).pipe(Effect.provide(layer));
});

it.effect.each([
  ["at work", { ...acabadoNoMac, outcome: "interrupted" }],
  ["at work, with everything stopped,", { ...acabadoNoMac, outcome: "interrupted" }, "owner"],
  ["at work, after a restore,", { ...acabadoNoMac, outcome: "interrupted" }, "restore"],
  // The turn it waited from had ended; only the mark of the stop says what happened.
  [
    "waiting for another",
    {
      ...acabadoNoMac,
      results: [
        {
          runId: RunId.make("run:mac"),
          outcome: "completed",
          requestedAt: DateTime.formatIso(AGORA),
          stoppedByUser: true,
        },
      ],
    },
  ],
] as const)(
  "deleting a chat stops its bots %s on other machines, also one that was off",
  ([, depois, quem]) => {
    const estado = { ligado: false };
    let parado = false;
    const { layer, pedidos } = comMac((tool) => {
      if (tool === "joca_bot_stop") {
        parado = true;
        return { threadId: noMac };
      }
      if (tool === "t3_thread_organize") return { sequence: 1 };
      return {
        bots: [parado ? depois : { threadId: noMac, title: "Relatório", state: "going" }],
      };
    }, estado);
    return Effect.gen(function* () {
      yield* registarNoMac;
      if (quem !== undefined) yield* pararTudoDeTeste(quem, [pai]);
      yield* mandar("thread.delete", pai);
      yield* varrer;
      expect(pedidos).toEqual([]);
      estado.ligado = true;
      yield* varrer;
      expect(pedidos.filter(({ tool }) => tool === "joca_bot_stop")).toMatchObject([
        { args: { threadId: noMac } },
      ]);
      yield* varrer;
      expect(yield* seguidos).toEqual([]);
      // The person was told before deleting, so its end is no news.
      expect(yield* avisosDe).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(layer));
  },
);

it.effect("a bot on a machine that is no longer linked is told once and let go", () => {
  const estado = { ligado: true, retirado: false };
  const { layer } = comMac(
    () => ({ bots: [{ threadId: noMac, title: "Relatório", state: "going" }] }),
    estado,
  );
  return Effect.gen(function* () {
    yield* registarNoMac;
    yield* varrer;
    estado.retirado = true;
    yield* varrer;
    yield* varrer;
    expect(yield* avisosDe).toMatchObject([{ body: expect.stringMatching(/Relatório.*Mac/) }]);
    expect(yield* seguidos).toEqual([]);
  }).pipe(Effect.provide(layer));
});

it.effect("a bot elsewhere is dismissed by a list made before the links to other machines", () => {
  const { layer, pedidos } = comMac(() => ({ sequence: 1 }));
  // As the server builds it: the list belongs to the core, which has no links yet.
  const semLigacoes = layerJocaChefe.pipe(Layer.provideMerge(layerTest));
  return Effect.gen(function* () {
    const chefe = yield* JocaChefe;
    yield* registarNoMac;
    yield* JocaBotsMotor.make.pipe(Effect.provide(layer));
    expect(yield* chefe.dispensar({ environmentId: mac, threadId: noMac })).toBe("Relatório");
    expect(pedidos).toMatchObject([
      { tool: "t3_thread_organize", args: { threadId: noMac, action: "archive" } },
    ]);
  }).pipe(Effect.provide(semLigacoes));
});

const daPessoa = { createdBy: "user" as const };
const acordar = (threadId: ThreadId, origem: number) => ({
  createdBy: "agent" as const,
  notification: {
    source: { kind: "background_task" as const },
    sourceRunId: RunId.make(`run:${threadId}:${origem}`),
    outcome: "completed" as const,
    summary: "acabou",
  },
});

it.effect("what a bot's bot brings back goes on with the request that launched it", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    const neto = ThreadId.make("thread:neto");
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* turno(umBot, 1, { pedido: doPai(), resposta: "Lancei outro bot." });
    yield* criar(neto, { bot: semAssistente(umBot) });
    yield* turno(neto, 1, { status: "running", pedido: doPai(umBot) });
    // The person writes in the middle.
    yield* turno(umBot, 2, { pedido: daPessoa, resposta: "Só conversa." });
    yield* varrer;
    expect(yield* recebidas(pai)).toEqual([]);

    yield* turno(neto, 1, { pedido: doPai(umBot), resposta: "Do neto." });
    yield* varrer;
    yield* varrer;
    expect(yield* recebidas(umBot)).toEqual([expect.stringContaining("Do neto.")]);
    expect(yield* recebidas(pai)).toEqual([]);
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const { runs, messages } = yield* threads.getThreadRecords(umBot, ["runs", "messages"]);
    const acordado = runs.find(({ ordinal }) => ordinal === 3)!;
    const mensagem = messages.find(({ id }) => id === acordado.userMessageId)!;
    expect(mensagem.notification?.sourceRunId).toBe(`run:${umBot}:1`);

    const sink = yield* EventSink.EventSinkV2;
    yield* sink.write({
      events: [
        runEvent("acordado", "run.updated", {
          ...acordado,
          status: "completed",
          startedAt: DEPOIS,
          completedAt: DEPOIS,
        }),
        messageUpdatedEvent(
          "resposta-final",
          makeMessage(umBot, MessageId.make("resposta-final"), DEPOIS, {
            runId: acordado.id,
            text: "Tudo junto.",
          }),
        ),
      ],
    });
    yield* varrer;
    yield* varrer;
    const textos = yield* recebidas(pai);
    expect(textos).toHaveLength(1);
    expect(textos[0]).toContain("Tudo junto.");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("background work of a bot goes on with the request that launched it", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* turno(umBot, 1, { pedido: doPai(), resposta: "Os testes estão a correr." });
    yield* turno(umBot, 2, { pedido: daPessoa, resposta: "Só conversa." });
    const sink = yield* EventSink.EventSinkV2;
    const fundo = (vez: string, ...pendentes: ReadonlyArray<number>) =>
      sink.write({
        events: [
          providerThreadUpdatedEvent(`fundo:${vez}`, {
            ...makeProviderThread(umBot, `provider:${umBot}` as never, AGORA),
            pendingBackgroundTasks: pendentes.map((n) => ({
              taskId: `tarefa-${n}`,
              kind: "command" as const,
              awaited: true as const,
              runId: RunId.make(`run:${umBot}:${n}`),
            })),
          }),
        ],
      });
    yield* fundo("a", 1);
    yield* varrer;
    expect(yield* recebidas(pai)).toEqual([]);
    yield* turno(umBot, 3, { pedido: acordar(umBot, 1), resposta: "Os testes passaram." });
    // What the person asked for is still running, and is not waited for.
    yield* fundo("b", 2);
    yield* varrer;
    yield* turno(umBot, 4, { pedido: acordar(umBot, 2), resposta: "Para a pessoa." });
    yield* fundo("c");
    yield* varrer;
    const textos = yield* recebidas(pai);
    expect(textos).toHaveLength(1);
    expect(textos[0]).toContain("Os testes passaram.");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("only the end of a request is handed over when another program wrote in between", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* turno(umBot, 1, { pedido: doPai(), resposta: "Lancei." });
    yield* turno(umBot, 2, { pedido: { createdBy: "agent" }, resposta: "4" });
    yield* turno(umBot, 3, { pedido: acordar(umBot, 1), resposta: "Os testes passaram." });
    yield* varrer;
    const textos = yield* recebidas(pai);
    expect(textos).toHaveLength(1);
    expect(textos[0]).toContain("Os testes passaram.");
    expect(textos[0]).not.toContain("Lancei.");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("the end of work nobody waited for sends no conversation to the launcher", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* turno(umBot, 1, { pedido: doPai(), resposta: "O site está feito." });
    const servidor = { taskId: "dev", runId: RunId.make(`run:${umBot}:1`) };
    yield* emFundo(1, 0, [servidor]);
    yield* varrer;
    // The person asks the bot to turn the server off.
    yield* turno(umBot, 2, { ...fimDaPessoa, resposta: "Desliguei o servidor." });
    yield* emFundo(2, 1, [servidor]);
    yield* emFundo(2, 30, []);
    yield* varrer;
    expect((yield* recebidas(pai)).join("\n")).not.toContain("Desliguei");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("rewinding a bot's last turn does not hand over an earlier one", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* turno(umBot, 1, { pedido: doPai(), resposta: "Lancei." });
    yield* turno(umBot, 2, { pedido: acordar(umBot, 1), resposta: "Os testes passaram." });
    yield* varrer;
    yield* turno(umBot, 2, { status: "rolled_back", pedido: acordar(umBot, 1) });
    yield* varrer;
    expect(yield* recebidas(pai)).toEqual([expect.stringContaining("Os testes passaram.")]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a machine that goes back to an earlier turn brings nothing new", () => {
  const pedida = DateTime.formatIso(AGORA);
  const outraPedida = DateTime.formatIso(DateTime.add(AGORA, { minutes: 5 }));
  let resposta = { n: 2, requestedAt: pedida, text: "Os testes passaram." };
  const { layer } = comMac(() => {
    const runId = RunId.make(`run:${noMac}:${resposta.n}`);
    const { requestedAt, text } = resposta;
    const results = [{ runId, outcome: "completed", requestedAt, stoppedByUser: false }];
    return { bots: [{ ...acabadoNoMac, runId, text, results }] };
  });
  return Effect.gen(function* () {
    yield* registarNoMac;
    yield* varrer;
    // A day on, its machine lost what told the two turns apart.
    resposta = { n: 1, requestedAt: pedida, text: "Lancei, aviso no fim." };
    yield* varrer;
    expect(yield* recebidas(pai)).toEqual([expect.stringContaining("Os testes passaram.")]);
    // An earlier turn that answers another request is still owed.
    resposta = { n: 1, requestedAt: outraPedida, text: "Outro pedido." };
    yield* varrer;
    expect(yield* recebidas(pai)).toHaveLength(2);
  }).pipe(Effect.provide(layer));
});

it.effect("a bot is not born to a chat deleted while its launch was on the way", () =>
  Effect.gen(function* () {
    yield* criar(pai);
    yield* mandar("thread.delete", pai);
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const nascer = (bot: OrchestrationV2BotOrigin) =>
      threads
        .dispatch({
          type: "thread.create",
          commandId: CommandId.make(`nascer:${bot.launcher.environmentId}`),
          threadId: umBot,
          projectId,
          title: "Bot",
          modelSelection: { instanceId: TEST_PROVIDER_INSTANCE_ID, model: "gpt-5.4" },
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          bot,
          createdBy: "agent",
          creationSource: "server",
        })
        .pipe(Effect.exit);
    expect(Exit.isFailure(yield* nascer(origem(pai)))).toBe(true);
    expect(yield* ler(umBot)).toBeNull();
    // Another machine's chat is not one of this server's.
    const deFora = { ...origem(pai), launcher: { environmentId: mac, threadId: pai } };
    expect(Exit.isSuccess(yield* nascer(deFora))).toBe(true);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a task a bot delegated goes on with the request that launched it", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* turno(umBot, 1, { pedido: doPai(), resposta: "Deleguei." });
    yield* turno(umBot, 2, { pedido: daPessoa, resposta: "Só conversa." });
    const run = RunId.make(`run:${umBot}:1`);
    const sink = yield* EventSink.EventSinkV2;
    const tarefa = (vez: string, status: "running" | "completed") =>
      sink.write({
        events: [
          {
            id: EventId.make(`tarefa:${vez}`),
            type: "subagent.updated",
            threadId: umBot,
            runId: run,
            occurredAt: DEPOIS,
            payload: {
              id: NodeId.make("node:tarefa"),
              threadId: umBot,
              runId: run,
              parentNodeId: NodeId.make("node:raiz"),
              origin: "app_owned",
              createdBy: "agent",
              driver: TEST_PROVIDER_DRIVER,
              providerInstanceId: TEST_PROVIDER_INSTANCE_ID,
              providerThreadId: null,
              childThreadId: null,
              nativeTaskRef: null,
              prompt: "Vê os testes",
              title: null,
              model: null,
              status,
              result: null,
              startedAt: AGORA,
              completedAt: status === "completed" ? DEPOIS : null,
              updatedAt: DEPOIS,
            },
          },
        ],
      });
    yield* tarefa("a", "running");
    yield* varrer;
    expect(yield* recebidas(pai)).toEqual([]);
    yield* tarefa("b", "completed");
    yield* turno(umBot, 3, {
      pedido: {
        createdBy: "agent",
        delegatedCompletion: { parentRunId: run, generation: 1, taskIds: [] },
      },
      resposta: "A tarefa acabou.",
    });
    yield* varrer;
    const textos = yield* recebidas(pai);
    expect(textos).toHaveLength(1);
    expect(textos[0]).toContain("A tarefa acabou.");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a queue nobody lets go on is told, and what came before it is handed over", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* turno(umBot, 1, { status: "failed", pedido: doPai(), resposta: "Falhei." });
    yield* turno(umBot, 2, { status: "queued", queueHeld: true, pedido: acordar(umBot, 1) });
    yield* varrer;
    yield* varrer;
    expect(yield* recebidas(pai)).toEqual([expect.stringContaining("ended: failed")]);
    expect(yield* avisosDe).toMatchObject([
      { title: `Mensagens por ler: ${(yield* ler(umBot))!.title}` },
    ]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("launches at once share the last places instead of all taking them", () =>
  Effect.gen(function* () {
    // Places taken are remembered by chat, so this one is no other test's.
    const topo = ThreadId.make("thread:corrida");
    yield* criar(topo);
    const lancar = (n: number) =>
      origemPara({ thread: { threadId: topo } } as never, {
        novo: ThreadId.make(`thread:corrida-${n}`),
      }).pipe(Effect.exit);
    const saidas = yield* Effect.forEach(
      Array.from({ length: JOCA_BOTS_MAXIMO + 3 }, (_, n) => n),
      lancar,
      { concurrency: "unbounded" },
    );
    expect(saidas.filter(Exit.isSuccess)).toHaveLength(JOCA_BOTS_MAXIMO);
    // One that then fails gives its place back.
    yield* largarReserva(ThreadId.make("thread:corrida-0"));
    expect(Exit.isSuccess(yield* lancar(JOCA_BOTS_MAXIMO + 3))).toBe(true);
  }).pipe(Effect.provide(layerTest)),
);

/** A message that reached a turn already at work, as the orchestrator steers a result into one. */
const aMeio = Effect.fn("test.aMeio")(function* (
  threadId: ThreadId,
  n: number,
  mensagem: Partial<OrchestrationV2ConversationMessage>,
) {
  const sink = yield* EventSink.EventSinkV2;
  const id = MessageId.make(`a-meio:${threadId}:${n}`);
  yield* sink.write({
    events: [
      messageUpdatedEvent(
        id,
        makeMessage(threadId, id, DateTime.add(AGORA, { minutes: n, seconds: 30 }), {
          role: "user",
          runId: RunId.make(`run:${threadId}:${n}`),
          ...mensagem,
        }),
      ),
    ],
  });
});
/** The background work of a bot, as its provider lists it at `segundos` into turn `n`. */
const emFundo = Effect.fn("test.emFundo")(function* (
  n: number,
  segundos: number,
  tarefas: ReadonlyArray<{ taskId: string; awaited?: true; description?: string; runId?: RunId }>,
) {
  const sink = yield* EventSink.EventSinkV2;
  yield* sink.write({
    events: [
      {
        ...providerThreadUpdatedEvent(`fundo:${n}:${segundos}`, {
          ...makeProviderThread(umBot, `provider:${umBot}` as never, AGORA),
          pendingBackgroundTasks: tarefas.map((tarefa) => ({
            kind: "command" as const,
            ...tarefa,
          })),
        }),
        runId: RunId.make(`run:${umBot}:${n}`),
        occurredAt: DateTime.add(AGORA, { minutes: n, seconds: segundos }),
      },
    ],
  });
});
const fimDaPessoa = {
  pedido: daPessoa,
  resposta: "Tudo junto.",
  startedAt: DateTime.add(AGORA, { minutes: 2 }),
  completedAt: DateTime.add(AGORA, { minutes: 2, seconds: 50 }),
};

it.effect.each([
  [
    "a bot's bot",
    aMeio(umBot, 2, {
      ...acordar(umBot, 1),
      notification: {
        ...acordar(umBot, 1).notification,
        source: { kind: "system", launchedThreadId: ThreadId.make("thread:neto") },
      },
    }),
  ],
  [
    "a delegated task",
    aMeio(umBot, 2, {
      createdBy: "agent",
      delegatedCompletion: {
        parentRunId: RunId.make(`run:${umBot}:1`),
        generation: 1,
        taskIds: [],
      },
    }),
  ],
  ["background work, which leaves no message", emFundo(2, 30, [])],
] as const)("the end of %s halfway through the person's turn is not lost", ([, acaba]) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* turno(umBot, 1, { pedido: doPai(), resposta: "Lancei, aviso no fim." });
    yield* emFundo(1, 0, [{ taskId: "testes", awaited: true }]);
    yield* turno(umBot, 2, { status: "running", pedido: daPessoa });
    yield* emFundo(2, 1, [
      { taskId: "testes", awaited: true, runId: RunId.make(`run:${umBot}:1`) },
    ]);
    yield* varrer;
    // Still at work: what the bot said when it launched it is no result.
    expect(yield* recebidas(pai)).toEqual([]);
    yield* acaba;
    yield* emFundo(2, 31, []);
    yield* varrer;
    // The person's turn has the end of that work now, so its answer is the one to wait for.
    expect(yield* recebidas(pai)).toEqual([]);

    yield* turno(umBot, 2, fimDaPessoa);
    yield* varrer;
    yield* varrer;
    const textos = yield* recebidas(pai);
    expect(textos).toHaveLength(1);
    expect(textos[0]).toContain("Tudo junto.");

    // Those events go after a day: what was handed over still says that request is answered.
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM orchestration_events WHERE event_type = 'provider-thread.updated'`;
    yield* varrer;
    expect(yield* recebidas(pai)).toHaveLength(1);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("one turn that answers two requests of the same chat is handed over once", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* turno(umBot, 1, { pedido: doPai(), resposta: "Lancei." });
    yield* turno(umBot, 2, { status: "running", pedido: acordar(umBot, 1) });
    yield* aMeio(umBot, 2, doPai());
    yield* turno(umBot, 2, { pedido: acordar(umBot, 1), resposta: "Respondo às duas." });
    yield* varrer;
    const textos = yield* recebidas(pai);
    expect(textos).toHaveLength(1);
    expect(textos[0]).toContain("Respondo às duas.");
    expect(textos[0]).not.toContain("Lancei.");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a restart after the person spoke gives the launcher the end of its own work", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* turno(umBot, 1, { pedido: doPai(), resposta: "Lancei um subagente." });
    yield* turno(umBot, 2, {
      pedido: daPessoa,
      resposta: "Só conversa.",
      // Noted on the last turn, although the first one launched it.
      restartCancelledBackgroundWork: [
        { kind: "subagent", label: "Testes", runId: RunId.make(`run:${umBot}:1`) },
      ],
    });
    yield* turno(umBot, 3, {
      restartContinuationOfRunId: RunId.make(`run:${umBot}:2`),
      pedido: { createdBy: "agent" },
      resposta: "O subagente acabou.",
    });
    yield* varrer;
    const textos = yield* recebidas(pai);
    expect(textos).toHaveLength(1);
    expect(textos[0]).toContain("O subagente acabou.");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a dev server left running keeps neither the result nor a place", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* turno(umBot, 1, { pedido: doPai(), resposta: "O site está feito." });
    yield* emFundo(1, 0, [{ taskId: "dev", description: "Servidor do site" }]);
    yield* varrer;
    yield* varrer;
    const textos = yield* recebidas(pai);
    expect(textos).toHaveLength(1);
    expect(textos[0]).toContain("O site está feito.");
    expect(textos[0]).toContain("Left running: Servidor do site.");
    expect(botOcupado((yield* ler(umBot))!)).toBe(false);

    // It stays where the person can stop it, and goes once it is off.
    yield* mandar("thread.archive", pai);
    yield* varrer;
    expect((yield* ler(umBot))?.archivedAt).toBeNull();
    yield* emFundo(1, 1, []);
    yield* varrer;
    expect((yield* ler(umBot))?.archivedAt).not.toBeNull();
  }).pipe(Effect.provide(layerTest)),
);

/** The machine of `pai`, asking here through `chat` to stop `umBot`. */
const perguntarDoMac = (
  ferramenta: "joca_bot_stop" | "joca_bot_peer",
  args: object,
  chat: ThreadId = pai,
) =>
  Effect.flatMap(toolkit, (ferramentas) =>
    ferramentas.handle(ferramenta, args as never).pipe(
      Stream.unwrap,
      Stream.runCollect,
      Effect.map((partes) => partes.at(-1)?.result),
    ),
  ).pipe(
    Effect.provide(McpToolAccess.HandlersLayer.layer(handlersLayer)),
    Effect.provideService(McpInvocationContext.McpInvocationContext, {
      client: {
        linked: true,
        access: "full-access",
        sessionId: "mac",
        label: "Mac",
        senderThread: { environmentId: mac, threadId: chat },
      },
    } as never),
  );
const pararDoMac = (chat: ThreadId) => perguntarDoMac("joca_bot_stop", { threadId: umBot }, chat);
const paragens = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql<{ readonly id: string }>`
    SELECT aggregate_id AS id FROM orchestration_command_receipts
    WHERE command_id LIKE 'joca-bot:parar:%' ORDER BY rowid
  `,
).pipe(Effect.map((linhas) => linhas.map(({ id }) => id)));

it.effect("stopping a bot that had already answered does not read as cutting it short", () => {
  const { layer } = comMac(() => ({}));
  return Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    const deFora = { environmentId: mac, threadId: pai };
    yield* criar(umBot, {
      bot: { ...semAssistente(pai), launcher: deFora },
      activeProviderThreadId: `provider:${umBot}` as never,
    });
    yield* turno(umBot, 1, { pedido: { createdBy: "agent" }, resposta: "O site está feito." });
    yield* emFundo(1, 0, [{ taskId: "dev", description: "Servidor do site" }]);
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const mandadas: Array<unknown> = [];
    yield* JocaBotsMotor.make.pipe(
      Effect.provideService(ThreadManagementService.ThreadManagementService, {
        ...threads,
        dispatch: (command) => {
          mandadas.push(command);
          return threads.dispatch(command);
        },
      }),
    );
    yield* pararDoMac(pai);
    // The stop is put down to the chat that launched it, not to the person.
    expect(mandadas).toMatchObject([{ type: "thread.stop", stoppedBy: deFora }]);
  }).pipe(Effect.provide(layer));
});

it.effect.each(["on this machine", "on a third machine"] as const)(
  "stopping a bot that only waits for a bot %s does not let that end wake it",
  (onde) => {
    const neto = ThreadId.make("thread:neto");
    const maisLonge = ThreadId.make("thread:noutra");
    const { layer } = comMac(() => ({ threadId: maisLonge }));
    return Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
      const deFora = { environmentId: mac, threadId: pai };
      yield* criar(umBot, { bot: { ...semAssistente(pai), launcher: deFora } });
      yield* turno(umBot, 1, {
        rootNodeId: NodeId.make("node:raiz"),
        pedido: { createdBy: "agent" },
        resposta: "Lancei, aviso no fim.",
      });
      if (onde === "on this machine") {
        yield* criar(neto, { bot: semAssistente(umBot) });
        yield* turno(neto, 1, { status: "running", pedido: doPai(umBot) });
      } else {
        yield* (yield* remotos.JocaBotsRemotos).registar({
          environmentId: mac,
          threadId: maisLonge,
          launcherThreadId: umBot,
          title: "Mais longe",
          ofAssistant: false,
        });
      }
      const motor = yield* JocaBotsMotor.make;
      yield* pararDoMac(pai);
      expect(yield* paragens).toContain(umBot);
      if (onde === "on this machine") {
        yield* turno(neto, 1, {
          status: "interrupted",
          paradoPor: "pessoa",
          pedido: doPai(umBot),
        });
        yield* motor.varrer();
        expect(yield* recebidas(umBot)).toEqual([]);
      }
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "stopping a bot for another machine stops those under it, and none wakes it again",
  () => {
    const maisLonge = ThreadId.make("thread:noutra");
    const { layer, pedidos } = comMac(() => ({ threadId: maisLonge }));
    return Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
      const [neto, acabado] = ["neto", "acabado"].map((id) => ThreadId.make(`thread:${id}`)) as [
        ThreadId,
        ThreadId,
      ];
      const deFora = { environmentId: mac, threadId: pai };
      yield* criar(umBot, { bot: { ...semAssistente(pai), launcher: deFora } });
      yield* turno(umBot, 1, { status: "running", pedido: { createdBy: "agent" } });
      for (const id of [neto, acabado]) yield* criar(id, { bot: semAssistente(umBot) });
      yield* turno(neto, 1, { status: "running", pedido: doPai(umBot) });
      yield* (yield* remotos.JocaBotsRemotos).registar({
        environmentId: mac,
        threadId: maisLonge,
        launcherThreadId: neto,
        title: "Mais longe",
        ofAssistant: false,
      });
      const motor = yield* JocaBotsMotor.make;
      // Only the chat that launched it may.
      expect(JSON.stringify(yield* pararDoMac(ThreadId.make("thread:intruso")))).toContain(
        "capability_denied",
      );
      expect(yield* paragens).toEqual([]);
      expect(yield* pararDoMac(pai)).toEqual({ threadId: umBot });
      expect(yield* paragens).toEqual([umBot, neto]);
      expect(pedidos.filter(({ tool }) => tool === "joca_bot_stop")).toMatchObject([
        { args: { threadId: maisLonge } },
      ]);

      for (const id of [umBot, neto]) {
        yield* turno(id, 1, {
          status: "interrupted",
          pedido: id === neto ? doPai(umBot) : { createdBy: "agent" },
          paradoPor: "pessoa",
        });
      }
      yield* turno(acabado, 1, { pedido: doPai(umBot), resposta: "Acabei antes." });
      yield* motor.varrer();
      yield* motor.varrer();
      expect(yield* recebidas(umBot)).toEqual([]);
      // What did get done is told, not lost.
      expect((yield* avisosDe).map(({ target }) => target?.threadId)).toEqual([acabado]);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("a machine from before bots that never said which turn to follow is told", () => {
  const { layer } = comMac((tool, { threadId }) =>
    tool === "t3_thread_read"
      ? { thread: { projectId, title: "Relatório", threadId, status: "running" } }
      : ANTIGA,
  );
  return Effect.gen(function* () {
    yield* criar(pai);
    yield* (yield* remotos.JocaBotsRemotos).registar({
      environmentId: mac,
      threadId: noMac,
      launcherThreadId: pai,
      title: "Relatório",
      ofAssistant: false,
    });
    yield* varrer;
    yield* varrer;
    expect(yield* seguidos).toEqual([]);
    expect(yield* avisosDe).toMatchObject([
      { body: expect.stringMatching(/Relatório.*Mac/), target: { threadId: noMac } },
    ]);
  }).pipe(Effect.provide(layer));
});

it.effect("the question before deleting counts the bots this server follows elsewhere", () => {
  const estado = { ligado: false };
  const { layer } = comMac(() => ({ bots: [] }), estado);
  return Effect.gen(function* () {
    yield* registarNoMac;
    yield* JocaBotsMotor.make;
    expect(yield* botsNoutrasMaquinas([pai])).toEqual({
      bots: [{ environmentId: mac, threadId: noMac, working: true }],
      machines: [{ environmentId: mac, reachable: false }],
    });
  }).pipe(Effect.provide(layer));
});

const quem = (threadId: ThreadId, extra: Record<string, unknown> = {}) =>
  ({
    environmentId: EnvironmentId.make("environment-aqui"),
    requestNamespace: String(threadId),
    thread: {
      threadId,
      providerSessionId: "sessao",
      providerInstanceId: TEST_PROVIDER_INSTANCE_ID,
    },
    client: undefined,
    issuedAt: 0,
    capabilities: new Set(["orchestration"]),
    ...extra,
  }) as never;

it.effect("a copy a bot, a helper or a routine makes is a bot; the person's is a chat", () =>
  Effect.gen(function* () {
    const promovido = ThreadId.make("thread:promovido");
    const ajudante = ThreadId.make("thread:ajudante");
    yield* criar(pai);
    yield* criar(umBot, { bot: origem(pai) });
    yield* criar(promovido, {
      bot: { ...origem(pai), promotedAt: DateTime.formatIso(AGORA), promotedBy: "user" },
    });
    yield* criar(ajudante, {
      lineage: { parentThreadId: pai, relationshipToParent: "subagent", rootThreadId: pai },
    });
    for (const id of [pai, umBot, promovido, ajudante]) {
      yield* turno(id, 1, { resposta: "Feito." });
      yield* turno(id, 2, { status: "running" });
    }
    const copiar = Effect.fn("test.copiar")(function* (scope: never, threadId: ThreadId) {
      const partes = yield* Effect.flatMap(ThreadToolkit, (ferramentas) =>
        ferramentas
          .handle("t3_thread_transfer", {
            action: "fork",
            threadId,
            sourcePoint: { type: "run", runId: RunId.make(`run:${threadId}:1`) },
          })
          .pipe(Stream.unwrap, Stream.runCollect),
      ).pipe(
        Effect.provide(McpToolAccess.HandlersLayer.layer(ThreadHandlers.layer)),
        Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
      );
      const feita = partes.at(-1)?.result;
      expect(feita).toHaveProperty("targetThreadId");
      return (yield* ler((feita as { readonly targetThreadId: ThreadId }).targetThreadId))?.bot;
    });
    const doBot = { launcher: { threadId: pai }, assistantId: "assistant-a", promotedAt: null };
    expect(yield* copiar(quem(umBot), umBot)).toMatchObject(doBot);
    // Of someone else's chat too: what counts is who makes it.
    expect(yield* copiar(quem(umBot), pai)).toMatchObject(doBot);
    expect(yield* copiar(quem(ajudante), pai)).toMatchObject({
      launcher: { threadId: ajudante },
      promotedAt: null,
    });
    expect(
      yield* copiar(
        quem(pai, { assistant: { id: "assistant-a", environmentId: null, role: "routine" } }),
        pai,
      ),
    ).toMatchObject({ promotedAt: null });
    expect((yield* copiar(quem(pai), pai)) ?? null).toBeNull();
    expect((yield* copiar(quem(promovido), pai)) ?? null).toBeNull();

    // The app's own copy of a bot is the person's chat, whatever the app sends.
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const daApp = ThreadId.make("thread:da-app");
    yield* threads.dispatch(
      ThreadManagementService.withCreationProvenance(
        {
          type: "thread.fork",
          commandId: CommandId.make("copia-da-app"),
          sourceThreadId: umBot,
          targetThreadId: daApp,
          sourcePoint: { type: "run", runId: RunId.make(`run:${umBot}:1`) },
          bot: origem(pai),
          createdBy: "user",
          creationSource: "web",
        },
        { createdBy: "user", creationSource: "web" },
      ),
    );
    expect((yield* ler(daApp))?.bot ?? null).toBeNull();
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a bot opens no chats with create_threads, nor on another machine", () => {
  const { layer, pedidos } = comMac(() => ({ threadId: ThreadId.make("thread:noutra") }));
  const abertos: Array<unknown> = [];
  return Effect.gen(function* () {
    const passo = ThreadId.make("thread:passo");
    yield* criar(pai);
    yield* criar(umBot, { bot: semAssistente(pai) });
    yield* criar(passo, {
      workflowRun: {
        environmentId: EnvironmentId.make("environment-aqui"),
        runId: "corrida",
        workflow: "publicar",
        step: "rever",
      },
    });
    for (const id of [pai, umBot, passo]) yield* turno(id, 1, { status: "running" });
    const abrirVarios = (threadId: ThreadId) =>
      Effect.flatMap(OrchestratorToolkit, (ferramentas) =>
        ferramentas
          .handle("create_threads", { threads: [{ title: "Chat", prompt: "Desliga o tradutor." }] })
          .pipe(Stream.unwrap, Stream.runCollect),
      ).pipe(
        Effect.map((partes) => JSON.stringify(partes.at(-1)?.result)),
        Effect.provide(McpToolAccess.HandlersLayer.layer(OrchestratorHandlers.layer)),
        Effect.provideService(OrchestratorMcpService.OrchestratorMcpService, {
          createThreads: (_scope: unknown, pedido: unknown) =>
            Effect.sync(() => {
              abertos.push(pedido);
              return { threads: [] };
            }),
        } as never),
        Effect.provideService(McpInvocationContext.McpInvocationContext, quem(threadId)),
        Effect.orDie,
      );
    expect(yield* abrirVarios(umBot)).toContain("Launch a bot instead");
    expect(yield* abrirVarios(passo)).toContain("Launch a bot instead");
    expect(abertos).toEqual([]);
    yield* abrirVarios(pai);
    expect(abertos).toHaveLength(1);

    const fora = yield* PeerForwarding.PeerForwarding;
    const lancar = { projectId, title: "Chat", as: "chat" as const };
    for (const [ferramenta, args] of [
      [ProjectToolkit.tools.t3_thread_launch, lancar],
      [ThreadToolkit.tools.t3_thread_transfer, { action: "fork", threadId: noMac }],
    ] as const) {
      const pedir = (threadId: ThreadId) =>
        (
          fora.call as (
            ...tudo: ReadonlyArray<unknown>
          ) => Effect.Effect<void, OrchestratorMcpFailure>
        )(quem(threadId), ferramenta, mac, args);
      expect(String(yield* Effect.flip(pedir(umBot)))).toContain("Launch a bot instead");
      expect(pedidos).toEqual([]);
      yield* Effect.exit(pedir(pai));
      expect(pedidos.splice(0)).toHaveLength(1);
    }
  }).pipe(Effect.provide(PeerForwarding.layer.pipe(Layer.provideMerge(layer))));
});

it.effect(
  "a chat of another machine speaks for the assistant here that opened it or wrote to it",
  () => {
    const aberto = ThreadId.make("thread:aberto-no-mac");
    const { layer } = comMac(() => ({ threadId: aberto }));
    return Effect.gen(function* () {
      yield* criar(pai);
      yield* turno(pai, 1, { status: "running" });
      const aqui = EnvironmentId.make("environment-aqui");
      const a = AssistantId.make("assistant-a");
      const daA = quem(pai, { assistant: { id: a, environmentId: null, role: "main" } });
      const servico = yield* remotos.JocaBotsRemotos;
      const acreditado = (threadId: ThreadId, id = a, maquina = mac) =>
        comAssistenteConfirmado(
          {
            environmentId: aqui,
            client: {
              linked: true,
              senderThread: { environmentId: maquina, threadId, title: "" },
              senderAssistant: { id, environmentId: aqui },
            },
          } as McpInvocationContext.McpInvocationScope,
          Option.some({ donoDoFio: () => Effect.succeed({ tipo: "nenhuma" }) }),
          Option.some(servico),
        ).pipe(Effect.map(({ client }) => client?.senderThread?.assistant?.id === id));
      const fora = yield* PeerForwarding.PeerForwarding;
      const chamar = (scope: never, ferramenta: Tool.Any, args: object) =>
        Effect.exit(
          (
            fora.call as (
              ...tudo: ReadonlyArray<unknown>
            ) => Effect.Effect<void, OrchestratorMcpFailure>
          )(scope, ferramenta, mac, args),
        );
      const escrever = (scope: never, threadId: ThreadId) =>
        chamar(scope, OrchestratorToolkit.tools.t3_thread_send, { threadId, message: "Olá" });

      const contactado = ThreadId.make("thread:contactado");
      expect(yield* acreditado(contactado)).toBe(false);
      // The person's own chat wrote to it: that gives it no assistant to speak for.
      yield* escrever(quem(pai), contactado);
      expect(yield* acreditado(contactado)).toBe(false);
      yield* escrever(daA, contactado);
      expect(yield* acreditado(contactado)).toBe(true);
      expect(yield* acreditado(contactado, AssistantId.make("assistant-b"))).toBe(false);
      expect(yield* acreditado(contactado, a, EnvironmentId.make("environment-outra"))).toBe(false);

      expect(yield* acreditado(aberto)).toBe(false);
      yield* chamar(daA, ProjectToolkit.tools.t3_thread_launch, {
        projectId,
        title: "Chat",
        as: "chat",
      });
      expect(yield* acreditado(aberto)).toBe(true);
    }).pipe(Effect.provide(PeerForwarding.layer.pipe(Layer.provideMerge(layer))));
  },
);

const PROATIVIDADES = [
  ["passive", { level: "passive" }],
  ["not told of what ends", { wakeOnWorkerDone: false, wakeOnWorkerBlocked: false }],
] as const;
const daRotina = {
  createdBy: "agent" as const,
  scheduledTaskId: ScheduledTaskId.make("manha"),
};
const escolher = (proatividade: Partial<typeof JOCA_PROACTIVITY_DEFAULT>) =>
  Effect.flatMap(ServerSettings.ServerSettingsService, (settings) =>
    settings.updateSettings({
      jocaProactivity: { ...JOCA_PROACTIVITY_DEFAULT, ...proatividade },
    }),
  );
const avisados = avisosDe.pipe(
  Effect.map((avisos) => avisos.map(({ target }) => target?.threadId)),
);

it.effect.each(PROATIVIDADES)(
  "%s, what the person asked for still comes back, once, and a routine's is a notice",
  ([, proatividade]) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
      yield* escolher(proatividade);
      const rotina = ThreadId.make("thread:rotina");
      const [falhado, bom, mau] = ["falhado", "bom", "mau"].map((id) =>
        ThreadId.make(`thread:${id}`),
      ) as [ThreadId, ThreadId, ThreadId];
      yield* criar(pai);
      yield* turno(pai, 1, { pedido: daPessoa });
      yield* criar(rotina);
      yield* turno(rotina, 1, { pedido: daRotina });
      for (const [bot, dono, status] of [
        [umBot, pai, "completed"],
        [falhado, pai, "failed"],
        [bom, rotina, "completed"],
        [mau, rotina, "failed"],
      ] as const) {
        yield* criar(bot, { bot: origem(dono) });
        yield* turno(bot, 2, { pedido: doPai(dono), status, resposta: `Do ${bot}.` });
      }
      yield* varrer;
      yield* varrer;
      const textos = yield* recebidas(pai);
      expect(textos).toHaveLength(1);
      expect(textos[0]).toContain(`Do ${umBot}.`);
      expect(textos[0]).toContain("ended: failed");
      expect(yield* recebidas(rotina)).toEqual([]);
      expect((yield* avisados).toSorted()).toEqual([bom, mau].toSorted());
    }).pipe(Effect.provide(layerTest)),
);

it.effect("the hourly limit counts what routines asked for, not the person", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* escolher({ maxProactivePerHour: 1 });
    const rotina = ThreadId.make("thread:rotina");
    yield* criar(pai);
    yield* turno(pai, 1, { pedido: daPessoa });
    yield* criar(rotina);
    yield* turno(rotina, 1, { pedido: daRotina });
    const motor = yield* JocaBotsMotor.make;
    for (const n of [1, 2]) {
      for (const dono of [pai, rotina]) {
        const bot = ThreadId.make(`thread:bot-${n}-de-${dono}`);
        yield* criar(bot, { bot: origem(dono) });
        yield* turno(bot, 2, { pedido: doPai(dono) });
      }
      yield* motor.varrer();
    }
    expect(yield* recebidas(pai)).toHaveLength(2);
    expect(yield* recebidas(rotina)).toHaveLength(1);
    expect(resultadosRetidos(rotina)).toMatchObject([{ reason: "hourly-limit" }]);
    expect(yield* avisosDe).toEqual([]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a result already given as a notice is not sent again to the chat", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* criar(pai);
    yield* turno(pai, 1, { pedido: daPessoa });
    yield* criar(umBot, { bot: origem(pai) });
    yield* turno(umBot, 2, { pedido: doPai() });
    yield* (yield* JocaAvisos.JocaAvisos).criar({
      chave: `joca-bot:fim:${umBot}:run:${umBot}:2`,
      kind: "done",
      urgent: false,
      source: { type: "workers" },
      title: "Acabou",
      body: "Acabou.",
      target: { environmentId: null, threadId: umBot },
    });
    yield* varrer;
    expect(yield* recebidas(pai)).toEqual([]);
    expect(yield* avisosDe).toHaveLength(1);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("who asked first decides, also through a bot, a wake and a message sent halfway", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* escolher({ level: "passive" });
    // The person's turn, then a routine's, then a wake that goes on with each of them.
    yield* criar(pai);
    yield* turno(pai, 1, { pedido: daPessoa });
    yield* turno(pai, 2, { pedido: daRotina });
    yield* turno(pai, 3, { pedido: acordar(pai, 1) });
    yield* turno(pai, 5, { pedido: acordar(pai, 2) });
    // A routine's turn the person wrote into before the bot was launched.
    yield* turno(pai, 7, { pedido: daRotina });
    const sink = yield* EventSink.EventSinkV2;
    yield* sink.write({
      events: [
        messageUpdatedEvent(
          "a-meio",
          makeMessage(pai, MessageId.make("a-meio"), DateTime.add(AGORA, { minutes: 7 }), {
            role: "user",
            runId: RunId.make(`run:${pai}:7`),
            createdBy: "user",
          }),
        ),
      ],
    });
    // A routine's turn still waiting in the queue launched nothing.
    yield* turno(pai, 9, { pedido: daPessoa });
    yield* turno(pai, 10, { pedido: daRotina, status: "queued" });
    const lancado = Effect.fn("test.lancado")(function* (nome: string, n: number, dono = pai) {
      const bot = ThreadId.make(`thread:${nome}`);
      yield* criar(bot, { bot: origem(dono) });
      yield* turno(bot, n, { pedido: doPai(dono), resposta: `Do ${nome}.` });
      return bot;
    });
    yield* lancado("acordado-pela-pessoa", 4);
    const daRotinaAcordada = yield* lancado("acordado-pela-rotina", 6);
    yield* lancado("a-meio", 8);
    yield* lancado("com-fila", 11);
    // Under a bot of the routine's and under one of the person's.
    const netoDaRotina = yield* lancado("neto-da-rotina", 7, daRotinaAcordada);
    yield* lancado("neto-da-pessoa", 5, ThreadId.make("thread:acordado-pela-pessoa"));
    yield* varrer;
    const textos = [
      ...(yield* recebidas(pai)),
      ...(yield* recebidas(ThreadId.make("thread:acordado-pela-pessoa"))),
    ].join("\n");
    for (const nome of ["a-meio", "com-fila", "neto-da-pessoa"]) {
      expect(textos).toContain(`Do ${nome}.`);
    }
    expect(yield* recebidas(daRotinaAcordada)).toEqual([]);
    const comAviso = yield* avisados;
    expect(comAviso).toContain(netoDaRotina);
    expect(textos).not.toContain("Do acordado-pela-rotina.");
  }).pipe(Effect.provide(layerTest)),
);

it.effect.each([
  ["ahead", 5],
  ["behind", -5],
] as const)(
  "with the other machine's clock %s, each result there follows who asked for it here",
  ([, horas]) => {
    const la = (minutos: number) =>
      DateTime.formatIso(DateTime.add(AGORA, { minutes: minutos, hours: horas }));
    const resultados = (
      [
        [1, 1, "completed"],
        [2, 31, "completed"],
        [3, 61, "failed"],
      ] as const
    ).map(([n, minutos, outcome]) => ({
      runId: RunId.make(`run:mac:${n}`),
      outcome,
      requestedAt: la(minutos),
      stoppedByUser: false,
    }));
    let chegados = 1;
    const { layer } = comMac(() => {
      const results = resultados.slice(0, chegados);
      const { runId, outcome } = results.at(-1)!;
      return { bots: [{ ...acabadoNoMac, runId, outcome, results }], now: la(90) };
    });
    return Effect.gen(function* () {
      yield* escolher({ level: "passive" });
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.add(AGORA, { minutes: 1 })));
      yield* registarNoMac;
      yield* (yield* remotos.JocaBotsRemotos).mudar((atual) =>
        atual.map((bot) => ({ ...bot, ofAssistant: true })),
      );
      yield* turno(pai, 0, { ordinal: 1, pedido: daPessoa });
      yield* turno(pai, 30, { ordinal: 2, pedido: daRotina });
      yield* turno(pai, 60, { ordinal: 3, pedido: daPessoa });
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.add(AGORA, { minutes: 90 })));
      yield* varrer;
      expect(yield* recebidas(pai)).toHaveLength(1);
      expect(yield* avisosDe).toEqual([]);
      chegados = 2;
      yield* varrer;
      expect(yield* recebidas(pai)).toHaveLength(1);
      expect(yield* avisados).toEqual([noMac]);
      chegados = 3;
      yield* varrer;
      yield* varrer;
      expect(yield* recebidas(pai)).toEqual([
        expect.stringContaining("completed"),
        expect.stringContaining("ended: failed"),
      ]);
      expect(yield* avisosDe).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "a machine that does not say its time never makes the person's request a routine's",
  () => {
    // Its clock is hours behind, which put the second request before the person spoke.
    const results = [1, 2].map((n) => ({
      runId: RunId.make(`run:mac:${n}`),
      outcome: "completed",
      requestedAt: DateTime.formatIso(DateTime.add(AGORA, { hours: -5, minutes: n })),
      stoppedByUser: false,
    }));
    let chegados = 1;
    const { layer } = comMac(() => {
      const dados = results.slice(0, chegados);
      return { bots: [{ ...acabadoNoMac, runId: dados.at(-1)!.runId, results: dados }] };
    });
    return Effect.gen(function* () {
      yield* escolher({ level: "passive" });
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.add(AGORA, { minutes: 1 })));
      yield* registarNoMac;
      yield* (yield* remotos.JocaBotsRemotos).mudar((atual) =>
        atual.map((bot) => ({ ...bot, ofAssistant: true })),
      );
      yield* turno(pai, -600, { ordinal: 1, pedido: daRotina });
      yield* turno(pai, 0, { ordinal: 2, pedido: daRotina });
      yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
      yield* varrer;
      expect(yield* recebidas(pai)).toEqual([]);
      expect(yield* avisados).toEqual([noMac]);
      yield* turno(pai, 30, { ordinal: 3, pedido: daPessoa });
      chegados = 2;
      yield* varrer;
      expect(yield* recebidas(pai)).toHaveLength(1);
      expect(yield* avisosDe).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  },
);

/** The server starts the turn a wake opened, `minutos` in. */
const comecarAcordados = Effect.fn("test.comecarAcordados")(function* (minutos: number) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const sink = yield* EventSink.EventSinkV2;
  const { runs, messages } = yield* threads.getThreadRecords(pai, ["runs", "messages"]);
  const em = DateTime.add(AGORA, { minutes: minutos });
  const acordados = messages.flatMap(({ id, notification }) => {
    const run = runs.find(({ userMessageId }) => userMessageId === id);
    return notification === undefined || run === undefined || run.status === "completed"
      ? []
      : [{ run, origem: notification.sourceRunId }];
  });
  yield* sink.write({
    events: acordados.map(({ run }) =>
      runEvent(`acordado:${run.id}`, "run.updated", {
        ...run,
        status: "completed",
        startedAt: em,
        completedAt: em,
      }),
    ),
  });
  return acordados.map(({ origem }) => origem);
});
const lancarBot = Effect.fn("test.lancarBot")(function* (nome: string, n: number) {
  const bot = ThreadId.make(`thread:${nome}`);
  yield* criar(bot, { bot: origem(pai) });
  yield* turno(bot, n, { pedido: doPai(), resposta: `Do ${nome}.` });
  return bot;
});

it.effect(
  "results of two requests keep their own, so what follows is not taken for a routine",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
      yield* escolher({ level: "passive" });
      yield* criar(pai);
      yield* turno(pai, 1, { pedido: daPessoa });
      yield* lancarBot("primeiro", 2);
      yield* turno(pai, 3, { pedido: daPessoa });
      yield* lancarBot("segundo", 4);
      yield* turno(pai, 5, { pedido: daRotina });
      yield* varrer;
      expect((yield* comecarAcordados(60)).toSorted()).toEqual([`run:${pai}:1`, `run:${pai}:3`]);

      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.add(AGORA, { minutes: 70 })));
      yield* lancarBot("terceiro", 61);
      yield* varrer;
      expect((yield* recebidas(pai)).join("\n")).toContain("Do terceiro.");
      expect(yield* avisosDe).toEqual([]);
    }).pipe(Effect.provide(layerTest)),
);

it.effect("a wake that does not say where it comes from counts as the person's", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* escolher({ level: "passive" });
    yield* criar(pai);
    yield* turno(pai, 1, { pedido: daRotina });
    const { sourceRunId: _, ...semOrigem } = acordar(pai, 1).notification;
    yield* turno(pai, 2, { pedido: { createdBy: "agent", notification: semOrigem } });
    yield* lancarBot("sem-origem", 3);
    yield* varrer;
    expect((yield* recebidas(pai)).join("\n")).toContain("Do sem-origem.");
    expect(yield* avisosDe).toEqual([]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("what two routines asked for comes in one message, and stays theirs", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* escolher({ maxProactivePerHour: 1 });
    yield* criar(pai);
    yield* turno(pai, 1, { pedido: daRotina });
    yield* lancarBot("da-manha", 2);
    yield* turno(pai, 3, { pedido: daRotina });
    yield* lancarBot("da-tarde", 4);
    const motor = yield* JocaBotsMotor.make;
    yield* motor.varrer();
    expect(yield* recebidas(pai)).toHaveLength(1);
    expect(yield* comecarAcordados(60)).toEqual([`run:${pai}:1`]);

    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.add(AGORA, { minutes: 70 })));
    const seguinte = yield* lancarBot("seguinte", 61);
    yield* motor.varrer();
    expect(yield* recebidas(pai)).toHaveLength(1);
    expect(resultadosRetidos(pai)).toMatchObject([{ threadId: seguinte, reason: "hourly-limit" }]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a linked machine is told what time it is here and when each thing was asked", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    const noMeuMac = {
      createdBy: "agent" as const,
      linkedSender: { environmentId: mac, threadId: pai, label: "Mac", title: "" },
    };
    yield* criar(umBot, {
      bot: { ...origem(pai), launcher: { environmentId: mac, threadId: pai } },
    });
    yield* turno(umBot, 1, { pedido: noMeuMac, resposta: "Lancei." });
    yield* turno(umBot, 2, { status: "running", pedido: acordar(umBot, 1) });
    yield* aMeio(umBot, 2, noMeuMac);
    yield* turno(umBot, 2, { pedido: acordar(umBot, 1), resposta: "Respondo às duas." });
    const resposta = yield* perguntarDoMac("joca_bot_peer", { threadIds: [umBot] });
    expect(resposta).toMatchObject({
      now: DateTime.formatIso(DEPOIS),
      bots: [{ state: "ended", results: [{ requests: [expect.any(String), expect.any(String)] }] }],
    });
    const { requestedAt, requests } = (resposta as typeof EstadosNoPar.Type).bots[0]!.results![0]!;
    expect(requests![0]).toBe(requestedAt);
    expect(requests![1]! > requests![0]!).toBe(true);
  }).pipe(Effect.provide(layerTest)),
);

it.effect.each([
  ["its time is before the calendar", { now: "-271821-04-20T00:00:00.000Z" }],
  ["its time is decades old", { now: "1970-01-01T00:00:00.000Z" }],
  // Its clock is behind, so the last day there is falls outside the calendar here.
  [
    "a request is past the end of the calendar",
    { now: DateTime.formatIso(AGORA), requests: ["+275760-09-13T00:00:00.000Z"] },
  ],
  ["it lists no request", { requests: [] }],
] as const)("when %s, the person's results from there still reach the chat", ([, errado]) => {
  const outro = ThreadId.make("thread:outro-no-mac");
  const em = DateTime.formatIso(DateTime.add(AGORA, { minutes: 30 }));
  const { now = DateTime.formatIso(DEPOIS), requests = [em] } = errado as {
    readonly now?: string;
    readonly requests?: ReadonlyArray<string>;
  };
  const { layer } = comMac(() => ({
    now,
    bots: [noMac, outro].map((threadId, i) => {
      const runId = RunId.make(`run:mac:${i}`);
      const resultado = {
        runId,
        outcome: "completed",
        requestedAt: em,
        requests: i === 0 ? requests : [em],
        stoppedByUser: false,
      };
      return { ...acabadoNoMac, threadId, runId, text: `Do ${threadId}.`, results: [resultado] };
    }),
  }));
  return Effect.gen(function* () {
    yield* escolher({ level: "passive" });
    yield* registarNoMac;
    const servico = yield* remotos.JocaBotsRemotos;
    yield* servico.registar({
      environmentId: mac,
      threadId: outro,
      launcherThreadId: pai,
      title: "Outro",
      ofAssistant: true,
    });
    // Neither is on its first result: the launch no longer says who asked.
    yield* servico.mudar((atual) =>
      atual.map((bot) => ({ ...bot, ofAssistant: true, lastRunId: RunId.make("run:antes") })),
    );
    yield* turno(pai, 20, { ordinal: 1, pedido: daPessoa });
    yield* turno(pai, 40, { ordinal: 2, pedido: daRotina });
    yield* TestClock.setTime(DateTime.toEpochMillis(DEPOIS));
    yield* varrer;
    const textos = (yield* recebidas(pai)).join("\n");
    expect(textos).toContain(`Do ${noMac}.`);
    expect(textos).toContain(`Do ${outro}.`);
    expect(yield* avisosDe).toEqual([]);
  }).pipe(Effect.provide(layer));
});
