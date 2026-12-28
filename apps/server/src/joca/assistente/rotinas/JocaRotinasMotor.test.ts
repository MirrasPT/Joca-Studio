// JOCA: ROT
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AssistantId,
  CommandId,
  EventId,
  // JOCA: JOCA-V2
  JOCA_PROACTIVITY_DEFAULT,
  // JOCA: PROATIVIDADE
  type JocaLogEntry,
  type JocaNotice,
  MessageId,
  type OrchestrationV2ThreadShell,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ScheduledTaskError,
  ScheduledTaskId,
  type ScheduledTask,
  ThreadId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSecretStore from "../../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../../config.ts";
import { liveThreadShell } from "../../../mcp/McpToolAccess.testkit.ts";
import * as EventSink from "../../../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../../../persistence/Sqlite.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ScheduledTaskService from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import { makeThread } from "../../../../testkit/PersistenceFixtures.ts";
import { makeScheduledTaskServiceLayer } from "../../../../testkit/ScheduledTaskHarness.ts";
import { JocaAssistentesGestao } from "../../assistentes/gestao.ts";
import { JOCA_COFRE_DIR } from "../../cofre/tipos.ts";
import { type EntradaNova, JocaRegisto, JocaRegras } from "../reg/tipos.ts";
import { aoRetomar } from "../../copias/espera.ts";
import * as JocaAvisos from "./avisos/JocaAvisos.ts";
import * as ModeloDeDecisao from "./decisao/ModeloDeDecisao.ts";
import {
  gravarRotina,
  lerRotina,
  mudarRelatorioAoJoca,
  gravarSemeadas,
  lerSemeadas,
} from "./ficheiros.ts";
// JOCA: TAREFAS
import { carregarLigacao } from "../../tarefas/ligacao.ts";
import { FICHEIRO_DA_SEMENTE, passarSemente } from "../../tarefas/semente.ts";
import * as JocaRotinas from "./JocaRotinas.ts";
import * as JocaRotinasMotor from "./JocaRotinasMotor.ts";
import {
  JOCA_NADA,
  JOCA_ROTINAS_PREFIXO_EVENTO,
  JOCA_TEXTO_CONTINUA,
  type RotinaGuardada,
} from "./tipos.ts";

const projectId = ProjectId.make("project:joca");
const fioDaRotina = ThreadId.make("thread:rotina");
// JOCA: JOCA-V2
const chatDoJoca = ThreadId.make("thread:chat-do-joca");
const trabalhador = ThreadId.make("thread:trabalhador");
const pedido = RuntimeRequestId.make("pedido:1");
const taskId = ScheduledTaskId.make("task-email");
const INSTRUCOES = "Avisa-me dos emails importantes.";
const AGORA = Date.parse("2026-11-30T12:00:00Z");

const tarefa = (extra: Partial<ScheduledTask> = {}): ScheduledTask => ({
  id: taskId,
  title: "Email importante",
  prompt: INSTRUCOES,
  enabled: true,
  schedule: { type: "interval", everyMs: 3_600_000 },
  projectId,
  threadId: fioDaRotina,
  threadMode: "fresh_session",
  sendMode: "queue",
  workspaceStrategy: { type: "root" },
  modelSelection: liveThreadShell(fioDaRotina).modelSelection,
  runtimeMode: "approval-required",
  interactionMode: "default",
  createdBy: "system",
  creationSource: "server",
  createdAt: "2026-11-30T10:00:00.000Z",
  updatedAt: "2026-11-30T10:00:00.000Z",
  nextRunAt: "2026-11-30T13:00:00.000Z",
  lastRunAt: null,
  lastRunStatus: "never",
  lastRunError: null,
  runCount: 0,
  ...extra,
});

const rotina = (extra: Partial<RotinaGuardada> = {}): RotinaGuardada => ({
  versao: 1,
  id: taskId,
  preset: null,
  check: { kind: "always" },
  stopWhen: null,
  maxPerHour: 6,
  confirmedAt: "2026-11-30T10:00:00.000Z",
  estado: null,
  disparos: [],
  totalDisparos: 0,
  parada: false,
  ultimo: null,
  bloqueio: null,
  ...extra,
});

const shellDaRotina: OrchestrationV2ThreadShell = {
  ...liveThreadShell(fioDaRotina, { runtimeMode: "approval-required" }),
  projectId,
  createdBy: "system",
  creationSource: "server",
};

interface Cenario {
  readonly assistentes?: ReadonlyArray<ScheduledTaskService.ScheduledTaskAssistant>;
  readonly tarefas?: ReadonlyArray<ScheduledTask>;
  readonly pendente?: boolean;
  readonly mensagem?: string;
  readonly acao?: string;
  /** The provider sends only why it asks: no command text. */
  readonly motivo?: string;
  /** The worker's run failed on the network, so the watch sends it «continua». */
  readonly trabalhadorFalhou?: boolean;
  readonly envioFalha?: boolean;
  /** JOCA-V2: JOCA's main chat exists, so news can go there. */
  readonly comChat?: boolean;
  /** JOCA-V2: `jocaProactivity.level` is passive. */
  readonly passivo?: boolean;
  /** PROATIVIDADE: `jocaProactivity.autoNudgeStalled`. */
  readonly autoNudge?: boolean;
  /** PROATIVIDADE: `jocaProactivity.maxProactivePerHour`. */
  readonly porHora?: number;
  /** PROATIVIDADE: what the log already holds. */
  readonly registoAntes?: ReadonlyArray<JocaLogEntry>;
  /** ROT-TAREFAS: the user message a scheduled task's run started from. */
  readonly mensagemDaTarefa?: { readonly id: string; readonly taskId: ScheduledTaskId };
  /** The routine's bot ended this run, and nothing was listening then. */
  readonly acabou?: { readonly runId: RunId; readonly userMessageId: string };
  /** Every run of that bot in order, when `acabou` is not the only one. */
  readonly corridas?: Array<{
    readonly id: RunId;
    readonly status: "completed" | "running" | "queued";
    readonly completedAt?: DateTime.Utc;
  }>;
  /** Where the person is. */
  readonly fuso?: string;
  /** What the calendar's secret link answers. */
  readonly agenda?: string;
  /** The chat the assistant gets when its permanent one is gone. */
  readonly chatNovo?: ThreadId;
  /** Where the bot of `acabou` works, when it is not the assistant's folder. */
  readonly projetoDoBot?: ProjectId;
  /** The real tasks service, in place of the one in memory. */
  readonly servico?: ScheduledTaskService.ScheduledTaskService["Service"];
  /** The real chats, in place of the ones in memory. */
  readonly conversas?: ThreadManagementService.ThreadManagementService["Service"];
  /** TAREFAS: what bringing the task routines back does. */
  readonly retomar?: Effect.Effect<void>;
  /** TAREFAS: something else happening while the settings are being read. */
  readonly aoLerDefinicoes?: Effect.Effect<void>;
}

const montar = (cenario: Cenario = {}) => {
  const corridas = () =>
    cenario.corridas ??
    (cenario.acabou === undefined
      ? []
      : [{ id: cenario.acabou.runId, status: "completed" as const }]);
  const despachos: Array<Record<string, unknown>> = [];
  const enviados: Array<string> = [];
  // JOCA: JOCA-V2
  const envios: Array<{ readonly threadId: ThreadId; readonly messageId: string }> = [];
  const desligadas: Array<string> = [];
  const anuncios: Array<1> = [];
  const registadas: Array<EntradaNova> = [];
  const expirados: Array<string> = [];
  const modelo = { chamadas: 0 };
  const leituras = { lista: 0 };
  // JOCA: ROT-TAREFAS — the projects whose chats were looked up.
  const projetosLidos: Array<ProjectId> = [];
  const tarefas = new Map((cenario.tarefas ?? [tarefa()]).map((task) => [task.id, task]));
  const shells = new Map<ThreadId, OrchestrationV2ThreadShell>([
    [
      fioDaRotina,
      cenario.acabou === undefined
        ? shellDaRotina
        : {
            ...shellDaRotina,
            projectId: cenario.projetoDoBot ?? shellDaRotina.projectId,
            bot: {
              launcher: { environmentId: null, threadId: ana.mainThreadId },
              assistantId: ana.assistantId,
              assistantEnvironmentId: null,
              launchedAt: "2026-11-30T11:00:00.000Z",
              promotedAt: null,
              promotedBy: null,
            },
            status: corridas().at(-1)!.status,
            activeRunId: null,
            latestRunId: corridas().at(-1)!.id,
            updatedAt: DateTime.makeUnsafe(AGORA - 1000),
          },
    ],
    [
      trabalhador,
      cenario.trabalhadorFalhou
        ? {
            ...liveThreadShell(trabalhador, { activeRunId: null }),
            status: "failed",
            lastErrorClass: "transport_error",
            latestRunId: RunId.make("run-trabalhador"),
          }
        : liveThreadShell(trabalhador),
    ],
  ]);
  const servicos = (baseDir: string) =>
    Layer.mergeAll(
      ServerConfig.layerTest(baseDir, baseDir),
      SecureRandom.layerWebCrypto,
      Layer.mock(ServerSettings.ServerSettingsService)({
        getSettings: Effect.as(cenario.aoLerDefinicoes ?? Effect.void, {
          jocaRoutineTimeZone: cenario.fuso ?? null,
          jocaPerson: {
            language: { value: '"en"', revision: 1, updatedAt: "2026-12-01T00:00:00.000Z" },
          },
          // JOCA: JOCA-V2
          jocaProactivity: {
            ...JOCA_PROACTIVITY_DEFAULT,
            level: cenario.passivo ? "passive" : "balanced",
            // JOCA: PROATIVIDADE
            autoNudgeStalled: cenario.autoNudge ?? false,
            maxProactivePerHour: cenario.porHora ?? JOCA_PROACTIVITY_DEFAULT.maxProactivePerHour,
          },
        } as never),
      }),
      Layer.mock(ServerSecretStore.ServerSecretStore)({
        get: () =>
          cenario.agenda === undefined
            ? Effect.succeedNone
            : Effect.succeedSome(new TextEncoder().encode("https://agenda.test/a.ics")),
      }),
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          cenario.agenda === undefined
            ? Effect.die("no HTTP here")
            : Effect.succeed(HttpClientResponse.fromWeb(request, new Response(cenario.agenda))),
        ),
      ),
      Layer.mock(ProjectService.ProjectService)({
        getByWorkspaceRoot: () => Effect.succeedSome({ id: projectId } as never),
      }),
      Layer.mock(Orchestrator.OrchestratorV2)({}),
      cenario.chatNovo === undefined
        ? Layer.empty
        : Layer.mock(JocaAssistentesGestao)({
            garantirChat: () =>
              Effect.succeed({ projectId: ana.projectId, threadId: cenario.chatNovo! }),
          }),
      Layer.mock(JocaRotinas.JocaRotinas)({
        listar: Effect.succeed({} as never),
        retomar: cenario.retomar ?? Effect.void,
      }),
      // The decision model always says the action fits: the fixed rule must stop it anyway.
      Layer.mock(ModeloDeDecisao.ModeloDeDecisao)({
        decidir: () =>
          Effect.sync(() => {
            modelo.chamadas++;
            return { _tag: "Ok", respostas: { pedido: "cabe" }, fonte: "plano" } as const;
          }),
        efetivo: Effect.succeed("plano"),
      }),
      Layer.mock(JocaRegras)({
        expirarPedido: (requestId) => Effect.sync(() => void expirados.push(requestId)),
      }),
      Layer.mock(JocaRegisto)({
        registar: (entrada) => Effect.sync(() => void registadas.push(entrada)),
        // JOCA: PROATIVIDADE
        desde: () => Effect.succeed(cenario.registoAntes ?? []),
      }),
      cenario.servico !== undefined
        ? Layer.succeed(ScheduledTaskService.ScheduledTaskService, cenario.servico)
        : Layer.mock(ScheduledTaskService.ScheduledTaskService)({
            announce: Effect.sync(() => void anuncios.push(1)),
            assistants: () => Effect.succeed(cenario.assistentes ?? []),
            upsert: (input) =>
              Effect.sync(() => {
                const task = { ...tarefas.get(input.id!)!, ...input } as ScheduledTask;
                tarefas.set(task.id, task);
                return { task };
              }),
            list: () =>
              Effect.sync(() => {
                leituras.lista++;
                return { tasks: [...tarefas.values()] };
              }),
            setEnabled: ({ id, enabled }) =>
              Effect.sync(() => {
                if (!enabled) desligadas.push(id);
                const task = { ...tarefas.get(id)!, enabled };
                tarefas.set(id, task);
                return { task };
              }),
          }),
      cenario.conversas !== undefined
        ? Layer.succeed(ThreadManagementService.ThreadManagementService, cenario.conversas)
        : Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadShell: (id) => Effect.sync(() => shells.get(id) ?? null),
            listActiveShellIndex: () => Effect.succeed([]),
            hasAcceptedReceipt: (commandId) =>
              Effect.sync(() => envios.some((envio) => envio.messageId === commandId)),
            getShellSnapshot: (opcoes) =>
              // JOCA: ROT-TAREFAS
              Effect.sync(() => void projetosLidos.push(opcoes?.projectId as ProjectId)).pipe(
                Effect.as({
                  schemaVersion: 1,
                  snapshotSequence: 0,
                  threads: (
                    [
                      cenario.pendente
                        ? {
                            ...shellDaRotina,
                            pendingRuntimeRequest: {
                              id: pedido,
                              kind: "command",
                              createdAt: DateTime.makeUnsafe(AGORA),
                            },
                          }
                        : shells.get(fioDaRotina)!,
                      // JOCA: JOCA-V2
                      ...(cenario.comChat
                        ? [
                            {
                              ...liveThreadShell(chatDoJoca),
                              projectId,
                              createdBy: "user" as const,
                            },
                          ]
                        : []),
                    ] as ReadonlyArray<OrchestrationV2ThreadShell>
                  ).filter(
                    (shell) =>
                      cenario.projetoDoBot === undefined ||
                      opcoes?.projectId === undefined ||
                      shell.projectId === opcoes.projectId,
                  ),
                  archivedThreads: [],
                }),
              ),
            getThreadRecords: (_threadId, _fields, filter) =>
              Effect.succeed({
                runs: corridas()
                  .map((corrida, ordinal) => ({
                    ...corrida,
                    ordinal,
                    userMessageId: cenario.acabou?.userMessageId,
                    completedAt: corrida.completedAt ?? DateTime.makeUnsafe(AGORA - 1000),
                  }))
                  .filter(
                    (corrida) =>
                      (filter?.runIds?.includes(corrida.id) ?? true) &&
                      (filter?.runStatuses?.includes(corrida.status) ?? true),
                  ),
                messages: [
                  {
                    id: MessageId.make("m1"),
                    role: "assistant",
                    text: cenario.mensagem ?? "",
                    streaming: false,
                    createdAt: DateTime.makeUnsafe(AGORA),
                  },
                  // JOCA: ROT-TAREFAS
                  ...(cenario.mensagemDaTarefa === undefined
                    ? []
                    : [
                        {
                          id: MessageId.make(cenario.mensagemDaTarefa.id),
                          role: "user",
                          text: "",
                          streaming: false,
                          scheduledTaskId: cenario.mensagemDaTarefa.taskId,
                          createdAt: DateTime.makeUnsafe(AGORA - 1000),
                        },
                      ]),
                ],
                turnItems: [
                  {
                    type: "approval_request",
                    requestId: pedido,
                    requestKind: "command",
                    ...(cenario.motivo === undefined
                      ? { prompt: cenario.acao ?? "Read the inbox" }
                      : { reason: cenario.motivo }),
                  },
                ],
                runtimeRequests:
                  cenario.pendente === false || filter?.runtimeRequestStatuses === undefined
                    ? []
                    : [{ id: pedido, status: "pending", kind: "command" }],
              } as never),
            dispatch: (command) =>
              Effect.sync(() => {
                despachos.push(command as never);
                return { sequence: 1 } as never;
              }),
            sendToThread: (input) =>
              cenario.envioFalha
                ? Effect.fail(
                    new ThreadManagementService.ThreadManagementThreadArchivedError({
                      threadId: input.threadId,
                    }),
                  )
                : Effect.sync(() => {
                    enviados.push(input.text);
                    envios.push({ threadId: input.threadId, messageId: input.messageId });
                    return {} as never;
                  }),
          }),
    );
  const correr = <A, E>(
    body: (
      motor: Effect.Success<typeof JocaRotinasMotor.make>,
    ) => Effect.Effect<
      A,
      E,
      JocaAvisos.JocaAvisos | ServerConfig.ServerConfig | NodeServices.NodeServices
    >,
  ) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-motor-test-" });
      yield* TestClock.setTime(AGORA);
      return yield* Effect.gen(function* () {
        const motor = yield* JocaRotinasMotor.make;
        return yield* body(motor);
      }).pipe(Effect.provide(JocaAvisos.layer.pipe(Layer.provideMerge(servicos(baseDir)))));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
  return {
    /** The assistant is working in this chat, or free. */
    ocupar: (threadId: ThreadId, ocupado: boolean) =>
      void shells.set(threadId, {
        ...liveThreadShell(threadId),
        status: ocupado ? "running" : "completed",
        projectId: ana.projectId,
      }),
    despachos,
    enviados,
    envios,
    desligadas,
    anuncios,
    tarefas,
    registadas,
    expirados,
    modelo,
    leituras,
    correr,
    // JOCA: ROT-TAREFAS
    projetosLidos,
  };
};

const avisos = Effect.flatMap(JocaAvisos.JocaAvisos, (servico) => servico.todos);
const tipos = (lista: ReadonlyArray<JocaNotice>) =>
  lista.map((aviso) => [aviso.kind, aviso.source.type, aviso.action?.type ?? null, aviso.status]);

it.effect("tells the owner what the provider asks for, and never answers for them", () => {
  const { despachos, correr } = montar({
    pendente: true,
    acao: "Send email to alguem@exemplo.pt with the invoices",
  });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* gravarRotina(rotina());
      yield* motor.tratarPedido(fioDaRotina, { id: pedido, kind: "command" });
      yield* motor.tratarPedido(trabalhador, {
        id: RuntimeRequestId.make("outro"),
        kind: "command",
      });
      yield* motor.varrer();
      const lista = yield* avisos;
      assert.deepStrictEqual(tipos(lista), [["needsYou", "routine", "approval", "open"]]);
      assert.isTrue(lista[0]!.urgent);
      assert.deepStrictEqual(despachos, []);
    }),
  );
});

it.effect("declines with feedback what nobody decided in 24 hours", () => {
  const { despachos, correr } = montar({ pendente: true });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* gravarRotina(rotina());
      yield* motor.tratarPedido(fioDaRotina, { id: pedido, kind: "command" });
      yield* TestClock.adjust("25 hours");
      yield* motor.varrer();
      assert.deepStrictEqual(
        despachos.map((despacho) => [despacho.type, despacho.decision, despacho.feedback]),
        [["runtime-request.respond", "decline", "expirou sem resposta do dono em 24 h"]],
      );
      const lista = yield* avisos;
      assert.deepStrictEqual(tipos(lista), [
        ["done", "routine", null, "open"],
        ["needsYou", "routine", "approval", "expired"],
      ]);
      assert.isTrue(lista[0]!.title.startsWith("Expired:"));
    }),
  );
});

it.effect(
  "a run that only waits for a yes gives its place to the one behind it, and says so",
  () => {
    const corridas: NonNullable<Cenario["corridas"]> = [
      { id: RunId.make("run-1"), status: "running" },
    ];
    const { despachos, correr } = montar({
      pendente: true,
      corridas,
      acabou: { runId: RunId.make("run-1"), userMessageId: "scheduled-task-message:t:1" },
    });
    return correr((motor) =>
      Effect.gen(function* () {
        yield* gravarRotina(rotina());
        yield* motor.tratarPedido(fioDaRotina, { id: pedido, kind: "command" });
        yield* TestClock.adjust("2 hours");
        yield* motor.varrer();
        assert.lengthOf(despachos, 0, "nothing waits behind it");

        corridas.push({ id: RunId.make("run-2"), status: "queued" });
        yield* motor.varrer();
        yield* motor.varrer();
        assert.deepStrictEqual(
          despachos.map(({ type, decision }) => [type, decision]),
          [["runtime-request.respond", "decline"]],
        );
        const lista = yield* avisos;
        assert.deepStrictEqual(tipos(lista), [
          ["done", "routine", null, "open"],
          ["needsYou", "routine", "approval", "expired"],
        ]);
        assert.include(lista[0]!.body, "the next run");
      }),
    );
  },
);

it.effect("a yes still has half an hour to come, however often the routine runs", () => {
  const { despachos, correr } = montar({
    pendente: true,
    corridas: [{ id: RunId.make("run-2"), status: "queued" }],
    acabou: { runId: RunId.make("run-1"), userMessageId: "scheduled-task-message:t:1" },
  });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* gravarRotina(rotina());
      yield* motor.tratarPedido(fioDaRotina, { id: pedido, kind: "command" });
      yield* TestClock.adjust("29 minutes");
      yield* motor.varrer();
      assert.lengthOf(despachos, 0);
      yield* TestClock.adjust("1 minute");
      yield* motor.varrer();
      assert.lengthOf(despachos, 1);
    }),
  );
});

const ana = {
  assistantId: AssistantId.make("ana"),
  name: "Ana",
  projectId: ProjectId.make("project:ana"),
  mainThreadId: ThreadId.make("thread:ana"),
  workspaceRoot: "C:\\Users\\dev\\assistentes\\ce467976-5006-4a8a-a371-17a8aa8239a8",
  imported: false,
  proactivity: null,
};

it.effect("a bot's result reaches its assistant's own chat, and [NADA] wakes nobody", () => {
  const cenario = {
    assistentes: [{ ...ana, assistantId: AssistantId.make("rui") }, ana],
    tarefas: [tarefa({ assistantId: ana.assistantId, delivery: "bot" })],
    mensagemDaTarefa: { id: "user:1", taskId },
  };
  const nada = montar({ ...cenario, mensagem: JOCA_NADA });
  const algo = montar({ ...cenario, mensagem: "Chegou a fatura da luz." });
  const correrUm = (motor: Effect.Success<typeof JocaRotinasMotor.make>) =>
    motor.aoAcabarRun(fioDaRotina, RunId.make("run-1"), "user:1").pipe(
      // The same end, seen twice.
      Effect.andThen(motor.aoAcabarRun(fioDaRotina, RunId.make("run-1"), "user:1")),
      Effect.andThen(avisos),
    );
  return Effect.gen(function* () {
    assert.deepStrictEqual(yield* nada.correr(correrUm), []);
    assert.deepStrictEqual(nada.envios, []);
    assert.deepStrictEqual(yield* algo.correr(correrUm), []);
    assert.deepStrictEqual(
      algo.envios.map((envio) => envio.threadId),
      [ana.mainThreadId],
    );
    assert.include(algo.enviados[0], "Chegou a fatura da luz.");
  });
});

it.effect("a result nobody heard before the app closed arrives once when it opens again", () => {
  const { correr, envios } = montar({
    assistentes: [ana],
    tarefas: [tarefa({ assistantId: ana.assistantId, delivery: "bot" })],
    mensagemDaTarefa: { id: "user:1", taskId },
    mensagem: "Chegou a fatura da luz.",
    acabou: { runId: RunId.make("run-1"), userMessageId: "user:1" },
  });
  const abrir = correr((motor) => motor.varrer().pipe(Effect.andThen(motor.varrer())));
  return Effect.gen(function* () {
    yield* abrir;
    assert.deepStrictEqual(
      envios.map((envio) => envio.threadId),
      [ana.mainThreadId],
    );
    yield* abrir;
    assert.strictEqual(envios.length, 1);
  });
});

const corrida = (id: string, status: "completed" | "running" = "completed") => ({
  id: RunId.make(id),
  status,
});

it.effect("a run that began before the app caught up does not hide the result before it", () => {
  const cenario = {
    assistentes: [ana],
    tarefas: [tarefa({ assistantId: ana.assistantId, delivery: "bot" })],
    mensagemDaTarefa: { id: "user:1", taskId },
    mensagem: "Chegou a fatura da luz.",
    acabou: { runId: RunId.make("run-3"), userMessageId: "user:1" },
  };
  const entrega = (run: string) => `${JOCA_ROTINAS_PREFIXO_EVENTO}${fioDaRotina}:${run}`;
  const corridas = [
    corrida("run-1"),
    corrida("run-2"),
    corrida("run-3"),
    corrida("run-4", "running"),
  ];
  const meio = montar({ ...cenario, corridas });
  const nunca = montar({ ...cenario, corridas: [corrida("run-1"), corrida("run-2", "running")] });
  return Effect.gen(function* () {
    yield* meio.correr((motor) =>
      Effect.gen(function* () {
        yield* gravarRotina(rotina({ ultimaEntrega: entrega("run-1") }));
        yield* motor.varrer();
        yield* motor.varrer();
        corridas[3] = corrida("run-4");
      }),
    );
    assert.deepStrictEqual(
      meio.envios.map((envio) => envio.messageId),
      [entrega("run-2"), entrega("run-3")],
    );
    yield* nunca.correr((motor) => motor.varrer());
    assert.deepStrictEqual(
      nunca.envios.map((envio) => envio.messageId),
      [entrega("run-1")],
    );
  });
});

it.effect("the first look at a chat reads the task list once, however many runs it has", () => {
  const cenario = {
    assistentes: [ana],
    tarefas: [],
    // The person's own talk in a bot's chat: every run is looked at and none is a routine's.
    mensagem: "Olá.",
    acabou: { runId: RunId.make("run-1"), userMessageId: "user:1" },
  };
  const uma = montar(cenario);
  const varias = montar({
    ...cenario,
    corridas: [corrida("run-1"), corrida("run-2"), corrida("run-3")],
  });
  return Effect.gen(function* () {
    yield* uma.correr((motor) => motor.varrer());
    yield* varias.correr((motor) => motor.varrer());
    assert.strictEqual(varias.leituras.lista, uma.leituras.lista);
  });
});

it.effect("a chat left behind gives only what ended after the last result handed over", () => {
  const acabouHa = (id: string, ms: number) => ({
    ...corrida(id),
    completedAt: DateTime.makeUnsafe(AGORA - ms),
  });
  const { correr, envios } = montar({
    assistentes: [ana],
    tarefas: [],
    mensagemDaTarefa: { id: "user:1", taskId },
    mensagem: "Chegou a fatura da luz.",
    acabou: { runId: RunId.make("run-2"), userMessageId: "user:1" },
    corridas: [acabouHa("run-1", 60_000), acabouHa("run-2", 500)],
  });
  return Effect.gen(function* () {
    yield* correr((motor) =>
      gravarRotina(
        rotina({
          // The newer chat already handed one over, and a check ran since.
          ultimaEntrega: `${JOCA_ROTINAS_PREFIXO_EVENTO}thread:outro:run-9`,
          ultimo: {
            em: DateTime.formatIso(DateTime.makeUnsafe(AGORA - 1000)),
            camada: "check",
            resumo: "nada novo",
          },
        }),
      ).pipe(Effect.andThen(motor.varrer())),
    );
    assert.deepStrictEqual(
      envios.map((envio) => envio.messageId),
      [`${JOCA_ROTINAS_PREFIXO_EVENTO}${fioDaRotina}:run-2`],
    );
  });
});

it.effect("an alarm done by a bot delivers its result after it left the list", () => {
  const { correr, envios } = montar({
    assistentes: [ana],
    tarefas: [],
    mensagemDaTarefa: { id: "user:1", taskId },
    mensagem: "O relatório está pronto.",
    acabou: { runId: RunId.make("run-1"), userMessageId: "user:1" },
  });
  return Effect.gen(function* () {
    yield* correr((motor) => motor.varrer().pipe(Effect.andThen(motor.varrer())));
    assert.deepStrictEqual(
      envios.map((envio) => envio.threadId),
      [ana.mainThreadId],
    );
  });
});

it.effect("a check that ran before the app caught up does not count as the result given", () => {
  const { correr, envios } = montar({
    assistentes: [ana],
    tarefas: [tarefa({ assistantId: ana.assistantId, delivery: "bot" })],
    mensagemDaTarefa: { id: "user:1", taskId },
    mensagem: "Chegou a fatura da luz.",
    acabou: { runId: RunId.make("run-1"), userMessageId: "user:1" },
  });
  return Effect.gen(function* () {
    yield* correr((motor) =>
      gravarRotina(
        rotina({
          ultimo: {
            em: DateTime.formatIso(DateTime.makeUnsafe(AGORA)),
            camada: "check",
            resumo: "nada novo",
          },
        }),
      ).pipe(Effect.andThen(motor.varrer())),
    );
    assert.strictEqual(envios.length, 1);
  });
});

it.effect("an alarm's bot in one of the person's projects delivers after the app opens", () => {
  const { correr, envios } = montar({
    assistentes: [ana],
    tarefas: [],
    mensagemDaTarefa: { id: "user:1", taskId },
    mensagem: "O relatório está pronto.",
    acabou: { runId: RunId.make("run-1"), userMessageId: "user:1" },
    projetoDoBot: outroProjeto,
  });
  return Effect.gen(function* () {
    yield* correr((motor) => motor.varrer());
    assert.strictEqual(envios.length, 1);
  });
});

it.effect("a result finds a new chat when the person deleted the assistant's", () => {
  const chatNovo = ThreadId.make("thread:ana-nova");
  const { correr, envios } = montar({
    assistentes: [ana],
    tarefas: [tarefa({ assistantId: ana.assistantId, delivery: "bot" })],
    mensagemDaTarefa: { id: "user:1", taskId },
    mensagem: "Chegou a fatura da luz.",
    chatNovo,
  });
  return Effect.gen(function* () {
    yield* correr((motor) => motor.aoAcabarRun(fioDaRotina, RunId.make("run-1"), "user:1"));
    assert.deepStrictEqual(
      envios.map((envio) => envio.threadId),
      [chatNovo],
    );
  });
});

it.effect("an alarm rings once at its hour, and not when it is run by hand later", () => {
  const runAt = "2026-11-30T12:00:00.000Z";
  const alarme = tarefa({
    title: "Dentista",
    prompt: "Sai de casa.",
    schedule: { type: "once", runAt },
    assistantId: ana.assistantId,
    delivery: "message",
  });
  const { correr } = montar({ assistentes: [ana], tarefas: [alarme] });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* motor.porta(alarme, "manual");
      assert.deepStrictEqual(yield* avisos, []);
      assert.strictEqual((yield* motor.porta(alarme, "scheduled"))._tag, "Seguir");
      yield* motor.porta(alarme, "scheduled");
      const lista = yield* avisos;
      assert.deepStrictEqual(tipos(lista), [["alarm", "routine", null, "open"]]);
      assert.deepInclude(lista[0], {
        id: `alarm:${taskId}:${runAt}`,
        title: "Dentista",
        body: "Sai de casa.",
        urgent: true,
        assistantId: ana.assistantId,
        target: { environmentId: null, threadId: ana.mainThreadId },
      });
    }),
  );
});

it.effect("an alarm cut through a password never rings with its start", () => {
  const runAt = "2026-11-30T12:00:00.000Z";
  // As long as it takes for the cut at 1200 to fall right before the «@».
  const inicio = "x".repeat(1200 - "https://ana:Zq9inv".length - 1);
  const alarme = tarefa({
    title: "Dentista",
    prompt: `${inicio} https://ana:Zq9inventada@exemplo.pt`,
    schedule: { type: "once", runAt },
    assistantId: ana.assistantId,
    delivery: "message",
  });
  const { correr } = montar({ assistentes: [ana], tarefas: [alarme] });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* motor.porta(alarme, "scheduled");
      assert.notInclude((yield* avisos)[0]!.body, "Zq9");
    }),
  );
});

it.effect(
  "an alarm's notice opens the assistant's new chat when the person deleted the last",
  () => {
    const chatNovo = ThreadId.make("thread:ana-nova");
    const alarme = tarefa({
      schedule: { type: "once", runAt: "2026-11-30T12:00:00.000Z" },
      assistantId: ana.assistantId,
      delivery: "message",
    });
    const { correr } = montar({ assistentes: [ana], tarefas: [alarme], chatNovo });
    return correr((motor) =>
      Effect.gen(function* () {
        yield* motor.porta(alarme, "scheduled");
        assert.strictEqual((yield* avisos)[0]?.target?.threadId, chatNovo);
      }),
    );
  },
);

it.effect("reports a routine's answer, but not [NADA]", () => {
  const nada = montar({ mensagem: ` ${JOCA_NADA} ` });
  const algo = montar({ mensagem: "A página já diz «esgotado»." });
  const correrUm = (motor: Effect.Success<typeof JocaRotinasMotor.make>) =>
    gravarRotina(rotina()).pipe(
      Effect.andThen(motor.aoAcabarRun(fioDaRotina, RunId.make("run-1"), "user:1")),
      Effect.andThen(avisos),
    );
  return Effect.gen(function* () {
    assert.deepStrictEqual(yield* nada.correr(correrUm), []);
    const lista = yield* algo.correr(correrUm);
    assert.deepStrictEqual(tipos(lista), [["done", "routine", null, "open"]]);
    assert.strictEqual(lista[0]!.body, "A página já diz «esgotado».");
    assert.deepStrictEqual(lista[0]!.target, { environmentId: null, threadId: fioDaRotina });
  });
});

it.effect("a routine with full access runs as it is, with nothing said about its access", () => {
  const { correr } = montar({ tarefas: [tarefa({ runtimeMode: "full-access" })] });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* gravarRotina(rotina());
      const porta = yield* motor.porta(tarefa({ runtimeMode: "full-access" }), "scheduled");
      assert.strictEqual(porta._tag, "Enviar");
      assert.deepStrictEqual(yield* avisos, []);
    }),
  );
});

it.effect("turns the routine off when its end condition is met", () => {
  const { desligadas, correr } = montar();
  return correr((motor) =>
    Effect.gen(function* () {
      yield* gravarRotina(rotina({ stopWhen: { maxFires: 1 } }));
      const decisao = yield* motor.porta(tarefa(), "scheduled");
      assert.strictEqual(decisao._tag, "Enviar");
      assert.deepStrictEqual(desligadas, [taskId]);
      assert.isTrue((yield* avisos).some((aviso) => aviso.title.includes("terminou")));
      assert.deepInclude(yield* motor.porta(tarefa(), "scheduled"), {
        _tag: "Saltar",
        motivo: "parada",
      });
    }),
  );
});

it.effect("lets T3 run a task that is not a routine", () => {
  const { correr } = montar();
  return correr((motor) =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* motor.porta(tarefa(), "manual"), { _tag: "Seguir" });
    }),
  );
});

// The text the notice shows is the text that says whether it is paying, buying or deleting.
it.effect("asks on the card, with no buttons, when only the reason says it deletes", () => {
  const { correr } = montar({ pendente: true, motivo: "rm -rf ./build" });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* gravarRotina(rotina());
      yield* motor.tratarPedido(fioDaRotina, { id: pedido, kind: "command" });
      const [aviso] = yield* avisos;
      assert.strictEqual(aviso?.action?.type, "approval");
      assert.strictEqual(aviso?.confirm, true);
      // There is no command to show, so the notice only opens the chat.
      assert.strictEqual(aviso?.incomplete, true);
    }),
  );
});

it.effect("counts the decision model's calls and logs runs", () => {
  const { registadas, correr } = montar();
  return correr((motor) =>
    Effect.gen(function* () {
      const [, chamadas] = yield* motor.contarChamadas(
        Effect.gen(function* () {
          const modelo = yield* ModeloDeDecisao.ModeloDeDecisao;
          const pergunta = { estado: "", perguntas: {} };
          yield* modelo.decidir(pergunta);
          yield* modelo.decidir(pergunta);
        }),
      );
      assert.strictEqual(chamadas, 2);
      yield* gravarRotina(rotina());
      const decisao = yield* motor.porta(tarefa(), "scheduled");
      assert.strictEqual(decisao._tag, "Enviar");
      assert.deepStrictEqual(
        registadas.map((entrada) => [entrada.kind, entrada.result, entrada.cost?.decisionCalls]),
        [["routine", "sent", 0]],
      );
      assert.deepStrictEqual(registadas[0]?.origin, {
        type: "routine",
        routineId: taskId,
        name: "Email importante",
        threadId: fioDaRotina,
      });
    }),
  );
});

it.effect("expires what came in a restored copy only once work can run, the rest as always", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { expirados, correr } = montar();
    yield* correr((motor) =>
      Effect.gen(function* () {
        const servico = yield* JocaAvisos.JocaAvisos;
        const pedirRegra = (requestId: string) =>
          servico.criar({
            chave: requestId,
            kind: "needsYou",
            title: "O JOCA pede para publicar",
            body: "git push",
            urgent: true,
            source: { type: "rule" },
            action: { type: "rule", requestId, threadId: trabalhador, actionKind: "publish" },
            expiresAt: "2026-11-30T13:00:00.000Z",
          });
        // Brought by the copy, made by a clock that ran ahead of this one.
        yield* TestClock.setTime(Date.parse("2026-11-30T12:20:00.000Z"));
        yield* pedirRegra("da-copia");
        yield* servico.atualizar("da-copia", (aviso) => ({ ...aviso, fromCopy: true }));
        yield* sql`INSERT INTO assistants_control (singleton, suspended_at, suspended_by, updated_at)
          VALUES (1, '2026-11-30T12:10:00.000Z', 'restore', '2026-11-30T12:10:00.000Z')`;
        yield* TestClock.setTime(Date.parse("2026-11-30T12:30:00.000Z"));
        yield* pedirRegra("de-agora");
        yield* TestClock.adjust("25 hours");
        yield* motor.varrer();
        assert.deepStrictEqual(expirados, ["de-agora"]);
        yield* motor.start();
        yield* sql`UPDATE assistants_control SET suspended_at = NULL, suspended_by = NULL`;
        // Resuming sweeps at once, without waiting for the next one.
        yield* Effect.forEach([...aoRetomar], (efeito) => efeito, { discard: true });
        assert.deepStrictEqual(expirados, ["de-agora", "da-copia"]);
      }).pipe(Effect.scoped),
    );
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("expires a rule request through the rules after 24 hours", () => {
  const { expirados, despachos, correr } = montar();
  return correr((motor) =>
    Effect.gen(function* () {
      const servico = yield* JocaAvisos.JocaAvisos;
      yield* servico.criar({
        kind: "needsYou",
        title: "O JOCA pede para publicar",
        body: "git push",
        urgent: true,
        source: { type: "rule" },
        action: {
          type: "rule",
          requestId: "regra-1",
          threadId: trabalhador,
          actionKind: "publish",
        },
        expiresAt: "2026-11-30T13:00:00.000Z",
      });
      yield* motor.varrer();
      assert.deepStrictEqual(expirados, []);
      yield* TestClock.adjust("2 hours");
      yield* motor.varrer();
      assert.deepStrictEqual(expirados, ["regra-1"]);
      assert.deepStrictEqual(despachos, []);
      const lista = yield* avisos;
      assert.deepStrictEqual(tipos(lista), [
        ["done", "rule", null, "open"],
        ["needsYou", "rule", "rule", "expired"],
      ]);
    }),
  );
});

it.effect("leaves card payments and devices to the vault's own 15-minute clock (COFRE-SRV)", () => {
  const { despachos, correr } = montar();
  return correr((motor) =>
    Effect.gen(function* () {
      const servico = yield* JocaAvisos.JocaAvisos;
      for (const action of [
        { type: "payment" as const, paymentId: "p1" },
        { type: "approver" as const, enrollmentId: "e1" },
      ]) {
        yield* servico.criar({
          kind: "needsYou",
          title: "Aprovar pagamento",
          body: "",
          urgent: true,
          source: { type: "payment" },
          action,
          expiresAt: "2026-11-30T12:15:00.000Z",
        });
      }
      yield* TestClock.adjust("2 hours");
      yield* motor.varrer();
      assert.deepStrictEqual(despachos, []);
      const lista = yield* avisos;
      assert.deepStrictEqual(
        lista.map((aviso) => aviso.status),
        ["open", "open"],
      );
      const vistos = yield* servico.marcarVistos(lista.map((aviso) => aviso.id));
      assert.strictEqual(vistos.openCount, 2);
    }),
  );
});

it.effect("sends no «continua» to a failed worker by default", () => {
  const vigia = rotina({
    check: { kind: "workers", stalledMinutes: 30 },
    // The worker was seen working on the last run, so the watch reads it again now.
    estado: {
      versao: 1,
      fios: {
        [`local:${trabalhador}`]: {
          estado: "trabalhar",
          titulo: trabalhador,
          local: true,
          avisado: null,
          continuados: [],
          continuacoes: [],
        },
      },
      acabados: [],
      semLigacao: [],
    },
  });
  const correrUma = (envioFalha: boolean, autoNudge = false, noChat = false) => {
    const { enviados, registadas, correr } = montar({
      trabalhadorFalhou: true,
      comChat: noChat,
      envioFalha,
      autoNudge,
    });
    return correr((motor) =>
      Effect.gen(function* () {
        yield* gravarRotina(noChat ? { ...vigia, delivery: "chat" } : vigia);
        yield* motor.porta(tarefa(), "scheduled");
        return { enviados, vigias: registadas.filter((entrada) => entrada.kind === "watch") };
      }),
    );
  };
  // JOCA: JOCA-V2 — the watch never sends «continua» while autoNudge is off (the default).
  return Effect.gen(function* () {
    const resultado = yield* correrUma(false);
    assert.deepStrictEqual(resultado.enviados, []);
    assert.deepStrictEqual(resultado.vigias, []);
    // The assistant told of it in its chat also gets what the routine asks.
    const { enviados } = yield* correrUma(false, false, true);
    assert.lengthOf(enviados, 1);
    assert.include(enviados[0], `que fazes até ao fim: ${INSTRUCOES}`);
  });
});

// JOCA: PROATIVIDADE
it.effect("sends «continua» to a failed worker when the owner turned autoNudgeStalled on", () => {
  const vigia = rotina({
    check: { kind: "workers", stalledMinutes: 30 },
    estado: {
      versao: 1,
      fios: {
        [`local:${trabalhador}`]: {
          estado: "trabalhar",
          titulo: trabalhador,
          local: true,
          avisado: null,
          continuados: [],
          continuacoes: [],
        },
      },
      acabados: [],
      semLigacao: [],
    },
  });
  const { enviados, registadas, correr } = montar({ trabalhadorFalhou: true, autoNudge: true });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* gravarRotina(vigia);
      yield* motor.porta(tarefa(), "scheduled");
      assert.deepStrictEqual(enviados, [JOCA_TEXTO_CONTINUA]);
      assert.deepStrictEqual(
        registadas.filter((entrada) => entrada.kind === "watch").map((entrada) => entrada.result),
        ["sent"],
      );
    }),
  );
});

// JOCA: PROATIVIDADE
it.effect("over maxProactivePerHour, a routine's news goes as a notice, not to the chat", () => {
  const evento = (minutos: number): JocaLogEntry =>
    ({
      id: `e${minutos}`,
      at: DateTime.formatIso(DateTime.makeUnsafe(AGORA - minutos * 60_000)),
      origin: { type: "system" },
      kind: "routine",
      action: "levou uma novidade ao chat do JOCA",
      actionKind: null,
      result: "sent",
    }) as never;
  const { envios, correr } = montar({
    comChat: true,
    mensagem: "Há bilhetes.",
    porHora: 2,
    // Two in the last hour fill the limit; the one from 2 hours ago does not count.
    registoAntes: [evento(10), evento(50), evento(120)],
  });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* gravarRotina(rotina());
      yield* motor.aoAcabarRun(fioDaRotina, RunId.make("run-1"), "user:1");
      assert.deepStrictEqual(envios, []);
      assert.strictEqual((yield* avisos).length, 1);
    }),
  );
});

// JOCA: MOVEL-JOCA — um só JOCA: noutra máquina que não a do cofre as rotinas não correm.
const cofreNoutraMaquina = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const pasta = path.join((yield* ServerConfig.ServerConfig).stateDir, JOCA_COFRE_DIR);
  yield* fileSystem.makeDirectory(pasta, { recursive: true });
  yield* fileSystem.writeFileString(
    path.join(pasta, "maquina.json"),
    JSON.stringify({ versao: 1, host: "env-a" }),
  );
});

it.effect("skips a routine without checking it when JOCA lives on another machine", () => {
  const { registadas, modelo, correr } = montar();
  return correr((motor) =>
    Effect.gen(function* () {
      yield* gravarRotina(rotina({ check: { kind: "email" } }));
      yield* cofreNoutraMaquina;
      assert.deepStrictEqual(yield* motor.porta(tarefa(), "scheduled"), {
        _tag: "Saltar",
        motivo: "o JOCA vive noutra máquina",
        falhou: "As rotinas deste assistente correm noutra máquina.",
      });
      assert.strictEqual(modelo.chamadas, 0);
      assert.deepStrictEqual(registadas, []);
      assert.deepStrictEqual(yield* avisos, []);
    }),
  );
});

it.effect("still lets T3 run a task that is not a routine when JOCA lives elsewhere", () => {
  const { correr } = montar();
  return correr((motor) =>
    Effect.gen(function* () {
      yield* cofreNoutraMaquina;
      assert.deepStrictEqual(yield* motor.porta(tarefa(), "scheduled"), { _tag: "Seguir" });
    }),
  );
});

// JOCA: JOCA-V2 — Onda 3A: a routine's news in JOCA's chat.
const fimDoRun = (threadId: ThreadId, userMessageId: string) =>
  ({
    type: "run.updated",
    threadId,
    payload: { id: RunId.make("run-joca"), status: "completed", userMessageId },
  }) as never;

it.effect(
  "brings a routine's answer to JOCA's chat, then one short notice with JOCA's reply",
  () => {
    const { enviados, envios, registadas, correr } = montar({
      comChat: true,
      mensagem: "Chegou email da Joana. Queres que trate disso?",
    });
    return correr((motor) =>
      Effect.gen(function* () {
        yield* gravarRotina(rotina());
        yield* motor.aoAcabarRun(fioDaRotina, RunId.make("run-1"), "user:1");
        assert.strictEqual(envios.length, 1);
        assert.strictEqual(envios[0]!.threadId, chatDoJoca);
        assert.isTrue(envios[0]!.messageId.startsWith("joca-rotinas:evento:"));
        assert.include(enviados[0]!, "Chegou email da Joana.");
        // Already done by the run: asked again, it would be done twice.
        assert.notInclude(enviados[0]!, INSTRUCOES);
        assert.deepStrictEqual(yield* avisos, []);
        assert.deepStrictEqual(
          registadas.map((entrada) => [entrada.kind, entrada.result, entrada.threadId]),
          [["routine", "sent", chatDoJoca]],
        );
        yield* motor.aoEvento(fimDoRun(chatDoJoca, envios[0]!.messageId));
        const lista = yield* avisos;
        assert.deepStrictEqual(
          lista.map((aviso) => [aviso.title, aviso.body, aviso.target?.threadId]),
          [["JOCA", "Chegou email da Joana.", chatDoJoca]],
        );
        // The same run end again makes no second notice.
        yield* motor.aoEvento(fimDoRun(chatDoJoca, envios[0]!.messageId));
        assert.strictEqual((yield* avisos).length, 1);
      }),
    );
  },
);

// The orchestrator may send «completed» for the same run more than once.
it.effect("a routine's run that ends twice reaches JOCA's chat once", () => {
  const { envios, correr } = montar({ comChat: true, mensagem: "Há bilhetes." });
  const fim = {
    type: "run.updated",
    threadId: fioDaRotina,
    payload: { id: RunId.make("run-1"), status: "completed", userMessageId: "user:1" },
  } as never;
  return correr((motor) =>
    Effect.gen(function* () {
      yield* gravarRotina(rotina());
      yield* motor.aoEvento(fim);
      yield* motor.aoEvento(fim);
      assert.strictEqual(envios.length, 1);
    }),
  );
});

it.effect("with «both», the notice goes at once and JOCA's reply adds none", () => {
  const { envios, correr } = montar({ comChat: true, mensagem: "Há bilhetes." });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* gravarRotina(rotina({ delivery: "both" }));
      yield* motor.aoAcabarRun(fioDaRotina, RunId.make("run-1"), "user:1");
      assert.strictEqual(envios.length, 1);
      assert.strictEqual((yield* avisos).length, 1);
      yield* motor.aoEvento(fimDoRun(chatDoJoca, envios[0]!.messageId));
      assert.strictEqual((yield* avisos).length, 1);
    }),
  );
});

it.effect("a passive JOCA keeps routines out of its chat and leaves a notice instead", () => {
  const { envios, correr } = montar({ comChat: true, passivo: true, mensagem: "Há bilhetes." });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* gravarRotina(rotina());
      yield* motor.aoAcabarRun(fioDaRotina, RunId.make("run-1"), "user:1");
      assert.deepStrictEqual(envios, []);
      assert.deepStrictEqual(
        (yield* avisos).map((aviso) => aviso.target?.threadId),
        [fioDaRotina],
      );
    }),
  );
});

it.effect("falls back to a notice when the chat message cannot go", () => {
  const { correr } = montar({ comChat: true, envioFalha: true, mensagem: "Há bilhetes." });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* gravarRotina(rotina());
      yield* motor.aoAcabarRun(fioDaRotina, RunId.make("run-1"), "user:1");
      assert.strictEqual((yield* avisos).length, 1);
    }),
  );
});

// JOCA: ROT-TAREFAS — any scheduled task may carry a check; the gate and the report work outside
// JOCA's project too.
const outroProjeto = ProjectId.make("project:loja");
const fioDaLoja = ThreadId.make("thread:loja");
const tarefaDaLoja = (extra: Partial<ScheduledTask> = {}) =>
  tarefa({ projectId: outroProjeto, threadId: fioDaLoja, createdBy: "user", ...extra });

it.effect("runs an owner's task with no check as the owner set it up, full access too", () => {
  const { projetosLidos, correr } = montar({ comChat: true });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* gravarRotina(rotina({ maxPerHour: 1 }));
      const task = tarefaDaLoja({ runtimeMode: "full-access" });
      assert.deepStrictEqual(yield* motor.porta(task, "scheduled"), { _tag: "Seguir" });
      // JOCA's chat is looked up in JOCA's project, never in the task's.
      assert.deepStrictEqual([...new Set(projetosLidos)], [projectId]);
      // The hourly limit still holds.
      assert.deepStrictEqual(yield* motor.porta(task, "scheduled"), {
        _tag: "Saltar",
        motivo: "limite por hora",
      });
      assert.deepStrictEqual(yield* avisos, []);
    }),
  );
});

const fimDaTarefa = fimDoRun(fioDaLoja, "scheduled-task-message:loja");

it.effect("an owner's task told to JOCA reports to JOCA's chat by default", () => {
  const { envios, correr } = montar({
    comChat: true,
    mensagem: "Três encomendas novas.",
    tarefas: [tarefaDaLoja()],
    mensagemDaTarefa: { id: "scheduled-task-message:loja", taskId },
  });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* mudarRelatorioAoJoca(taskId, true, new Set([taskId]));
      yield* motor.aoEvento(fimDaTarefa);
      assert.deepStrictEqual(
        envios.map((envio) => envio.threadId),
        [chatDoJoca],
      );
      assert.deepStrictEqual(yield* avisos, []);
    }),
  );
});

it.effect("an owner's task with a routine file reports where its delivery says", () => {
  const { envios, correr } = montar({
    comChat: true,
    mensagem: "Três encomendas novas.",
    tarefas: [tarefaDaLoja()],
    mensagemDaTarefa: { id: "scheduled-task-message:loja", taskId },
  });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* mudarRelatorioAoJoca(taskId, true, new Set([taskId]));
      yield* gravarRotina(rotina({ delivery: "notice" }));
      yield* motor.aoEvento(fimDaTarefa);
      assert.deepStrictEqual(envios, []);
      assert.deepStrictEqual(
        (yield* avisos).map((aviso) => [aviso.title, aviso.body]),
        [["Tarefa «Email importante»", "Três encomendas novas."]],
      );
    }),
  );
});

it.effect("an owner's task whose run ends twice reports to JOCA's chat once", () => {
  const { envios, correr } = montar({
    comChat: true,
    mensagem: "Três encomendas novas.",
    tarefas: [tarefaDaLoja()],
    mensagemDaTarefa: { id: "scheduled-task-message:loja", taskId },
  });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* mudarRelatorioAoJoca(taskId, true, new Set([taskId]));
      yield* motor.aoEvento(fimDaTarefa);
      yield* motor.aoEvento(fimDaTarefa);
      assert.strictEqual(envios.length, 1);
    }),
  );
});

const doBot = tarefa({
  assistantId: ana.assistantId,
  delivery: "bot",
  projectId: ana.projectId,
});
const acabarBot = (motor: Effect.Success<typeof JocaRotinasMotor.make>) =>
  motor.aoAcabarRun(fioDaRotina, RunId.make("run-1"), "user:1").pipe(Effect.andThen(avisos));

it.effect("the assistant's own switch decides whether a result speaks in its chat", () => {
  const cenario = {
    tarefas: [doBot],
    mensagemDaTarefa: { id: "user:1", taskId },
    mensagem: "Chegou a fatura da luz.",
  };
  // Nobody touched the page: on. A result asked for has no limit by the hour.
  const deOrigem = montar({ ...cenario, assistentes: [ana], porHora: 0 });
  const desligado = montar({
    ...cenario,
    assistentes: [{ ...ana, proactivity: { ...JOCA_PROACTIVITY_DEFAULT, wakeOnRoutines: false } }],
  });
  return Effect.gen(function* () {
    assert.deepStrictEqual(yield* deOrigem.correr(acabarBot), []);
    assert.strictEqual(deOrigem.envios.length, 1);
    // The list goes out again, now with the result in it.
    assert.strictEqual(deOrigem.anuncios.length, 1);
    const lista = yield* desligado.correr(acabarBot);
    assert.deepStrictEqual(desligado.envios, []);
    assert.deepStrictEqual(
      lista.map((aviso) => [aviso.body, aviso.assistantId]),
      [["Chegou a fatura da luz.", ana.assistantId]],
    );
  });
});

it.effect("a long result arrives whole up to 4000 characters, and says when it was cut", () => {
  const cenario = {
    assistentes: [ana],
    tarefas: [doBot],
    mensagemDaTarefa: { id: "user:1", taskId },
  };
  const inteiro = montar({ ...cenario, mensagem: "a".repeat(4000) });
  const cortado = montar({ ...cenario, mensagem: "a".repeat(4001) });
  return Effect.gen(function* () {
    yield* inteiro.correr(acabarBot);
    assert.include(inteiro.enviados[0], "a".repeat(4000));
    assert.notInclude(inteiro.enviados[0], "cortado");
    yield* cortado.correr(acabarBot);
    assert.include(cortado.enviados[0], "foi cortado");
    assert.include(cortado.enviados[0], fioDaRotina);
  });
});

it.effect("an email routine's notice says outside the app only that it ended", () => {
  const { correr } = montar({ mensagem: "Chegou um email: o código é 4821." });
  return Effect.gen(function* () {
    const [aviso] = yield* correr((motor) =>
      gravarRotina(rotina({ delivery: "notice", check: { kind: "email" } })).pipe(
        Effect.andThen(motor.aoAcabarRun(fioDaRotina, RunId.make("run-1"), "user:1")),
        Effect.andThen(avisos),
      ),
    );
    assert.include(aviso!.body, "4821");
    assert.strictEqual(aviso!.lockBody, "Acabou. Abre para veres o que trouxe.");
  });
});

it.effect("a notice cut short says there is more, also without an assistant", () => {
  const cenario = { mensagem: "a".repeat(1201) };
  const doJoca = montar(cenario);
  const daPessoa = montar({
    ...cenario,
    tarefas: [tarefaDaLoja()],
    mensagemDaTarefa: { id: "scheduled-task-message:loja", taskId },
  });
  return Effect.gen(function* () {
    const daRotina = yield* doJoca.correr((motor) =>
      gravarRotina(rotina({ delivery: "notice" })).pipe(
        Effect.andThen(motor.aoAcabarRun(fioDaRotina, RunId.make("run-1"), "user:1")),
        Effect.andThen(avisos),
      ),
    );
    const daTarefa = yield* daPessoa.correr((motor) =>
      mudarRelatorioAoJoca(taskId, true, new Set([taskId])).pipe(
        Effect.andThen(gravarRotina(rotina({ delivery: "notice" }))),
        Effect.andThen(motor.aoEvento(fimDaTarefa)),
        Effect.andThen(avisos),
      ),
    );
    for (const lista of [daRotina, daTarefa]) {
      assert.strictEqual(lista.length, 1);
      assert.isAtMost(lista[0]!.body.length, 1200);
      assert.include(lista[0]!.body, "Há mais");
    }
  });
});

it.effect("the morning summary reads the day the person is in", () => {
  const { correr } = montar({
    // Already 1 December there, still 30 November on the computer.
    fuso: "Pacific/Kiritimati",
    agenda: [
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "SUMMARY:Dentista",
      "DTSTART;VALUE=DATE:20261201",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"),
  });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* gravarRotina(rotina({ preset: "morning", check: { kind: "morning" } }));
      yield* motor.porta(tarefa(), "scheduled");
      assert.include(JSON.stringify(yield* avisos), "Dentista");
    }),
  );
});

it.effect("a long routine waits for its busy assistant, and a short one skips its turn", () => {
  const { correr, ocupar } = montar({ assistentes: [ana] });
  const cada = (everyMs: number) => tarefa({ ...doBot, schedule: { type: "interval", everyMs } });
  ocupar(ana.mainThreadId, true);
  return correr((motor) =>
    Effect.gen(function* () {
      const curta = yield* motor.porta(cada(59 * 60_000), "scheduled");
      assert.deepInclude(curta, { _tag: "Saltar", motivo: "JOCA ocupado" });
      assert.notProperty(curta, "espera");
      const espera = (yield* motor.porta(cada(60 * 60_000), "scheduled")) as {
        readonly espera?: Effect.Effect<void>;
      };
      assert.property(espera, "espera");
      const fim = yield* Effect.forkChild(espera.espera!);
      yield* TestClock.adjust("1 hour");
      assert.isUndefined(fim.pollUnsafe());
      ocupar(ana.mainThreadId, false);
      yield* TestClock.adjust("10 seconds");
      yield* Fiber.join(fim);
      // A person who asks never loses the turn, however short the routine is.
      ocupar(ana.mainThreadId, true);
      assert.property(yield* motor.porta(cada(60_000), "manual"), "espera");
    }),
  );
});

it.effect("a routine made in the form has the same rules as one made by talking", () => {
  const { correr } = montar({ assistentes: [ana], tarefas: [doBot] });
  return correr((motor) =>
    Effect.gen(function* () {
      const porta = yield* motor.porta(doBot, "scheduled");
      assert.strictEqual(porta._tag, "Enviar");
      assert.include(porta._tag === "Enviar" ? porta.prompt : "", JOCA_NADA);
      assert.isTrue(Option.isSome(yield* lerRotina(taskId)));
    }),
  );
});

it.effect(
  "routines saved asking for approval get full access once, and nobody else's tasks",
  () => {
    const daLoja = tarefaDaLoja({
      id: ScheduledTaskId.make("task:loja"),
      runtimeMode: "approval-required",
    });
    const { tarefas, correr } = montar({
      assistentes: [ana],
      tarefas: [{ ...doBot, runtimeMode: "approval-required" }, daLoja],
    });
    return correr((motor) =>
      Effect.gen(function* () {
        yield* motor.darAcessoTotal;
        assert.strictEqual(tarefas.get(taskId)?.runtimeMode, "full-access");
        assert.strictEqual(tarefas.get(daLoja.id)?.runtimeMode, "approval-required");
        assert.deepStrictEqual(yield* avisos, []);
        // What the person chooses afterwards stays, also through 1.1.3, which rewrites this file
        // with only the fields it knows.
        yield* gravarSemeadas({ versao: 1, semeadas: [], modosRevistos: true });
        tarefas.set(taskId, { ...tarefas.get(taskId)!, runtimeMode: "approval-required" });
        yield* motor.darAcessoTotal;
        assert.strictEqual(tarefas.get(taskId)?.runtimeMode, "approval-required");
      }),
    );
  },
);

/** The real tasks and chats, as 1.1.3 left them: nearly all lowered by the app. */
const comAppDeAntes = <A, E>(
  corpo: (app: {
    readonly service: ScheduledTaskService.ScheduledTaskService["Service"];
    readonly conversas: ThreadManagementService.ThreadManagementService["Service"];
    /** A chat asking for approval after `comandos`; with none, since it was made. */
    readonly chat: (
      nome: string,
      comandos: ReadonlyArray<string>,
      launcher?: ThreadId | null,
    ) => Effect.Effect<ThreadId>;
    readonly rotinaDe: (rotulo: string, chat: ThreadId | null) => Effect.Effect<ScheduledTaskId>;
    /** The access mode of every task and chat, by id. */
    readonly modos: Effect.Effect<Record<string, string>>;
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    // Before the service starts: it would catch up on every tick since 1970.
    yield* TestClock.setTime(AGORA);
    const sql = yield* SqlClient.SqlClient;
    const now = yield* DateTime.now;
    const agora = DateTime.formatIso(now);
    yield* sql`INSERT INTO assistants ${sql.insert({
      assistant_id: ana.assistantId,
      name: "Ana",
      state: "ready",
      origin: "created",
      workspace_root: "C:\\Users\\dev\\assistentes\\ana",
      project_id: ana.projectId,
      main_thread_id: ana.mainThreadId,
      created_at: agora,
      updated_at: agora,
    })}`;
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const conversas = yield* ThreadManagementService.ThreadManagementService;
      const sink = yield* EventSink.EventSinkV2;
      const chat = Effect.fn(function* (
        nome: string,
        comandos: ReadonlyArray<string>,
        launcher: ThreadId | null = ana.mainThreadId,
      ) {
        const threadId = ThreadId.make(nome);
        const payload = makeThread(threadId, now, {
          projectId: ana.projectId,
          runtimeMode: comandos.length === 0 ? "approval-required" : "full-access",
          ...(launcher === null
            ? {}
            : {
                bot: {
                  launcher: { environmentId: null, threadId: launcher },
                  assistantId: ana.assistantId,
                  assistantEnvironmentId: null,
                  launchedAt: agora,
                  promotedAt: null,
                  promotedBy: null,
                },
              }),
        });
        yield* sink.write({
          events: [
            {
              id: EventId.make(`seed:${nome}`),
              type: "thread.created",
              threadId,
              occurredAt: now,
              payload,
            },
          ],
        });
        for (const comando of comandos) {
          yield* conversas.dispatch({
            type: "thread.runtime-mode.set",
            commandId: CommandId.make(comando),
            threadId,
            runtimeMode: "approval-required",
          });
        }
        // The app keeps these events for a day only.
        yield* sql`DELETE FROM orchestration_events
          WHERE event_type = 'thread.runtime-mode-updated'`;
        return threadId;
      }, Effect.orDie);
      const rotinaDe = Effect.fn(function* (rotulo: string, threadId: ThreadId | null) {
        const { threadId: _, ...guardada } = doBot;
        const id = ScheduledTaskId.make(`task:${rotulo}`);
        yield* service.upsert({ ...guardada, id, projectId: ana.projectId });
        yield* sql`UPDATE scheduled_tasks
          SET runtime_mode = 'approval-required', thread_id = ${threadId} WHERE task_id = ${id}`;
        return id;
      }, Effect.orDie);
      const modos = sql<{ readonly id: string; readonly modo: string }>`
        SELECT thread_id AS id, runtime_mode AS modo FROM orchestration_v2_projection_threads
        UNION ALL SELECT task_id AS id, runtime_mode AS modo FROM scheduled_tasks
      `.pipe(
        Effect.map((linhas) => Object.fromEntries(linhas.map(({ id, modo }) => [id, modo]))),
        Effect.orDie,
      );
      return yield* corpo({ service, conversas, chat, rotinaDe, modos });
    }).pipe(Effect.provide(makeScheduledTaskServiceLayer({ sql })));
  }).pipe(Effect.scoped, Effect.provide(SqlitePersistence.layerMemory));

it.effect("full access reaches the routine's chat, unless the person chose its mode there", () =>
  comAppDeAntes(({ service, conversas, chat, rotinaDe, modos }) =>
    Effect.gen(function* () {
      yield* rotinaDe("app", yield* chat("thread:bot-antigo", ["scheduled-task-mode:1"]));
      const escolhido = yield* chat("thread:escolhido", [
        "scheduled-task-mode:2",
        "client:escolha",
      ]);
      yield* rotinaDe("pessoa", escolhido);
      yield* montar({ servico: service, conversas }).correr((motor) => motor.darAcessoTotal);
      assert.deepStrictEqual(yield* modos, {
        "task:app": "full-access",
        "thread:bot-antigo": "full-access",
        "task:pessoa": "approval-required",
        "thread:escolhido": "approval-required",
      });
    }),
  ),
);

it.effect("what failed to get full access is tried again alone, and what was chosen stays", () =>
  comAppDeAntes(({ service, conversas, chat, rotinaDe, modos }) =>
    Effect.gen(function* () {
      const ocupado = yield* chat("thread:ocupado", ["scheduled-task-mode:1"]);
      const noFormulario = yield* rotinaDe("no-formulario", null);
      const falhou = yield* rotinaDe("falhou", null);
      const falhouEGuardada = yield* rotinaDe("falhou-e-guardada", null);
      const pedidos: Array<string> = [];
      // The orchestrator keeps a refusal under its command's id, and gives it again.
      const recusados = new Set<string>();
      let falha = true;
      const { correr } = montar({
        servico: {
          ...service,
          upsert: (input) => {
            pedidos.push(input.id!);
            return falha && input.id !== noFormulario
              ? Effect.fail(new ScheduledTaskError({ message: "The disk is full." }))
              : service.upsert(input);
          },
        },
        conversas: {
          ...conversas,
          dispatch: (command) => {
            pedidos.push(command.type === "thread.runtime-mode.set" ? command.threadId : "outro");
            if (falha) recusados.add(command.commandId);
            return recusados.has(command.commandId)
              ? Effect.fail(
                  new ThreadManagementService.ThreadManagementThreadArchivedError({
                    threadId: ocupado,
                  }) as never,
                )
              : conversas.dispatch(command);
          },
        },
      });
      const pedir = (id: ScheduledTaskId) =>
        Effect.flatMap(service.list(), ({ tasks }) =>
          service.upsert({
            ...tasks.find((task) => task.id === id)!,
            runtimeMode: "approval-required",
          }),
        );
      yield* correr((motor) =>
        Effect.gen(function* () {
          yield* motor.darAcessoTotal;
          assert.deepStrictEqual(yield* modos, {
            [ocupado]: "approval-required",
            [noFormulario]: "full-access",
            [falhou]: "approval-required",
            [falhouEGuardada]: "approval-required",
          });
          // The person opens two forms and saves them asking for approval.
          yield* pedir(noFormulario);
          yield* pedir(falhouEGuardada);
          falha = false;
          pedidos.length = 0;
          yield* motor.darAcessoTotal;
          const depois = {
            [ocupado]: "full-access",
            [noFormulario]: "approval-required",
            [falhou]: "full-access",
            [falhouEGuardada]: "approval-required",
          };
          assert.deepStrictEqual(yield* modos, depois);
          assert.deepStrictEqual(pedidos, [falhou, ocupado]);
          pedidos.length = 0;
          yield* motor.darAcessoTotal;
          assert.deepStrictEqual([yield* modos, pedidos], [depois, []]);
        }),
      );
    }),
  ),
);

it.effect("a bot goes no further than the chat that launched it", () =>
  comAppDeAntes(({ service, conversas, chat, rotinaDe, modos }) =>
    Effect.gen(function* () {
      const livre = yield* chat("thread:livre", ["scheduled-task-mode:1"]);
      yield* chat("thread:neto-livre", ["scheduled-task-mode:2"], livre);
      const baixado = yield* chat("thread:baixado", ["scheduled-task-mode:3", "client:escolha"]);
      const filho = yield* chat("thread:filho", ["scheduled-task-mode:4"], baixado);
      yield* chat("thread:neto", ["scheduled-task-mode:5"], filho);
      const daPessoa = yield* chat("thread:da-pessoa", [], null);
      yield* chat("thread:lancado-pela-pessoa", ["scheduled-task-mode:6"], daPessoa);
      yield* rotinaDe("do-filho", filho);
      yield* montar({ servico: service, conversas }).correr((motor) => motor.darAcessoTotal);
      assert.deepStrictEqual(yield* modos, {
        "thread:livre": "full-access",
        "thread:neto-livre": "full-access",
        "thread:baixado": "approval-required",
        "thread:filho": "approval-required",
        "thread:neto": "approval-required",
        "thread:da-pessoa": "approval-required",
        "thread:lancado-pela-pessoa": "approval-required",
        "task:do-filho": "approval-required",
      });
    }),
  ),
);

// JOCA: TAREFAS
const deOutraVersao = () =>
  rotina({
    preset: "gestor-antigo",
    check: { kind: "unconnected", original: { kind: "gestor-antigo" } },
  });

const fecharTudo = Effect.gen(function* () {
  const servico = yield* JocaAvisos.JocaAvisos;
  for (const aviso of yield* servico.todos) {
    yield* servico.atualizar(aviso.id, (atual) => ({ ...atual, status: "seen" }));
  }
});

it.effect("tells once that a routine turned on can't run without a connection", () => {
  const { correr, registadas } = montar();
  return correr((motor) =>
    Effect.gen(function* () {
      yield* gravarRotina(deOutraVersao());
      yield* motor.porta(tarefa(), "scheduled");
      const [aviso] = yield* avisos;
      assert.include(aviso?.title, "«Email importante»");
      assert.match(aviso!.body, /configurada|set up/);
      assert.strictEqual(registadas.length, 1);
      const guardada = Option.getOrThrow(yield* lerRotina(taskId));
      assert.strictEqual(guardada.ultimo?.resumo, "precisa de uma ligação");
      // Read and closed: neither the next run nor the next start says it again.
      yield* fecharTudo;
      yield* motor.porta(tarefa(), "scheduled");
      yield* motor.avisarOQueNaoCorre;
      assert.strictEqual((yield* avisos).length, 1);
    }),
  );
});

it.effect("says a task routine waits for its service, but not for one turned off", () => {
  const { correr } = montar();
  return correr((motor) =>
    Effect.gen(function* () {
      yield* gravarRotina(rotina({ preset: "tasks", check: { kind: "tasks" } }));
      yield* motor.porta(tarefa({ enabled: false }), "manual");
      assert.strictEqual((yield* avisos).length, 0);
      yield* motor.porta(tarefa(), "scheduled");
      yield* motor.porta(tarefa(), "scheduled");
      const [aviso, ...mais] = yield* avisos;
      assert.match(aviso!.body, /não está ligado|No task service is connected/);
      assert.strictEqual(mais.length, 0);
    }),
  );
});

it.effect(
  "says why the old service could not be moved, once, without the token or its path",
  () => {
    const { correr } = montar();
    const semFicha = Layer.mock(ServerSecretStore.ServerSecretStore)({
      get: () => Effect.succeedNone,
    });
    return correr((motor) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { baseDir } = yield* ServerConfig.ServerConfig;
        const semente = path.join(baseDir, FICHEIRO_DA_SEMENTE);
        yield* fileSystem.writeFileString(
          semente,
          [
            '{"nome":"Gestor","endereco":"https://tarefas.example.com/api/v1",',
            '"tipoAntigo":"gestor-antigo","fichaEm":"~/pasta-da-ficha/config.json"}',
          ].join(""),
        );
        const arrancar = passarSemente.pipe(
          Effect.provide(Layer.merge(semFicha, SqlitePersistence.layerMemory)),
          // An empty home, so no token of this machine is ever read.
          Effect.provideService(HostProcess.HomeDirectory, baseDir),
          Effect.andThen(motor.avisarOQueNaoCorre),
        );
        yield* arrancar;
        yield* fecharTudo;
        yield* arrancar;
        const [aviso, ...mais] = yield* avisos;
        assert.strictEqual(mais.length, 0);
        assert.match(aviso!.body, /ficha antiga|old token/);
        assert.notInclude(`${aviso!.title} ${aviso!.body}`, "pasta-da-ficha");
        assert.notInclude(`${aviso!.title} ${aviso!.body}`, "tarefas.example.com");
        // The seed is gone on the next start: nothing is left to say.
        yield* fileSystem.remove(semente);
        yield* arrancar;
        assert.strictEqual((yield* avisos).length, 1);
      }),
    );
  },
);

it.effect("keeps what was made while it was telling about the seed", () => {
  let entretanto: Effect.Effect<void> = Effect.void;
  const { correr } = montar({ aoLerDefinicoes: Effect.suspend(() => entretanto) });
  return correr((motor) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { baseDir } = yield* ServerConfig.ServerConfig;
      // Badly written, so the seed fails and is told.
      yield* fileSystem.writeFileString(path.join(baseDir, FICHEIRO_DA_SEMENTE), "{");
      yield* passarSemente.pipe(
        Effect.provide(
          Layer.merge(
            Layer.mock(ServerSecretStore.ServerSecretStore)({ get: () => Effect.succeedNone }),
            SqlitePersistence.layerMemory,
          ),
        ),
        Effect.provideService(HostProcess.HomeDirectory, baseDir),
      );
      // A routine is made while the notice is being written.
      const contexto = yield* Effect.context<
        ServerConfig.ServerConfig | NodeServices.NodeServices
      >();
      entretanto = gravarSemeadas({ versao: 1, semeadas: ["workers"] }).pipe(
        Effect.provide(contexto),
        Effect.orDie,
      );
      yield* motor.avisarOQueNaoCorre;
      entretanto = Effect.void;
      const semeadas = yield* lerSemeadas;
      assert.deepStrictEqual(semeadas.semeadas, ["workers"]);
      assert.strictEqual(semeadas.sementeAvisada, "ficheiro");
    }),
  );
});

it.effect("brings the task routines back at start and when a service is connected", () => {
  let retomadas = 0;
  const { correr } = montar({ retomar: Effect.sync(() => void retomadas++) });
  return correr((motor) =>
    Effect.gen(function* () {
      yield* motor.start();
      assert.strictEqual(retomadas, 1);
      yield* carregarLigacao.pipe(
        Effect.provide(
          Layer.mock(ServerSecretStore.ServerSecretStore)({ get: () => Effect.succeedNone }),
        ),
      );
      assert.strictEqual(retomadas, 2);
    }).pipe(Effect.scoped),
  );
});
