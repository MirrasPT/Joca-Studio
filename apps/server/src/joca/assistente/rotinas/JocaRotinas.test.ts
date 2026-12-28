// JOCA: ROT
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AssistantId,
  type JocaMemorySnapshot,
  type JocaRoutineProposal,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderInstanceId,
  RunId,
  type RuntimeMode,
  RuntimeRequestId,
  ScheduledTaskId,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
  SecretRef,
  ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import { HttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import {
  type JocaNotice,
  type JocaNoticeDecideInput,
  JocaRoutinesSnapshot,
} from "@t3tools/contracts";
import { pedidoDoAviso } from "@t3tools/shared/jocaAvisos";

import * as ServerSecretStore from "../../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../../config.ts";
import { liveThreadShell } from "../../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../../../persistence/Sqlite.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ScheduledTaskService from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as SecretRequests from "../../../secrets/SecretRequests.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import { JOCA_COFRE_DIR } from "../../cofre/tipos.ts";
import * as JocaMemoria from "../memoria/JocaMemoria.ts";
import { type EntradaNova, JocaRegisto, JocaRegras } from "../reg/tipos.ts";
import { registarDecisor } from "../../avisos/decisores.ts";
import { abrirInteiros } from "../../avisos/inteiros.ts";
import * as JocaAvisos from "./avisos/JocaAvisos.ts";
import * as JocaRotinas from "./JocaRotinas.ts";
// JOCA: LIMPO
import { JOCA_SECRET_NAMES } from "./tipos.ts";
// JOCA: TAREFAS
import { carregarLigacao, SEGREDO_DAS_TAREFAS } from "../../tarefas/ligacao.ts";
import { pastaDoJoca } from "./ficheiros.ts";

const CHAVE = "sk-TESTE-123";
const encodeSnapshot = Schema.encodeSync(JocaRoutinesSnapshot);
const projectId = ProjectId.make("project:joca");
const threadId = ThreadId.make("thread:rotina");
const requestId = RuntimeRequestId.make("pedido:1");
const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" };
const AGORA = Date.parse("2026-11-30T12:00:00Z");

const draft = {
  name: "Página",
  instructions: "Avisa-me quando aparecer «esgotado».",
  schedule: { type: "interval" as const, everyMs: 3_600_000 },
  check: { kind: "page" as const, url: "https://exemplo.test" },
};

const ana = {
  assistantId: AssistantId.make("ana"),
  name: "Ana",
  projectId: ProjectId.make("project:ana"),
  workspaceRoot: "C:/Users/dev/assistentes/ana",
  mainThreadId: ThreadId.make("thread:ana"),
  imported: false,
  proactivity: null,
};

const tarefasEmMemoria = (
  assistentes: ReadonlyArray<ScheduledTaskService.ScheduledTaskAssistant>,
) => {
  const tarefas = new Map<string, ScheduledTask>();
  const upserts: Array<ScheduledTaskUpsertInput> = [];
  let proximo = 0;
  const layer = Layer.mock(ScheduledTaskService.ScheduledTaskService)({
    assistants: () => Effect.succeed(assistentes),
    missedRuns: () => Effect.succeed([]),
    list: () => Effect.sync(() => ({ tasks: [...tarefas.values()] })),
    upsert: (input) =>
      Effect.sync(() => {
        upserts.push(input);
        const id = input.id ?? ScheduledTaskId.make(input.commandId ?? `task-${++proximo}`);
        const task: ScheduledTask = {
          id,
          title: input.title,
          prompt: input.prompt,
          enabled: input.enabled,
          schedule: input.schedule as ScheduledTask["schedule"],
          projectId: input.projectId,
          threadId: null,
          ...(input.threadMode === undefined ? {} : { threadMode: input.threadMode }),
          ...(input.assistantId === undefined ? {} : { assistantId: input.assistantId }),
          ...(input.delivery === undefined ? {} : { delivery: input.delivery }),
          sendMode: input.sendMode ?? "queue",
          workspaceStrategy: input.workspaceStrategy,
          modelSelection: input.modelSelection,
          runtimeMode: input.runtimeMode,
          interactionMode: input.interactionMode,
          createdBy: input.createdBy ?? "user",
          creationSource: input.creationSource ?? "web",
          createdAt: "2026-11-30T12:00:00.000Z",
          updatedAt: "2026-11-30T12:00:00.000Z",
          nextRunAt: "2026-11-30T13:00:00.000Z",
          lastRunAt: null,
          lastRunStatus: "never",
          lastRunError: null,
          runCount: 0,
        };
        tarefas.set(id, task);
        return { task };
      }),
    delete: ({ id }) => Effect.sync(() => (tarefas.delete(id), { id })),
    setEnabled: ({ id, enabled }) =>
      Effect.sync(() => {
        const task = { ...tarefas.get(id)!, enabled };
        tarefas.set(id, task);
        return { task };
      }),
  });
  return { tarefas, upserts, layer };
};

const montar = (options: {
  readonly pendente: boolean;
  // JOCA: MOVEL-JOCA
  readonly cofreNoutraMaquina?: boolean;
  readonly assistentes?: ReadonlyArray<ScheduledTaskService.ScheduledTaskAssistant>;
  /** The zone the app told the server. */
  readonly fuso?: string;
  readonly chats?: ReadonlyMap<ThreadId, OrchestrationV2ThreadShell>;
  readonly lingua?: "pt-PT" | "en";
}) => {
  const sts = tarefasEmMemoria(options.assistentes ?? []);
  const despachos: Array<{ readonly type: string; readonly decision?: string }> = [];
  const segredos = new Map<string, Uint8Array>();
  const memoria: { entradas: Array<string> } = { entradas: [] };
  const decisoesDeRegras: Array<{ readonly requestId: string; readonly decision: string }> = [];
  const registadas: Array<EntradaNova> = [];
  const layer = (baseDir: string) =>
    JocaRotinas.layer.pipe(
      Layer.provideMerge(JocaAvisos.layer),
      Layer.provideMerge(
        Layer.merge(ServerConfig.layerTest(baseDir, baseDir), SecureRandom.layerWebCrypto),
      ),
      Layer.provide(SqlitePersistence.layerMemory),
      Layer.provide(
        Layer.mergeAll(
          sts.layer,
          Layer.mock(JocaRegras)({
            decidirPedido: (input) => Effect.sync(() => void decisoesDeRegras.push(input)),
          }),
          Layer.mock(JocaRegisto)({
            registar: (entrada) => Effect.sync(() => void registadas.push(entrada)),
          }),
          ServerConfig.layerTest(baseDir, baseDir),
          SecureRandom.layerWebCrypto,
          Layer.mock(ServerSettings.ServerSettingsService)({
            getSettings: Effect.succeed({
              jocaRoutineTimeZone: options.fuso ?? null,
              jocaPerson: {
                language: {
                  value: JSON.stringify(options.lingua ?? "en"),
                  revision: 1,
                  updatedAt: "2026-12-01T00:00:00.000Z",
                },
              },
              jocaDecisionProvider: "openai",
              textGenerationModelSelection: modelSelection,
            } as never),
          }),
          Layer.mock(ServerSecretStore.ServerSecretStore)({
            get: (nome) => Effect.succeed(Option.fromNullishOr(segredos.get(nome))),
            set: (nome, valor) => Effect.sync(() => void segredos.set(nome, valor)),
            remove: (nome) => Effect.sync(() => void segredos.delete(nome)),
          }),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make(() => Effect.die("no HTTP here")),
          ),
          Layer.mock(ProjectService.ProjectService)({
            getByWorkspaceRoot: () => Effect.succeedSome({ id: projectId } as never),
          }),
          Layer.mock(SecretRequests.SecretRequests)({
            consume: () => Effect.succeed(CHAVE),
          }),
          Layer.mock(JocaMemoria.JocaMemoria)({
            ler: Effect.sync(
              () =>
                ({
                  files: [
                    {
                      target: "owner",
                      entries: memoria.entradas.map((text) => ({ text, blocked: null })),
                      used: 0,
                      limit: 2200,
                    },
                  ],
                  pending: [],
                  review: null,
                }) as JocaMemorySnapshot,
            ),
            aplicar: (input) =>
              Effect.sync(() => {
                for (const operacao of input.operations) {
                  if (operacao.action === "add") memoria.entradas.push(operacao.content!);
                  if (operacao.action === "patch") {
                    memoria.entradas = memoria.entradas.map((entrada) =>
                      entrada === operacao.oldText ? operacao.content! : entrada,
                    );
                  }
                }
                return {} as JocaMemorySnapshot;
              }),
          }),
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadShell: (id) => Effect.sync(() => options.chats?.get(id) ?? null),
            getShellSnapshot: () =>
              Effect.succeed({
                schemaVersion: 1,
                snapshotSequence: 0,
                threads: [],
                archivedThreads: [],
              }),
            getThreadRecords: () =>
              Effect.succeed({
                runtimeRequests: options.pendente
                  ? [{ id: requestId, status: "pending", kind: "command" }]
                  : [],
              } as never),
            dispatch: (command) =>
              Effect.sync(() => {
                despachos.push(command as never);
                return { sequence: 1 } as never;
              }),
          }),
        ),
      ),
    );
  const correr = <A, E>(
    body: Effect.Effect<
      A,
      E,
      | JocaRotinas.JocaRotinas
      | JocaAvisos.JocaAvisos
      | ServerConfig.ServerConfig
      | SecureRandom.SecureRandom
      | FileSystem.FileSystem
      | Path.Path
    >,
  ) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-rotinas-test-" });
      // JOCA: MOVEL-JOCA
      if (options.cofreNoutraMaquina) {
        const path = yield* Path.Path;
        const { stateDir } = yield* Effect.service(ServerConfig.ServerConfig).pipe(
          Effect.provide(ServerConfig.layerTest(baseDir, baseDir)),
        );
        const pasta = path.join(stateDir, JOCA_COFRE_DIR);
        yield* fileSystem.makeDirectory(pasta, { recursive: true });
        yield* fileSystem.writeFileString(
          path.join(pasta, "maquina.json"),
          JSON.stringify({ versao: 1, host: "env-a" }),
        );
      }
      yield* TestClock.setTime(AGORA);
      return yield* body.pipe(
        Effect.provide(Layer.merge(layer(baseDir), ServerConfig.layerTest(baseDir, baseDir))),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
  return { sts, despachos, segredos, memoria, decisoesDeRegras, registadas, correr };
};

const proporCriar = Effect.gen(function* () {
  const rotinas = yield* JocaRotinas.JocaRotinas;
  return yield* rotinas.propor({
    proposal: { operation: "create", routineId: null, draft, before: null, threadId: null },
  });
});

/** The owner answers what the notice shows now. */
const responder = Effect.fnUntraced(function* (
  input: Omit<JocaNoticeDecideInput, "seen">,
  aparelho?: string,
) {
  const aviso = yield* (yield* JocaAvisos.JocaAvisos).obter(input.id);
  const rotinas = yield* JocaRotinas.JocaRotinas;
  return yield* rotinas.decidirAviso({ ...input, seen: pedidoDoAviso(aviso) }, aparelho);
});

it.effect("creates a routine only when the owner approves the card, with full access", () => {
  const { sts, correr } = montar({ pendente: false });
  return correr(
    Effect.gen(function* () {
      const rotinas = yield* JocaRotinas.JocaRotinas;
      const { noticeId } = yield* proporCriar;
      assert.strictEqual(sts.upserts.length, 0);
      const aviso = yield* responder({ id: noticeId, decision: "approve" });
      assert.strictEqual(aviso.status, "approved");
      assert.strictEqual(sts.upserts.length, 1);
      assert.strictEqual(sts.upserts[0]!.runtimeMode, "full-access");
      const snapshot = yield* rotinas.listar;
      const criada = snapshot.routines.find((routine) => routine.name === "Página");
      assert.strictEqual(criada?.check, "page");
      assert.strictEqual(criada?.blocked, null);
      const outra = yield* responder({ id: noticeId, decision: "approve" }).pipe(Effect.flip);
      assert.strictEqual(outra.reason, "conflict");
    }),
  );
});

it.effect("an hour is the person's, not the computer's, for alarms and for routines", () => {
  const { sts, correr } = montar({
    pendente: false,
    assistentes: [ana],
    fuso: "Pacific/Auckland",
  });
  return correr(
    Effect.gen(function* () {
      const rotinas = yield* JocaRotinas.JocaRotinas;
      const { rings } = yield* rotinas.criarAlarme({
        draft: {
          ...draft,
          check: { kind: "always" },
          schedule: { type: "once", runAt: "2027-07-01T18:00" },
        },
        assistantId: ana.assistantId,
        threadId,
      });
      const { schedule } = sts.upserts[0]!;
      assert.strictEqual(
        schedule.type === "once" ? Date.parse(schedule.runAt) : 0,
        Date.parse("2027-07-01T06:00:00Z"),
      );
      assert.include(rings, "às 18:00, hora ");
      const { noticeId } = yield* rotinas.propor({
        proposal: {
          operation: "create",
          routineId: null,
          draft: { ...draft, schedule: { type: "fixed_time", timeOfDay: "18:00" } },
          before: null,
          threadId: null,
        },
        assistantId: ana.assistantId,
      });
      yield* responder({ id: noticeId, decision: "approve" });
      assert.deepInclude(sts.upserts[1]?.schedule, {
        timeOfDay: "18:00",
        timeZone: "Pacific/Auckland",
      });
    }),
  );
});

it.effect("sets an alarm for its assistant at once, and it speaks in the assistant's chat", () => {
  const { sts, correr } = montar({ pendente: false, assistentes: [ana] });
  return correr(
    Effect.gen(function* () {
      const rotinas = yield* JocaRotinas.JocaRotinas;
      const alarme = {
        name: "Dentista",
        instructions: "Lembra-me do dentista.",
        schedule: { type: "once" as const, runAt: "2027-07-01T09:00" },
        check: { kind: "always" as const },
      };
      const { id } = yield* rotinas.criarAlarme({
        draft: alarme,
        assistantId: ana.assistantId,
        threadId,
      });
      assert.deepInclude(sts.upserts[0], {
        assistantId: ana.assistantId,
        delivery: "message",
        projectId: ana.projectId,
      });
      const guardado = (yield* rotinas.listar).routines.find((routine) => routine.id === id);
      assert.deepInclude(guardado, { assistantId: ana.assistantId, run: "message" });
      // The assistant gave no offset: nine in the morning is the person's, never UTC's.
      const hora = guardado?.schedule.type === "once" ? guardado.schedule.runAt : "";
      assert.match(hora, /[+-]\d{2}:\d{2}$/);
      assert.strictEqual(Date.parse(hora), Date.parse("2027-07-01T09:00"));
      const desconhecido = yield* rotinas
        .criarAlarme({ draft: alarme, assistantId: AssistantId.make("rui"), threadId })
        .pipe(Effect.flip);
      assert.strictEqual(desconhecido.reason, "not-found");
      const repete = yield* rotinas
        .criarAlarme({ draft, assistantId: ana.assistantId, threadId })
        .pipe(Effect.flip);
      assert.strictEqual(repete.reason, "invalid");
    }),
  );
});

it.effect("done at once, a routine has no more access than the chat that made it", () => {
  const noChat = (id: ThreadId, projectId: ProjectId, runtimeMode: RuntimeMode) =>
    [id, { ...liveThreadShell(id, { runtimeMode }), projectId }] as const;
  const noutraPasta = ThreadId.make("thread:noutra-pasta");
  const { sts, correr } = montar({
    pendente: false,
    assistentes: [ana],
    chats: new Map([
      noChat(ana.mainThreadId, ana.projectId, "full-access"),
      noChat(threadId, ana.projectId, "approval-required"),
      noChat(noutraPasta, projectId, "auto-accept-edits"),
    ]),
  });
  return correr(
    Effect.gen(function* () {
      const rotinas = yield* JocaRotinas.JocaRotinas;
      const criar = (threadId: ThreadId) =>
        rotinas.aplicar({
          proposal: { operation: "create", routineId: null, draft, before: null, threadId },
          assistantId: ana.assistantId,
        });
      const id = yield* criar(ana.mainThreadId);
      assert.strictEqual(sts.tarefas.get(id)?.runtimeMode, "full-access");
      assert.strictEqual(sts.tarefas.get(yield* criar(threadId))?.runtimeMode, "approval-required");
      assert.strictEqual(
        sts.tarefas.get(yield* criar(noutraPasta))?.runtimeMode,
        "auto-accept-edits",
      );
      // What the person chose for a routine is not the assistant's to raise.
      sts.tarefas.set(id, { ...sts.tarefas.get(id)!, runtimeMode: "approval-required" });
      const mudar = { routineId: id, before: draft, threadId: ana.mainThreadId };
      yield* rotinas.aplicar({
        proposal: { ...mudar, operation: "update", draft: { ...draft, name: "Outra" } },
        assistantId: ana.assistantId,
      });
      assert.deepInclude(sts.tarefas.get(id), { title: "Outra", runtimeMode: "approval-required" });
      yield* rotinas.aplicar({
        proposal: { ...mudar, operation: "delete", draft: null },
        assistantId: ana.assistantId,
      });
      assert.isFalse(sts.tarefas.has(id));
      assert.deepStrictEqual(yield* (yield* JocaAvisos.JocaAvisos).todos, []);
    }),
  );
});

it.effect.each([
  ["pt-PT", "approval-required", "Pede-te antes de correr comandos e de mudar ficheiros."],
  ["pt-PT", "auto-accept-edits", "Muda ficheiros sozinho e pede-te antes de outras ações."],
  ["pt-PT", "auto", "O fornecedor aprova as ações normais e pede-te as outras"],
  ["pt-PT", "full-access", "Faz sozinho o que as instruções dizem, sem te pedir."],
  ["en", "approval-required", "It asks you before running commands and changing files."],
  ["en", "auto-accept-edits", "It changes files on its own and asks you before other actions."],
  ["en", "auto", "The provider approves routine actions and asks you about the rest"],
  ["en", "full-access", "It does what the instructions say on its own, without asking you."],
] as const)("the card says what a routine asks, in %s and %s", ([lingua, modo, frase]) => {
  const chat = (id: ThreadId, runtimeMode: RuntimeMode) =>
    [id, { ...liveThreadShell(id, { runtimeMode }), projectId: ana.projectId }] as const;
  const outro = modo === "full-access" ? "approval-required" : "full-access";
  const { sts, correr } = montar({
    pendente: false,
    lingua,
    assistentes: [ana],
    chats: new Map([chat(ana.mainThreadId, outro), chat(threadId, modo)]),
  });
  return correr(
    Effect.gen(function* () {
      const rotinas = yield* JocaRotinas.JocaRotinas;
      const avisos = yield* JocaAvisos.JocaAvisos;
      const cartao = (proposal: Partial<JocaRoutineProposal>) =>
        rotinas
          .propor({
            proposal: {
              operation: "create",
              routineId: null,
              draft,
              before: null,
              threadId,
              ...proposal,
            },
            assistantId: ana.assistantId,
          })
          .pipe(Effect.flatMap(({ noticeId }) => avisos.obter(noticeId)));
      const criar = yield* cartao({});
      assert.include(criar.body, frase);
      assert.notInclude(criar.body, "Lê e prepara sozinho");

      // A change keeps the routine's own mode, whatever the chat that asks for it.
      yield* responder({ id: criar.id, decision: "approve" });
      const [feita] = sts.tarefas.values();
      const mudar = { operation: "update", routineId: feita!.id, before: draft } as const;
      const pelaOutra = yield* cartao({ ...mudar, threadId: ana.mainThreadId });
      assert.include(pelaOutra.body, frase);
      // A message is said in the permanent chat, in its mode.
      const mensagem = yield* cartao({ draft: { ...draft, run: "message" } });
      assert.notInclude(mensagem.body, frase);

      const apagar = yield* cartao({ ...mudar, operation: "delete", draft: null });
      assert.notMatch(apagar.body, /Modo:|Mode:/u);
    }),
  );
});

it.effect("a change keeps the model and whether it is on, and the card says both", () => {
  const { sts, correr } = montar({ pendente: false, assistentes: [ana] });
  return correr(
    Effect.gen(function* () {
      const rotinas = yield* JocaRotinas.JocaRotinas;
      const avisos = yield* JocaAvisos.JocaAvisos;
      const criada = yield* rotinas.propor({
        proposal: { operation: "create", routineId: null, draft, before: null, threadId: null },
        assistantId: ana.assistantId,
      });
      yield* responder({ id: criada.noticeId, decision: "approve" });
      const [antes] = sts.tarefas.values();
      const outra = { ...antes!.modelSelection, model: "outro-modelo" };
      const strategy = { type: "root" as const };
      sts.tarefas.set(antes!.id, { ...antes!, enabled: false, modelSelection: outra });
      const { noticeId } = yield* rotinas.propor({
        proposal: {
          operation: "update",
          routineId: antes!.id,
          draft: { ...draft, schedule: { type: "fixed_time", timeOfDay: "18:00" } },
          before: draft,
          threadId,
        },
        assistantId: ana.assistantId,
      });
      const { body } = yield* avisos.obter(noticeId);
      assert.include(body, "Volta a correr: não");
      assert.include(body, "Modelo: outro-modelo");
      yield* responder({ id: noticeId, decision: "approve" });
      assert.deepInclude(sts.tarefas.get(antes!.id), {
        enabled: false,
        modelSelection: outra,
        workspaceStrategy: strategy,
        schedule: { type: "fixed_time", timeOfDay: "18:00" },
      });
    }),
  );
});

it.effect("a routine turned off for its cost asks once, and yes turns it on as it was", () => {
  const { sts, correr } = montar({ pendente: false, assistentes: [ana] });
  return correr(
    Effect.gen(function* () {
      const rotinas = yield* JocaRotinas.JocaRotinas;
      const avisos = yield* JocaAvisos.JocaAvisos;
      const { noticeId } = yield* rotinas.propor({
        proposal: { operation: "create", routineId: null, draft, before: null, threadId: null },
        assistantId: ana.assistantId,
      });
      yield* responder({ id: noticeId, decision: "approve" });
      const [antes] = sts.tarefas.values();
      const suspender = rotinas.suspender({ id: antes!.id, motivo: "Gastou 9 vezes o costume." });
      yield* suspender;
      yield* suspender;
      assert.strictEqual(sts.tarefas.get(antes!.id)?.enabled, false);
      const abertos = (yield* avisos.todos).filter(
        (aviso) => aviso.status === "open" && aviso.source.type === "routine",
      );
      assert.deepStrictEqual(
        abertos.map((aviso) => [aviso.body, aviso.assistantId]),
        [["Gastou 9 vezes o costume.", ana.assistantId]],
      );
      yield* responder({ id: abertos[0]!.id, decision: "approve" });
      assert.deepStrictEqual(sts.tarefas.get(antes!.id), antes);
    }),
  );
});

it.effect(
  "a task that is nobody's routine asks too when it is stopped, and yes turns it on",
  () => {
    const { sts, correr } = montar({ pendente: false });
    return correr(
      Effect.gen(function* () {
        const rotinas = yield* JocaRotinas.JocaRotinas;
        const avisos = yield* JocaAvisos.JocaAvisos;
        const criada = yield* proporCriar;
        yield* responder({ id: criada.noticeId, decision: "approve" });
        const [antes] = sts.tarefas.values();
        const avulsa = { ...antes!, id: ScheduledTaskId.make("avulsa"), assistantId: undefined };
        sts.tarefas.set(avulsa.id, avulsa);
        yield* rotinas.suspender({ id: avulsa.id, motivo: "Correu 20 vezes." });
        assert.strictEqual(sts.tarefas.get(avulsa.id)?.enabled, false);
        const aviso = (yield* avisos.todos).find(
          ({ source }) => source.type === "routine" && source.routineId === avulsa.id,
        );
        assert.strictEqual(aviso?.body, "Correu 20 vezes.");
        yield* responder({ id: aviso!.id, decision: "approve" });
        assert.strictEqual(sts.tarefas.get(avulsa.id)?.enabled, true);
      }),
    );
  },
);

it.effect("changes nothing on decline or after the card expired", () => {
  const { sts, correr } = montar({ pendente: false });
  return correr(
    Effect.gen(function* () {
      const recusada = yield* proporCriar;
      assert.strictEqual(
        (yield* responder({ id: recusada.noticeId, decision: "decline" })).status,
        "declined",
      );
      const expirada = yield* proporCriar;
      yield* TestClock.adjust("25 hours");
      const erro = yield* responder({ id: expirada.noticeId, decision: "approve" }).pipe(
        Effect.flip,
      );
      assert.strictEqual(erro.reason, "conflict");
      assert.strictEqual(sts.upserts.length, 0);
    }),
  );
});

// M2: the server can die between doing it and closing the card, and the person answers again.
it.effect("never makes a second routine out of the same proposal", () => {
  const { sts, correr } = montar({ pendente: false });
  return correr(
    Effect.gen(function* () {
      const avisos = yield* JocaAvisos.JocaAvisos;
      const { noticeId } = yield* proporCriar;
      yield* responder({ id: noticeId, decision: "approve" });
      yield* avisos.atualizar(noticeId, (aviso) => ({ ...aviso, status: "open" }));
      yield* responder({ id: noticeId, decision: "approve" });
      assert.strictEqual(sts.tarefas.size, 1);
    }),
  );
});

it.effect("takes one answer when two devices answer at the same time", () => {
  const { sts, correr } = montar({ pendente: false });
  return correr(
    Effect.gen(function* () {
      const { noticeId } = yield* proporCriar;
      const respostas = yield* Effect.all(
        [
          responder({ id: noticeId, decision: "approve" }).pipe(Effect.result),
          responder({ id: noticeId, decision: "decline" }).pipe(Effect.result),
        ],
        { concurrency: "unbounded" },
      );
      // Which device gets there first is not fixed; only that one does.
      const resultados = respostas.map((resposta) =>
        Result.isSuccess(resposta) ? resposta.success.status : resposta.failure.reason,
      );
      assert.strictEqual(resultados.filter((resultado) => resultado === "conflict").length, 1);
      assert.strictEqual(sts.upserts.length, resultados.includes("approved") ? 1 : 0);
    }),
  );
});

it.effect("a slow answer on one notice holds back no other one", () => {
  const { correr } = montar({ pendente: false });
  return correr(
    Effect.gen(function* () {
      const avisos = yield* JocaAvisos.JocaAvisos;
      const criar = (chave: string) =>
        avisos.criar({
          kind: "needsYou",
          title: "Parar a rotina?",
          body: "",
          urgent: false,
          source: { type: "routine" },
          action: { type: "longRun", threadId: ThreadId.make(chave), runId: RunId.make(chave) },
          chave: `longRun:${chave}`,
        });
      const lento = yield* criar("lento");
      const rapido = yield* criar("rapido");
      const comecou = yield* Deferred.make<void>();
      const libertar = yield* Deferred.make<void>();
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          registarDecisor("longRun", ({ aviso }) =>
            aviso.id === lento.id
              ? Deferred.succeed(comecou, undefined).pipe(Effect.andThen(Deferred.await(libertar)))
              : Effect.void,
          ),
        ),
        (tirar) => Effect.sync(tirar),
      );
      const primeiro = yield* Effect.forkScoped(responder({ id: lento.id, decision: "approve" }));
      yield* Deferred.await(comecou);
      // With one lock for every notice this never returns.
      const segundo = yield* responder({ id: rapido.id, decision: "decline" });
      assert.strictEqual(segundo.status, "declined");
      yield* Deferred.succeed(libertar, undefined);
      assert.strictEqual((yield* Fiber.join(primeiro)).status, "approved");
    }).pipe(Effect.scoped),
  );
});

it.effect("closes a permission request from before 1.1.4, which nothing waits for", () => {
  const { correr } = montar({ pendente: false });
  return correr(
    Effect.gen(function* () {
      const avisos = yield* JocaAvisos.JocaAvisos;
      const { id } = yield* avisos.criar({
        kind: "needsYou",
        title: "Enviar o email?",
        body: "",
        urgent: true,
        source: { type: "routine" },
        action: {
          type: "permission",
          requestId: "enviar",
          assistantId: ana.assistantId,
          canAlways: true,
        },
      });
      const erro = yield* responder({ id, decision: "approve" }).pipe(Effect.flip);
      assert.strictEqual(erro.reason, "conflict");
      assert.strictEqual((yield* avisos.obter(id)).status, "expired");
    }),
  );
});

it.effect("an answer to a request the notice no longer shows decides nothing", () => {
  const { correr } = montar({ pendente: false });
  const recebidos: Array<string> = [];
  const pedido = (firstDueAt: string) => ({
    type: "missed" as const,
    taskId: ScheduledTaskId.make("task-1"),
    firstDueAt,
  });
  const [antes, depois] = ["2026-12-01T09:00:00.000Z", "2026-12-02T09:00:00.000Z"] as const;
  return correr(
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          registarDecisor("missed", ({ aviso, decision }) =>
            Effect.sync(() => {
              if (aviso.action?.type === "missed") {
                recebidos.push(`${aviso.action.firstDueAt} ${decision}`);
              }
            }),
          ),
        ),
        (tirar) => Effect.sync(tirar),
      );
      const avisos = yield* JocaAvisos.JocaAvisos;
      const rotinas = yield* JocaRotinas.JocaRotinas;
      const { id } = yield* avisos.criar({
        kind: "needsYou",
        title: "Correr agora?",
        body: "",
        urgent: true,
        source: { type: "routine" },
        action: pedido(antes),
      });
      const visto = pedidoDoAviso(yield* avisos.obter(id));
      // Answered on another device, so the notice moved on to the next request.
      yield* avisos.atualizar(id, (aviso) => ({ ...aviso, action: pedido(depois) }));
      for (const decision of ["approve", "decline"] as const) {
        const erro = yield* rotinas.decidirAviso({ id, seen: visto, decision }).pipe(Effect.flip);
        assert.strictEqual(erro.reason, "conflict");
      }
      assert.deepStrictEqual(recebidos, []);
      assert.strictEqual((yield* avisos.obter(id)).status, "open");
      yield* responder({ id, decision: "decline" });
      assert.deepStrictEqual(recebidos, [`${depois} decline`]);
    }).pipe(Effect.scoped),
  );
});

// G1: whatever sends the answer (a notification, a link, an old app), only the card's confirm step
// approves these.
it.effect.each(["pay", "buy", "delete"] as const)(
  "approves a rule to %s only from the confirm step",
  (actionKind) => {
    const { correr, decisoesDeRegras } = montar({ pendente: false });
    return correr(
      Effect.gen(function* () {
        const avisos = yield* JocaAvisos.JocaAvisos;
        const { id } = yield* avisos.criar({
          kind: "needsYou",
          title: "O assistente pede",
          body: "terminal: rm -rf rascunhos",
          urgent: true,
          source: { type: "rule" },
          action: { type: "rule", requestId: "regra-1", threadId, actionKind },
        });
        const erro = yield* responder({ id, decision: "approve" }).pipe(Effect.flip);
        assert.strictEqual(erro.reason, "invalid");
        assert.deepStrictEqual(decisoesDeRegras, []);
        assert.strictEqual((yield* avisos.obter(id)).status, "open");
        const aprovado = yield* responder({ id, decision: "approve", confirmed: true });
        assert.strictEqual(aprovado.status, "approved");
        assert.strictEqual(decisoesDeRegras.length, 1);
      }),
    );
  },
);

it.effect("refuses to approve from the notice a request it does not show whole", () => {
  const { correr, decisoesDeRegras } = montar({ pendente: true });
  return correr(
    Effect.gen(function* () {
      const avisos = yield* JocaAvisos.JocaAvisos;
      const pedir = (
        body: string,
        action: JocaNotice["action"] & object,
        resto: { readonly incomplete?: true } = {},
      ) =>
        avisos.criar({
          kind: "needsYou",
          title: "Aprovar?",
          body,
          urgent: true,
          source: { type: "rule" },
          action,
          ...resto,
        });
      const regra = { type: "rule", requestId: "r", threadId, actionKind: "publish" } as const;
      for (const { id, incomplete } of [
        yield* pedir("x".repeat(20_001), { type: "approval", threadId, requestId }),
        yield* pedir("git push …", regra, { incomplete: true }),
      ]) {
        assert.strictEqual(incomplete, true);
        for (const confirmed of [false, true]) {
          const erro = yield* responder({ id, decision: "approve", confirmed }).pipe(Effect.flip);
          assert.strictEqual(erro.reason, "invalid");
        }
        assert.strictEqual((yield* avisos.obter(id)).status, "open");
      }
      assert.deepStrictEqual(decisoesDeRegras, []);

      // Longer than the notice's own text, or with something hidden: whoever answers reads all of it
      // first, on the device that answers.
      const inteiros = yield* abrirInteiros;
      const comprido = `${"x".repeat(1300)} && git push fim`;
      const tapado = "token=~/Documentos; git push && rm -rf $token";
      for (const [comando, action, hidden] of [
        [comprido, regra, "cut"],
        [tapado, { ...regra, requestId: "r2" }, "masked"],
        [tapado, { type: "approval", threadId, requestId }, "masked"],
      ] as const) {
        const aviso = yield* pedir(comando, action);
        assert.include(aviso, { hidden, incomplete: true });
        const sim = { id: aviso.id, decision: "approve", confirmed: true } as const;
        const semProva = yield* responder(sim, "pc").pipe(Effect.flip);
        // A request only cut has no button to press: answering again is what works.
        assert.include(semProva.detail, "Answer again");
        assert.include(semProva.detail, "Show all");
        const lido = yield* inteiros.mostrar(action.requestId, "pc");
        assert.strictEqual(lido?.text, comando);
        const { proof } = lido!;
        yield* responder({ ...sim, proof }, "telemovel").pipe(Effect.flip);
        assert.strictEqual((yield* avisos.obter(aviso.id)).status, "open");
        assert.strictEqual((yield* responder({ ...sim, proof }, "pc")).status, "approved");
        // Answered: nothing keeps it.
        assert.isUndefined((yield* avisos.obter(aviso.id)).hidden);
        assert.isNull(yield* inteiros.mostrar(action.requestId, "pc"));
      }
      const paraRecusar = yield* pedir(tapado, { ...regra, requestId: "r3" });
      const recusado = yield* responder({ id: paraRecusar.id, decision: "decline" });
      assert.strictEqual(recusado.status, "declined");
    }),
  );
});

it.effect("keeps a request readable for as long as its own notice waits", () => {
  const { correr } = montar({ pendente: true });
  return correr(
    Effect.gen(function* () {
      const avisos = yield* JocaAvisos.JocaAvisos;
      const inteiros = yield* abrirInteiros;
      const comando = "token=~/Documentos; git push && rm -rf $token";
      const pedir = (id: string, expiresAt?: string) =>
        avisos.criar({
          kind: "needsYou",
          title: "Aprovar?",
          body: comando,
          urgent: true,
          source: { type: "system", chat: true },
          action: { type: "approval", threadId, requestId: RuntimeRequestId.make(id) },
          ...(expiresAt === undefined ? {} : { expiresAt }),
        });
      // A chat's request has no time limit of its own. `requestId` is the one still pending.
      const doChat = yield* pedir(requestId);
      yield* pedir("com-prazo", DateTime.formatIso(DateTime.add(yield* DateTime.now, { days: 1 })));
      yield* TestClock.adjust("3 days");
      assert.isNull(yield* inteiros.mostrar("com-prazo", "pc"));
      const lido = yield* inteiros.mostrar(requestId, "pc");
      assert.strictEqual(lido?.text, comando);
      const resposta = { id: doChat.id, decision: "approve", proof: lido!.proof } as const;
      assert.strictEqual((yield* responder(resposta, "pc")).status, "approved");
      assert.isNull(yield* inteiros.mostrar(requestId, "pc"));
    }),
  );
});

it.effect("accepts a routine's request only through the owner's approval, while it waits", () => {
  const pendente = montar({ pendente: true });
  const resolvido = montar({ pendente: false });
  const aprovar = Effect.gen(function* () {
    const avisos = yield* JocaAvisos.JocaAvisos;
    const aviso = yield* avisos.criar({
      kind: "needsYou",
      title: "Aprovar?",
      body: "",
      urgent: true,
      source: { type: "routine" },
      action: { type: "approval", threadId, requestId },
    });
    return yield* responder({ id: aviso.id, decision: "approve" }).pipe(Effect.result);
  });
  return Effect.gen(function* () {
    const certo = yield* pendente.correr(aprovar);
    assert.isTrue(Result.isSuccess(certo));
    assert.deepStrictEqual(
      pendente.despachos.map((despacho) => [despacho.type, despacho.decision]),
      [["runtime-request.respond", "accept"]],
    );
    const tarde = yield* resolvido.correr(aprovar);
    assert.isTrue(Result.isFailure(tarde) && tarde.failure.reason === "conflict");
    assert.strictEqual(resolvido.despachos.length, 0);
  });
});

it.effect("seeds the made routines off, once, and never brings a deleted one back", () => {
  const { sts, correr } = montar({ pendente: false });
  return correr(
    Effect.gen(function* () {
      const rotinas = yield* JocaRotinas.JocaRotinas;
      const primeira = yield* rotinas.listar;
      assert.deepStrictEqual(
        primeira.routines.map((routine) => [routine.preset, routine.enabled, routine.blocked]),
        [
          ["workers", false, null],
          ["email", false, "missing-credential"],
          ["morning", false, null],
          ["orders", false, "missing-credential"],
        ],
      );
      assert.isTrue(sts.upserts.every((upsert) => upsert.runtimeMode === "full-access"));
      const vigia = primeira.routines.find((routine) => routine.preset === "workers")!;
      sts.tarefas.delete(vigia.id);
      const segunda = yield* rotinas.listar;
      assert.strictEqual(sts.upserts.length, 4);
      assert.deepStrictEqual(
        segunda.routines.map((routine) => routine.preset),
        ["email", "morning", "orders"],
      );
      assert.isTrue(segunda.routines.every((routine) => routine.nextRunAt !== null));
    }),
  );
});

// JOCA: TAREFAS
it.effect("seeds the task routine once a service is connected, named after it", () => {
  const { segredos, correr } = montar({ pendente: false });
  const cofre = Layer.mock(ServerSecretStore.ServerSecretStore)({
    get: (nome) => Effect.succeed(Option.fromNullishOr(segredos.get(nome))),
  });
  const ligacao = [
    '{"versao":1,"id":"tasks-gestor","nome":"Gestor",',
    '"endereco":"https://tarefas.example.com/api/v1","ficha":"ficha"}',
  ].join("");
  return correr(
    Effect.gen(function* () {
      segredos.set(SEGREDO_DAS_TAREFAS, new TextEncoder().encode(ligacao));
      yield* carregarLigacao.pipe(Effect.provide(cofre));
      const lista = yield* (yield* JocaRotinas.JocaRotinas).listar;
      const tarefas = lista.routines.find((routine) => routine.preset === "tasks");
      assert.deepStrictEqual(
        [tarefas?.name, tarefas?.enabled, lista.tasksService],
        ["Tarefas de Gestor", false, { name: "Gestor" }],
      );
    }).pipe(
      // The connection is kept in memory for the whole file.
      Effect.ensuring(
        Effect.suspend(() => {
          segredos.delete(SEGREDO_DAS_TAREFAS);
          return carregarLigacao.pipe(Effect.provide(cofre));
        }),
      ),
    ),
  );
});

// JOCA: TAREFAS
it.effect("keeps a routine of a kind it does not know, stopped and asking for a connection", () => {
  const { correr } = montar({ pendente: false });
  return correr(
    Effect.gen(function* () {
      const rotinas = yield* JocaRotinas.JocaRotinas;
      const [primeira] = (yield* rotinas.listar).routines;
      const fileSystem = yield* FileSystem.FileSystem;
      const ficheiro = yield* pastaDoJoca("rotinas", `${primeira!.id}.json`);
      const guardada = JSON.parse(yield* fileSystem.readFileString(ficheiro));
      yield* fileSystem.writeFileString(
        ficheiro,
        JSON.stringify({
          ...guardada,
          preset: "gestor-antigo",
          check: { kind: "gestor-antigo", overdue: false },
        }),
      );
      const depois = (yield* rotinas.listar).routines.find(({ id }) => id === primeira!.id);
      assert.deepStrictEqual(
        [depois?.preset, depois?.blocked, depois?.config],
        [null, "missing-credential", undefined],
      );
      // Editing the task never drops the check this version cannot show.
      yield* rotinas.mudarVerificacao(primeira!.id, null);
      yield* rotinas.mudarVerificacao(primeira!.id, { check: { kind: "always" } });
      assert.include(
        yield* fileSystem.readFileString(ficheiro),
        '"check":{"kind":"gestor-antigo","overdue":false}',
      );
    }),
  );
});

// JOCA: LIMPO
it.effect("seeds the email routine off even when its credential is already stored", () => {
  const { segredos, correr } = montar({ pendente: false });
  segredos.set(JOCA_SECRET_NAMES.email, new TextEncoder().encode("{}"));
  return correr(
    Effect.gen(function* () {
      const rotinas = yield* JocaRotinas.JocaRotinas;
      const email = (yield* rotinas.listar).routines.find((routine) => routine.preset === "email");
      assert.deepStrictEqual([email?.enabled, email?.blocked], [false, null]);
    }),
  );
});

// JOCA: JOCA-V2
it.effect("changes where a routine's news goes and pauses it, only for JOCA's routines", () => {
  const { sts, correr } = montar({ pendente: false });
  return correr(
    Effect.gen(function* () {
      const rotinas = yield* JocaRotinas.JocaRotinas;
      const vigia = (yield* rotinas.listar).routines.find(
        (routine) => routine.preset === "workers",
      )!;
      assert.strictEqual(vigia.delivery, "notice");
      const entregue = yield* rotinas.mudarEntrega(vigia.id, "both");
      assert.strictEqual(entregue.routines.find((r) => r.id === vigia.id)?.delivery, "both");
      const pausada = yield* rotinas.ligar(vigia.id, false);
      assert.strictEqual(pausada.routines.find((r) => r.id === vigia.id)?.enabled, false);
      assert.strictEqual(sts.tarefas.get(vigia.id)?.enabled, false);
      const outra = ScheduledTaskId.make("task-alheia");
      assert.strictEqual((yield* rotinas.ligar(outra, true).pipe(Effect.flip)).reason, "not-found");
      assert.strictEqual(
        (yield* rotinas.mudarEntrega(outra, "chat").pipe(Effect.flip)).reason,
        "not-found",
      );
    }),
  );
});

// JOCA: MOVEL-JOCA
it.effect("seeds nothing when JOCA lives on another machine", () => {
  const { sts, correr } = montar({ pendente: false, cofreNoutraMaquina: true });
  return correr(
    Effect.gen(function* () {
      const rotinas = yield* JocaRotinas.JocaRotinas;
      assert.deepStrictEqual((yield* rotinas.listar).routines, []);
      assert.deepStrictEqual(sts.upserts, []);
    }),
  );
});

it.effect("keeps every credential out of the snapshot and turns the email routine on", () => {
  const { sts, segredos, correr } = montar({ pendente: false });
  return correr(
    Effect.gen(function* () {
      const rotinas = yield* JocaRotinas.JocaRotinas;
      yield* rotinas.listar;
      const guardada = yield* rotinas.guardarCredencialDeRef({
        name: "openai",
        secretRef: SecretRef.make("ref-1"),
        threadId,
      });
      assert.deepStrictEqual(guardada, { saved: "openai" });
      const snapshot = yield* rotinas.listar;
      const texto = JSON.stringify(encodeSnapshot(snapshot));
      assert.notInclude(texto, CHAVE);
      assert.strictEqual(snapshot.credentials.openai, true);
      assert.deepStrictEqual(snapshot.decision, { chosen: "openai", effective: "openai" });
      assert.isTrue(segredos.has("joca-decisao-openai"));

      const email = yield* rotinas
        .guardarCredencialDeRef({ name: "email", secretRef: SecretRef.make("ref-2"), threadId })
        .pipe(Effect.flip);
      assert.notInclude(email.message, CHAVE);
      yield* Effect.provideService(
        rotinas.guardarCredencialDeRef({
          name: "email",
          secretRef: SecretRef.make("ref-3"),
          user: "dono@exemplo.test",
          threadId,
        }),
        SecretRequests.SecretRequests,
        SecretRequests.SecretRequests.of({
          consume: () => Effect.succeed("abcd efgh ijkl mnop"),
        } as never),
      );
      const ligada = (yield* rotinas.listar).routines.find((routine) => routine.preset === "email");
      assert.strictEqual(ligada?.enabled, true);
      assert.strictEqual(ligada?.blocked, null);
      assert.isTrue([...sts.tarefas.values()].some((task) => task.title === "Email importante"));
    }),
  );
});

it.effect("remembers the owner's votes in one memory entry", () => {
  const { memoria, correr } = montar({ pendente: false });
  return correr(
    Effect.gen(function* () {
      const avisos = yield* JocaAvisos.JocaAvisos;
      const rotinas = yield* JocaRotinas.JocaRotinas;
      const resumo = yield* avisos.criar({
        kind: "done",
        title: "Resumo da manhã",
        body: "",
        urgent: false,
        source: { type: "routine" },
        points: [
          { id: "p1", category: "email", text: "Fatura da luz", vote: null },
          { id: "p2", category: "email", text: "Newsletter", vote: null },
        ],
      });
      yield* rotinas.votar({ id: resumo.id, pointId: "p1", vote: "up" });
      const votado = yield* rotinas.votar({ id: resumo.id, pointId: "p2", vote: "down" });
      assert.deepStrictEqual(
        votado.points?.map((ponto) => ponto.vote),
        ["up", "down"],
      );
      assert.deepStrictEqual(memoria.entradas, [
        "Resumo da manhã — interessa: Fatura da luz; não interessa: Newsletter",
      ]);
    }),
  );
});

it.effect("hands a rule notice to the rules and logs the owner's decision", () => {
  const { decisoesDeRegras, registadas, despachos, correr } = montar({ pendente: false });
  return correr(
    Effect.gen(function* () {
      const avisos = yield* JocaAvisos.JocaAvisos;
      const novo = (requestId: string) =>
        avisos.criar({
          kind: "needsYou",
          title: "O JOCA pede para publicar",
          body: "pull_request_create",
          urgent: true,
          source: { type: "rule" },
          target: { environmentId: null, threadId },
          action: { type: "rule", requestId, threadId, actionKind: "publish" },
        });
      const sim = yield* novo("regra-1");
      const nao = yield* novo("regra-2");
      const aprovado = yield* responder({ id: sim.id, decision: "approve" });
      const recusado = yield* responder({ id: nao.id, decision: "decline" });
      assert.strictEqual(aprovado.status, "approved");
      assert.strictEqual(recusado.status, "declined");
      assert.deepStrictEqual(decisoesDeRegras, [
        { requestId: "regra-1", decision: "approve" },
        { requestId: "regra-2", decision: "decline" },
      ]);
      // A rule never answers a provider's request: that stays the routines' approval path.
      assert.strictEqual(despachos.length, 0);
      assert.deepStrictEqual(
        registadas.map((entrada) => [entrada.kind, entrada.origin.type, entrada.result]),
        [
          ["notice", "owner", "approved"],
          ["notice", "owner", "declined"],
        ],
      );
      assert.strictEqual(registadas[0]?.actionKind, "publish");
    }),
  );
});

it.effect("has nothing to decide on a spending-limit notice", () => {
  const { registadas, correr } = montar({ pendente: false });
  return correr(
    Effect.gen(function* () {
      const avisos = yield* JocaAvisos.JocaAvisos;
      const aviso = yield* avisos.criar({
        kind: "needsYou",
        title: "Teto do mês atingido",
        body: "50,00 EUR",
        urgent: true,
        source: { type: "spend" },
        action: { type: "spendLimit", cardId: "cartao-1" },
      });
      const erro = yield* responder({ id: aviso.id, decision: "approve" }).pipe(Effect.flip);
      assert.strictEqual(erro.reason, "invalid");
      assert.strictEqual((yield* avisos.obter(aviso.id)).status, "open");
      assert.strictEqual(registadas.length, 0);
    }),
  );
});

// JOCA: COFRE-SRV
it.effect("leaves card payments and devices to their own approval (COFRE-SRV)", () => {
  const { registadas, correr } = montar({ pendente: false });
  return correr(
    Effect.gen(function* () {
      const avisos = yield* JocaAvisos.JocaAvisos;
      for (const action of [
        { type: "payment" as const, paymentId: "p1" },
        { type: "approver" as const, enrollmentId: "e1" },
      ]) {
        const aviso = yield* avisos.criar({
          kind: "needsYou",
          title: "Aprovar pagamento",
          body: "12,50 EUR",
          urgent: true,
          source: { type: "payment" },
          action,
        });
        const erro = yield* responder({ id: aviso.id, decision: "approve" }).pipe(Effect.flip);
        assert.strictEqual(erro.reason, "invalid");
        assert.strictEqual((yield* avisos.obter(aviso.id)).status, "open");
      }
      assert.strictEqual(registadas.length, 0);
    }),
  );
});

// JOCA: ROT-TAREFAS — the owner sets a check on any scheduled task, at once and without a card.
it.effect("puts a check on an owner's task and takes it off again", () => {
  const { sts, correr } = montar({ pendente: false });
  return correr(
    Effect.gen(function* () {
      const rotinas = yield* JocaRotinas.JocaRotinas;
      const { task } = yield* Effect.flatMap(ScheduledTaskService.ScheduledTaskService, (servico) =>
        servico.upsert({
          title: "Encomendas",
          prompt: "Resume as encomendas novas.",
          enabled: true,
          schedule: { type: "interval", everyMs: 3_600_000 },
          projectId: ProjectId.make("project:loja"),
          workspaceStrategy: { type: "root" },
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
        }),
      ).pipe(Effect.provide(sts.layer));
      const config = {
        check: { kind: "gmail" as const, account: "personal" as never },
        delivery: "both" as const,
        maxPerHour: 2,
        stopWhen: { maxFires: 3 },
      };
      const com = (yield* rotinas.mudarVerificacao(task.id, config)).routines.find(
        (routine) => routine.id === task.id,
      );
      assert.deepStrictEqual(com?.config, config);
      assert.strictEqual(com?.delivery, "both");
      // The run takes the brake itself: nothing here is stuck.
      assert.strictEqual(com?.blocked, null);
      const sem = yield* rotinas.mudarVerificacao(task.id, null);
      assert.isUndefined(sem.routines.find((routine) => routine.id === task.id));
      const nenhuma = ScheduledTaskId.make("task-alheia");
      assert.strictEqual(
        (yield* rotinas.mudarVerificacao(nenhuma, config).pipe(Effect.flip)).reason,
        "not-found",
      );
    }),
  );
});

it.effect("keeps JOCA's own routine when its check comes off", () => {
  const { correr } = montar({ pendente: false });
  return correr(
    Effect.gen(function* () {
      const rotinas = yield* JocaRotinas.JocaRotinas;
      const vigia = (yield* rotinas.listar).routines.find(
        (routine) => routine.preset === "workers",
      )!;
      const depois = (yield* rotinas.mudarVerificacao(vigia.id, null)).routines.find(
        (routine) => routine.id === vigia.id,
      );
      assert.strictEqual(depois?.check, "always");
      assert.strictEqual(depois?.preset, "workers");
    }),
  );
});

// JOCA: TAREFAS
it.effect.each([
  ["brings back a routine of the connected service, never a second one", ["painel"], true],
  ["leaves stopped the routines it cannot tell apart, and makes none beside", ["a", "b"], false],
] as const)("%s", ([, tipos, volta]) => {
  const { segredos, sts, correr } = montar({ pendente: false });
  const cofre = Layer.mock(ServerSecretStore.ServerSecretStore)({
    get: (nome) => Effect.succeed(Option.fromNullishOr(segredos.get(nome))),
  });
  const ligacao = [
    '{"versao":1,"id":"tasks-gestor","nome":"Gestor",',
    '"endereco":"https://tarefas.example.com/api/v1","ficha":"ficha"}',
  ].join("");
  return correr(
    Effect.gen(function* () {
      const rotinas = yield* JocaRotinas.JocaRotinas;
      const feitas = (yield* rotinas.listar).routines;
      const fileSystem = yield* FileSystem.FileSystem;
      // Routines as another version saved them, before anything was connected.
      const antigas = feitas.slice(0, tipos.length);
      for (const [indice, { id }] of antigas.entries()) {
        const ficheiro = yield* pastaDoJoca("rotinas", `${id}.json`);
        const tipo = tipos[indice]!;
        yield* fileSystem.writeFileString(
          ficheiro,
          JSON.stringify({
            ...JSON.parse(yield* fileSystem.readFileString(ficheiro)),
            preset: tipo,
            // The made one names its service; two of unknown kinds have nothing but fields.
            check: volta ? { kind: tipo } : { kind: tipo, overdue: false },
            entregues: [`${tipo}:01:todo`],
          }),
        );
        if (volta) {
          const tarefa = sts.tarefas.get(id)!;
          sts.tarefas.set(id, { ...tarefa, title: "Tarefas do Gestor" });
        }
      }
      segredos.set(SEGREDO_DAS_TAREFAS, new TextEncoder().encode(ligacao));
      yield* carregarLigacao.pipe(Effect.provide(cofre));
      const depois = (yield* rotinas.listar).routines;
      assert.strictEqual(depois.length, feitas.length);
      assert.deepStrictEqual(
        depois.filter(({ preset }) => preset === "tasks").map(({ id, check }) => [id, check]),
        volta ? [[antigas[0]!.id, "tasks"]] : [],
      );
      if (volta) {
        const ficheiro = yield* pastaDoJoca("rotinas", `${antigas[0]!.id}.json`);
        assert.include(yield* fileSystem.readFileString(ficheiro), '"entregues":["tasks:01:todo"]');
      }
    }).pipe(
      // The connection is kept in memory for the whole file.
      Effect.ensuring(
        Effect.suspend(() => {
          segredos.delete(SEGREDO_DAS_TAREFAS);
          return carregarLigacao.pipe(Effect.provide(cofre));
        }),
      ),
    ),
  );
});
