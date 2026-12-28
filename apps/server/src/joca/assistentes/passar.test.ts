import { assert, it } from "@effect/vitest";
import {
  AssistantId,
  CommandId,
  EnvironmentId,
  MessageId,
  type OrchestrationV2BotOrigin,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type JocaAssistantsError,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import type * as McpToolkitSupport from "../../../testkit/McpToolkitSupport.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import { bancada } from "./bancada.testkit.ts";
import * as JocaGestao from "./gestao.ts";
import { perfilDaPasta } from "../assistente/perfil.ts";
import * as JocaAssistentes from "./JocaAssistentes.ts";
import { fazerPacote, type FonteDoPacote, lerPacote } from "./pacote.ts";
import * as JocaPassagem from "./passar.ts";
import * as JocaSkills from "./skills.ts";

const comMaquina = Effect.provide(
  JocaPassagem.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(JocaGestao.layer, JocaAssistentes.layer, JocaSkills.layer)),
    Layer.provideMerge(bancada()),
  ),
);
const id = AssistantId.make("0d9c1a52-8f0e-4b6e-9d53-5b1f6f0a7c11");

const criarBia = Effect.gen(function* () {
  const gestao = yield* JocaGestao.JocaAssistentesGestao;
  const assistentes = yield* JocaAssistentes.JocaAssistentes;
  const tarefas = yield* ScheduledTaskService.ScheduledTaskService;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const bia = yield* gestao.criar({
    requestId: id,
    name: "Bia",
    instructions: "Trata das encomendas.",
  });
  const pasta = yield* assistentes.secretaria(id);
  yield* fileSystem.writeFileString(path.join(pasta, "memoria", "notas.md"), "Gosta de chá.");
  for (const [n, role, text] of [
    [1, "user", "Quando chega a encomenda?"],
    [2, "assistant", "Na quinta."],
  ] as const) {
    yield* sql`
      INSERT INTO orchestration_v2_projection_messages
        (message_id, thread_id, role, streaming, created_at, updated_at, payload_json)
      VALUES (${MessageId.make(`m${n}`)}, ${bia.mainThreadId}, ${role}, 0,
        ${`2026-12-01T10:00:0${n}.000Z`}, ${`2026-12-01T10:00:0${n}.000Z`},
        json_object('text', ${text}))
    `;
  }
  yield* tarefas.upsert({
    title: "Ver encomendas",
    prompt: "Vê as encomendas.",
    enabled: true,
    schedule: { type: "interval", everyMs: 3_600_000 },
    projectId: bia.projectId!,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    assistantId: id,
  });
});

const rotinas = Effect.gen(function* () {
  const { tasks } = yield* (yield* ScheduledTaskService.ScheduledTaskService).list();
  return tasks
    .filter((task) => task.assistantId === id)
    .map(({ title, enabled }) => ({
      title,
      enabled,
    }));
});

const modos = Effect.gen(function* () {
  const { tasks } = yield* (yield* ScheduledTaskService.ScheduledTaskService).list();
  return tasks.filter((task) => task.assistantId === id).map(({ runtimeMode }) => runtimeMode);
});

const motivo = <A, R>(effect: Effect.Effect<A, JocaAssistantsError, R>) =>
  Effect.flip(effect).pipe(Effect.map((error) => error.reason));

it.effect("moves an assistant with its routines stopped, and never leaves two running", () =>
  Effect.gen(function* () {
    const pacote = yield* Effect.gen(function* () {
      yield* criarBia;
      const passagem = yield* JocaPassagem.JocaPassagem;
      const texto = yield* passagem.sair({ assistantId: id, toMachine: "Portátil" });
      assert.deepStrictEqual(yield* rotinas, [{ title: "Ver encomendas", enabled: false }]);
      assert.deepInclude((yield* passagem.estado(id)).passagem, {
        kind: "left",
        machine: "Portátil",
      });
      // The way back, when the other side never took it.
      assert.deepStrictEqual(yield* passagem.ligarRotinas(id), { started: 1, failed: 0 });
      assert.deepStrictEqual(yield* rotinas, [{ title: "Ver encomendas", enabled: true }]);
      assert.deepStrictEqual(yield* passagem.estado(id), { passagem: null, here: "present" });
      yield* passagem.sair({ assistantId: id, toMachine: "Portátil" });
      return yield* lerPacote(texto);
    }).pipe(comMaquina);

    yield* Effect.gen(function* () {
      const passagem = yield* JocaPassagem.JocaPassagem;
      const assistentes = yield* JocaAssistentes.JocaAssistentes;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      assert.strictEqual(yield* passagem.receber(pacote), id);
      const bia = yield* assistentes.obter(id);
      assert.deepInclude(bia, { name: "Bia", origin: "restored", state: "ready" });
      const pasta = yield* assistentes.secretaria(id);
      for (const [ficheiro, texto] of [
        ["INSTRUCOES.md", "Trata das encomendas.\n"],
        ["memoria/notas.md", "Gosta de chá."],
      ] as const) {
        assert.strictEqual(yield* fileSystem.readFileString(path.join(pasta, ficheiro)), texto);
      }
      const { messages } = yield* threads.getThreadRecords(bia.mainThreadId!, ["messages"]);
      assert.deepStrictEqual(
        messages.map(({ role, text }) => [role, text]),
        [
          ["user", "Quando chega a encomenda?"],
          ["assistant", "Na quinta."],
        ],
      );
      assert.deepStrictEqual(yield* rotinas, [{ title: "Ver encomendas", enabled: false }]);
      assert.deepInclude((yield* passagem.estado(id)).passagem, { kind: "arrived" });
      assert.strictEqual(yield* motivo(passagem.receber(pacote)), "conflict");
      assert.deepStrictEqual(yield* passagem.ligarRotinas(id), { started: 1, failed: 0 });
      assert.deepStrictEqual(yield* rotinas, [{ title: "Ver encomendas", enabled: true }]);
    }).pipe(comMaquina);
  }),
);

it.effect("a routine that comes from an app before 1.1.4 gets full access", () =>
  Effect.gen(function* () {
    const pacote = yield* Effect.gen(function* () {
      yield* criarBia;
      const passagem = yield* JocaPassagem.JocaPassagem;
      return yield* lerPacote(yield* passagem.sair({ assistantId: id, toMachine: "Portátil" }));
    }).pipe(comMaquina);
    yield* Effect.gen(function* () {
      yield* (yield* JocaPassagem.JocaPassagem).receber({ ...pacote, app: "1.1.0" });
      assert.deepStrictEqual(yield* modos, ["full-access"]);
    }).pipe(comMaquina);
  }),
);

it.effect("stops its routines when the other computer turns it on, and says where it is", () =>
  Effect.gen(function* () {
    const passagem = yield* JocaPassagem.JocaPassagem;
    const outro = EnvironmentId.make("env-portatil");
    const parar = passagem.parar({
      assistantId: id,
      toMachine: "Portátil",
      toEnvironmentId: outro,
    });
    // Nothing of it here: nothing to stop.
    yield* parar;
    assert.deepStrictEqual(yield* passagem.estado(id), { passagem: null, here: "absent" });
    yield* criarBia;
    yield* parar;
    assert.deepStrictEqual(yield* rotinas, [{ title: "Ver encomendas", enabled: false }]);
    assert.deepInclude((yield* passagem.estado(id)).passagem, {
      kind: "left",
      environment: outro,
    });
    assert.deepStrictEqual(yield* passagem.ligarRotinas(id), { started: 1, failed: 0 });
    assert.deepStrictEqual(yield* rotinas, [{ title: "Ver encomendas", enabled: true }]);
  }).pipe(comMaquina),
);

it.effect("takes no messages here once it moved, until it is turned on again", () =>
  Effect.gen(function* () {
    yield* criarBia;
    const passagem = yield* JocaPassagem.JocaPassagem;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    let n = 0;
    const escrever = Effect.gen(function* () {
      const { mainThreadId } = yield* assistentes.obter(id);
      n += 1;
      yield* threads.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`escrever-${n}`),
        messageId: MessageId.make(`escrita-${n}`),
        threadId: mainThreadId!,
        text: "Olá",
        attachments: [],
        createdBy: "user",
        creationSource: "web",
        dispatchMode: { type: "queue_after_active" },
      });
    });
    const recusa = Effect.flip(escrever).pipe(
      Effect.map(
        (error) => `${error._tag} ${error.message} ${"cause" in error ? String(error.cause) : ""}`,
      ),
    );
    const marca = Effect.gen(function* () {
      const [retrato] = yield* assistentes.mudancas.pipe(Stream.take(1), Stream.runCollect);
      return retrato?.assistants[0]?.moved;
    });
    const para = { assistantId: id, toMachine: "Portátil" };
    const pacote = yield* lerPacote(yield* passagem.sair(para));
    // From before the package is made: what it wrote meanwhile would not go.
    assert.include(yield* recusa, "arrived on Portátil");
    // A refusal known to have sent nothing: the files that came with the message are let go.
    assert.include(yield* recusa, "OrchestratorThreadMovedError");
    // Nothing says the other machine has it until it asks for the routines to stay stopped.
    assert.deepStrictEqual(yield* marca, { kind: "left", machine: "Portátil", unconfirmed: true });

    yield* passagem.parar(para);
    assert.include(yield* recusa, "moved to Portátil");
    assert.deepStrictEqual(yield* marca, { kind: "left", machine: "Portátil" });
    assert.strictEqual(yield* motivo(passagem.sair(para)), "conflict");
    yield* passagem.ligarRotinas(id);
    yield* escrever;
    assert.isUndefined(yield* marca);
    assert.deepStrictEqual(yield* rotinas, [{ title: "Ver encomendas", enabled: true }]);

    // Where it arrives it waits too, and trying the move again takes its place.
    yield* passagem.parar(para);
    for (const _ of [1, 2]) {
      yield* passagem.receber(pacote, { fechado: true });
      assert.deepInclude((yield* passagem.estado(id)).passagem, {
        kind: "arrived",
        closed: true,
      });
    }
    assert.include(yield* recusa, "not turned on here yet");
  }).pipe(comMaquina),
);

it.effect("takes the rest when a message or the chat itself can't be read, and says so", () =>
  Effect.gen(function* () {
    yield* criarBia;
    const sql = yield* SqlClient.SqlClient;
    const { mainThreadId } = yield* (yield* JocaAssistentes.JocaAssistentes).obter(id);
    yield* sql`
      INSERT INTO orchestration_v2_projection_messages
        (message_id, thread_id, role, streaming, created_at, updated_at, payload_json)
      VALUES ('m3', ${mainThreadId}, 'user', 0,
        '2026-12-01T10:00:03.000Z', '2026-12-01T10:00:03.000Z', '{"text":')
    `;
    yield* sql`
      UPDATE orchestration_v2_projection_threads SET payload_json = '{'
      WHERE thread_id = ${mainThreadId}
    `;
    const passagem = yield* JocaPassagem.JocaPassagem;
    const pacote = yield* lerPacote(
      yield* passagem.sair({ assistantId: id, toMachine: "Portátil" }),
    );
    assert.deepStrictEqual(
      pacote.mensagens.map(({ text }) => text),
      ["Quando chega a encomenda?", "Na quinta."],
    );
    assert.strictEqual(pacote.deFora, 1);
  }).pipe(comMaquina),
);

it.effect("leaves the whole conversation behind when the database can't give it", () =>
  Effect.gen(function* () {
    const fonte: FonteDoPacote = {
      consultar: (consulta) =>
        consulta.includes("projection_messages")
          ? Promise.reject(new Error("database disk image is malformed"))
          : Promise.resolve(
              consulta.includes("FROM assistants") ? [{ name: "Bia", pasta: "x", chat: "c" }] : [],
            ),
      secretaria: () => Promise.resolve({ ficheiros: [], vazias: [] }),
      rotina: () => Promise.resolve(null),
    };
    const pacote = yield* Effect.promise(() =>
      fazerPacote(fonte, id, { app: "1", ambiente: EnvironmentId.make("a"), maquina: "m" }),
    );
    assert.deepStrictEqual([pacote.assistente.name, pacote.deFora], ["Bia", "chat"]);
    const ocupada: FonteDoPacote = {
      ...fonte,
      consultar: (consulta) =>
        consulta.includes("projection_messages")
          ? Promise.reject(new Error("database is locked"))
          : fonte.consultar(consulta, []),
    };
    const falha = yield* Effect.promise(() =>
      fazerPacote(ocupada, id, { app: "1", ambiente: EnvironmentId.make("a"), maquina: "m" }).then(
        () => null,
        String,
      ),
    );
    assert.strictEqual(falha, "Error: database is locked");
  }),
);

it.effect("comes back to where it left from, in place of the one it left there", () =>
  Effect.gen(function* () {
    yield* criarBia;
    const passagem = yield* JocaPassagem.JocaPassagem;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const pacote = yield* lerPacote(
      yield* passagem.sair({ assistantId: id, toMachine: "Portátil" }),
    );
    assert.strictEqual(yield* passagem.receber(pacote), id);
    assert.strictEqual((yield* assistentes.listar).length, 1);
    assert.deepStrictEqual(yield* rotinas, [{ title: "Ver encomendas", enabled: false }]);
    assert.strictEqual(yield* motivo(passagem.receber({ ...pacote, app: "99.0.0" })), "invalid");
  }).pipe(comMaquina),
);

it.effect("the assistant of the app of before keeps its text and limits on another machine", () =>
  Effect.gen(function* () {
    // As a version without the file left it: only the table says where it came from.
    const pacote = yield* Effect.gen(function* () {
      yield* criarBia;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE assistants SET origin = 'legacy' WHERE assistant_id = ${id}`;
      const passagem = yield* JocaPassagem.JocaPassagem;
      return yield* lerPacote(yield* passagem.sair({ assistantId: id, toMachine: "Portátil" }));
    }).pipe(comMaquina);
    yield* Effect.gen(function* () {
      const passagem = yield* JocaPassagem.JocaPassagem;
      const assistentes = yield* JocaAssistentes.JocaAssistentes;
      yield* passagem.receber(pacote);
      assert.strictEqual((yield* assistentes.obter(id)).origin, "restored");
      const pasta = yield* assistentes.secretaria(id);
      assert.strictEqual(perfilDaPasta(pasta), "herdado");
    }).pipe(comMaquina);
  }),
);

it.effect("an assistant a person made has no such limits", () =>
  Effect.gen(function* () {
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    yield* criarBia;
    assert.strictEqual(perfilDaPasta(yield* assistentes.secretaria(id)), "neutro");
  }).pipe(comMaquina),
);

it.live("starts nothing here by any way in once it moved, and keeps what was waiting", () => {
  const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
  return Effect.gen(function* () {
    yield* criarBia;
    // The messages above are only as whole as moving them needs.
    yield* (yield* SqlClient.SqlClient)`DELETE FROM orchestration_v2_projection_messages`;
    const passagem = yield* JocaPassagem.JocaPassagem;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const tarefas = yield* ScheduledTaskService.ScheduledTaskService;
    const { mainThreadId, projectId } = yield* assistentes.obter(id);
    const chat = mainThreadId!;
    let n = 0;
    const comando = () => CommandId.make(`porta-${(n += 1)}`);
    const escrever = (threadId: ThreadId) =>
      threads.dispatch({
        type: "message.dispatch",
        commandId: comando(),
        messageId: MessageId.make(`porta-mensagem-${n}`),
        threadId,
        text: "Olá",
        attachments: [],
        createdBy: "user",
        creationSource: "web",
        dispatchMode: { type: "queue_after_active" },
      });
    const abrir = (
      threadId: ThreadId,
      onde: ProjectId,
      mais: { readonly bot?: OrchestrationV2BotOrigin; readonly comMensagem?: boolean } = {},
    ) =>
      threads.dispatch({
        type: "thread.create",
        commandId: comando(),
        threadId,
        projectId: onde,
        title: "Chat",
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
        runtimeMode: "approval-required",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
        ...(mais.bot === undefined ? {} : { bot: mais.bot }),
        ...(mais.comMensagem === true
          ? {
              initialMessage: {
                messageId: MessageId.make(`${threadId}-primeira`),
                text: "Olá",
                attachments: [],
              },
            }
          : {}),
      });
    // Another project, where it has a bot at work.
    const outro = yield* (yield* ProjectService.ProjectService)
      .create({
        commandId: comando(),
        projectId: ProjectId.make("outro"),
        title: "Outro",
        workspaceRoot: yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(),
      })
      .pipe(Effect.as(ProjectId.make("outro")));
    const bot = ThreadId.make("bot-da-bia");
    const origem = {
      launcher: { environmentId: null, threadId: chat },
      assistantId: id,
      assistantEnvironmentId: null,
      launchedAt: "2026-12-01T10:00:00.000Z",
      promotedAt: null,
      promotedBy: null,
    };
    yield* abrir(bot, outro, { bot: origem });
    // One it opened as a chat of its own still works under it.
    const aberto = ThreadId.make("aberto-pela-bia");
    const promovido = { promotedAt: origem.launchedAt, promotedBy: "agent" as const };
    yield* abrir(aberto, outro, { bot: { ...origem, ...promovido } });
    const aPreparar = ThreadId.make("a-preparar");
    yield* abrir(aPreparar, projectId!);
    yield* threads.dispatch({
      type: "message.dispatch",
      commandId: comando(),
      messageId: MessageId.make("com-worktree"),
      threadId: aPreparar,
      text: "Olá",
      attachments: [],
      createdBy: "user",
      creationSource: "web",
      dispatchMode: {
        type: "defer_start",
        workspaceStrategy: { type: "worktree", baseRef: "main", branch: "bia" },
      },
    });
    const { runs: preparados } = yield* threads.getThreadRecords(aPreparar, ["runs"]);
    const preparado = { commandId: comando(), threadId: aPreparar, runId: preparados[0]!.id };

    yield* escrever(chat);
    yield* escrever(chat);
    const naFila = threads
      .getThreadRecords(chat, ["runs"])
      .pipe(Effect.map(({ runs }) => runs.filter((run) => run.status === "queued")));
    const [espera] = yield* naFila;
    assert.isDefined(espera);
    yield* passagem.parar({ assistantId: id, toMachine: "Portátil" });
    const antes = turns.length;

    const portas = {
      mensagem: escrever(chat),
      retomar: threads.dispatch({ type: "queue.resume", commandId: comando(), threadId: chat }),
      agora: threads.dispatch({
        type: "queued-run.start",
        commandId: comando(),
        threadId: chat,
        runId: espera!.id,
      }),
      desviar: threads.dispatch({
        type: "queued-message.promote-to-steer",
        commandId: comando(),
        threadId: chat,
        queuedRunId: espera!.id,
        targetRunId: espera!.id,
      }),
      chatNovo: abrir(ThreadId.make("novo"), projectId!, { comMensagem: true }),
      repetir: threads.dispatch({ type: "prepared-run.retry", ...preparado }),
      soltar: threads.dispatch({
        type: "prepared-run.release",
        ...preparado,
        commandId: comando(),
      }),
      bot: escrever(bot),
      aberto: escrever(aberto),
      botNovo: abrir(ThreadId.make("bot-novo"), outro, { bot: origem, comMensagem: true }),
    };
    for (const [porta, entrar] of Object.entries(portas)) {
      const erro = yield* Effect.flip(entrar);
      assert.include(erro.message, "moved to Portátil", porta);
    }
    // By hand, on the hour or from a webhook, a routine ends in the same place.
    const [rotina] = (yield* tarefas.list()).tasks;
    yield* tarefas.runNow({ id: rotina!.id }).pipe(Effect.ignore);
    assert.isNull(yield* threads.getThreadShell(ThreadId.make("novo")));
    assert.strictEqual((yield* naFila).length, 1);
    assert.strictEqual(turns.length, antes);
    // Where it lives now it may send a bot to work here, and other chats are nobody's business.
    yield* abrir(ThreadId.make("bot-de-la"), outro, {
      bot: { ...origem, assistantEnvironmentId: EnvironmentId.make("env-portatil") },
      comMensagem: true,
    });

    yield* passagem.ligarRotinas(id);
    yield* threads.dispatch({ type: "queue.resume", commandId: comando(), threadId: chat });
    assert.strictEqual((yield* naFila).length, 0);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      JocaPassagem.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(JocaGestao.layer, JocaAssistentes.layer, JocaSkills.layer),
        ),
        Layer.provideMerge(bancada({ turns, runEffectWorker: true })),
      ),
    ),
  );
});

it.effect("stays stopped when the note of its move does not read, and turns on only its own", () =>
  Effect.gen(function* () {
    yield* criarBia;
    const passagem = yield* JocaPassagem.JocaPassagem;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const tarefas = yield* ScheduledTaskService.ScheduledTaskService;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const pasta = yield* assistentes.secretaria(id);
    const naPasta = path.join(pasta, ".passagem.json");

    yield* passagem.parar({ assistantId: id, toMachine: "Portátil" });
    // Out of its reach.
    assert.isFalse(yield* fileSystem.exists(naPasta));
    yield* passagem.ligarRotinas(id);

    const outra = yield* (yield* JocaGestao.JocaAssistentesGestao).criar({
      requestId: AssistantId.make("0d9c1a52-8f0e-4b6e-9d53-5b1f6f0a7c12"),
      name: "Rui",
      instructions: "Nada.",
    });
    const { task: alheia } = yield* tarefas.upsert({
      title: "De outro",
      prompt: "Nada.",
      enabled: false,
      schedule: { type: "interval", everyMs: 3_600_000 },
      projectId: outra.projectId!,
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      assistantId: outra.id,
    });
    // One from before the note left the folder still holds.
    yield* fileSystem.writeFileString(
      naPasta,
      JSON.stringify({
        kind: "left",
        machine: "Portátil",
        at: "2026-12-01T10:00:00.000Z",
        routines: [alheia.id],
        closed: true,
      }),
    );
    assert.deepInclude((yield* passagem.estado(id)).passagem, { machine: "Portátil" });
    assert.deepStrictEqual(yield* passagem.ligarRotinas(id), { started: 0, failed: 0 });
    assert.isFalse((yield* tarefas.list()).tasks.find(({ id }) => id === alheia.id)!.enabled);

    yield* fileSystem.writeFileString(naPasta, "{");
    const [retrato] = yield* assistentes.mudancas.pipe(Stream.take(1), Stream.runCollect);
    assert.deepInclude(retrato?.assistants.find((um) => um.id === id)?.moved, { unreadable: true });
    assert.strictEqual(
      yield* motivo(passagem.sair({ assistantId: id, toMachine: "Portátil" })),
      "conflict",
    );
    yield* passagem.ligarRotinas(id);
    assert.deepStrictEqual(yield* passagem.estado(id), { passagem: null, here: "present" });
  }).pipe(comMaquina),
);
