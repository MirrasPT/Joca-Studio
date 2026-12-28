import { assert, it } from "@effect/vitest";
import {
  AssistantId,
  CommandId,
  JOCA_MEMORY_LIMITS,
  type JocaMemoryScope,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { systemError } from "effect/PlatformError";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import type * as McpToolkitSupport from "../../../testkit/McpToolkitSupport.ts";
import * as ServerConfig from "../../config.ts";
import * as EffectWorker from "../../orchestration-v2/EffectWorker.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import * as JocaMemoria from "../assistente/memoria/JocaMemoria.ts";
import { perfilDaPasta } from "../assistente/perfil.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { bancada } from "./bancada.testkit.ts";
import * as JocaGestao from "./gestao.ts";
import { PERFIL_HERDADO } from "./herdado.ts";
import * as JocaImportacao from "./importar.ts";
import * as JocaAssistentes from "./JocaAssistentes.ts";
import * as JocaSkills from "./skills.ts";

/** What the agents were sent, by the whole file: each test looks for its own chat. */
const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
const comBancada = Effect.provide(
  // The harness builds `JocaMemoria.layer` over a folder of its own; these use the test's.
  Layer.effect(JocaImportacao.JocaImportacao, JocaImportacao.make).pipe(
    Layer.provideMerge(Layer.effect(JocaMemoria.JocaMemoria, JocaMemoria.make)),
    Layer.provideMerge(
      Layer.mergeAll(
        JocaGestao.layer,
        JocaAssistentes.layer,
        JocaSkills.layer,
        ProjectionStore.layer,
      ),
    ),
    Layer.provideMerge(bancada({ turns })),
  ),
);

const PASSOS = ["identity", "memory", "permissions", "routines", "settings", "verify", "done"];

/** JOCA as it was before assistants: folder, project, chat with messages, rules and two routines. */
const jocaDeAntes = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const { baseDir, stateDir } = yield* ServerConfig.ServerConfig;
  const projects = yield* ProjectService.ProjectService;
  const tasks = yield* ScheduledTaskService.ScheduledTaskService;
  const gestao = yield* JocaGestao.JocaAssistentesGestao;
  const casa = path.join(baseDir, "joca");
  const escrever = (ficheiro: string, texto: string) =>
    fileSystem
      .makeDirectory(path.dirname(ficheiro), { recursive: true })
      .pipe(Effect.andThen(fileSystem.writeFileString(ficheiro, texto)));
  yield* escrever(path.join(casa, "AGENTS.md"), "JOCA");
  yield* escrever(path.join(casa, "memoria", "dono.md"), "Gosta de café\n§\nMora em Braga");
  yield* escrever(path.join(casa, "memoria", "notas.md"), "O site usa WordPress");
  yield* escrever(
    path.join(casa, "memoria", "pendentes.json"),
    `[{"id":"p1","target":"owner","action":"remove","entry":"Mora em Braga","oldText":"Braga",
      "evidence":"mudou","createdAt":"2026-12-01T10:00:00.000Z"}]`,
  );
  yield* escrever(
    path.join(stateDir, "joca-reg", "regras.json"),
    `{"versao":1,"regras":{"send":"allow","delete":"block","publish":"ask","pay":"allow","buy":"ask"},
      "atualizadoEm":"2026-12-01T10:00:00.000Z"}`,
  );
  // A request waiting for an answer.
  yield* escrever(
    path.join(stateDir, "joca-reg", "permissoes-inteiras.json"),
    `{"p1":{"text":"x --token inventado","hidden":"masked"}}`,
  );
  const { project } = yield* projects.bootstrap({
    commandId: CommandId.make("joca-de-antes"),
    projectId: ProjectId.make("5b0f6a0e-6d1f-4c55-8f5e-0b8a6c1d2e3f"),
    title: "JOCA",
    workspaceRoot: casa,
  });
  const threadId = yield* gestao.chatDoProjeto(project.id, "JOCA");
  yield* Effect.forEach(
    [1, 2, 3],
    (n) =>
      sql`
      INSERT INTO orchestration_v2_projection_messages (
        message_id, thread_id, role, streaming, created_at, updated_at, payload_json
      ) VALUES (${`m${n}`}, ${threadId}, 'user', 0, '2026-12-01', '2026-12-01', '{}')
    `,
  );
  const rotina = {
    prompt: "Resume o dia.",
    projectId: project.id,
    schedule: { type: "interval", everyMs: 3_600_000 },
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
  } as const;
  yield* tasks.upsert({
    ...rotina,
    id: ScheduledTaskId.make("a"),
    title: "A",
    threadId,
    enabled: true,
  });
  yield* tasks.upsert({ ...rotina, id: ScheduledTaskId.make("b"), title: "B", enabled: false });
  return { project, threadId, casa };
});

/** The database as it was before the import; folder, project, chat and memory stay. */
const esquecer = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE scheduled_tasks SET assistant_id = NULL, assistant_delivery = NULL`;
  yield* sql`DELETE FROM assistant_permissions`;
  yield* sql`DELETE FROM assistants`;
  yield* sql`DELETE FROM assistant_imports`;
});

const retrato = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const assistentes = yield* JocaAssistentes.JocaAssistentes;
  const { copyFolder, ...importacao } = (yield* assistentes.importacao)!;
  return {
    assistentes: (yield* assistentes.listar).map(({ updatedAt: _, ...resto }) => resto),
    importacao,
    copyFolder,
    permissoes: yield* sql`
      SELECT assistant_id, capability, target, effect, source, revoked_at
      FROM assistant_permissions ORDER BY capability
    `,
    rotinas: yield* sql`
      SELECT task_id, enabled, next_run_at, thread_id, assistant_id, assistant_delivery
      FROM scheduled_tasks ORDER BY task_id
    `,
    global: yield* fileSystem.readFileString(path.join(baseDir, "memoria", "global.md")),
    fila: yield* fileSystem.readFileString(path.join(baseDir, "memoria", "pendentes.json")),
  };
});

it.effect("JOCA comes in whole, wherever a stop cuts the import, with nothing twice", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const { project, threadId, casa } = yield* jocaDeAntes;
    const rotinasAntes = yield* sql`SELECT * FROM scheduled_tasks ORDER BY task_id`;
    // Kept off by an older version when the person changed another of these options.
    const settings = yield* ServerSettings.ServerSettingsService;
    const { jocaProactivity } = yield* settings.getSettings;
    yield* settings.updateSettings({
      jocaProactivity: { ...jocaProactivity, wakeOnRoutines: false, maxProactivePerHour: 2 },
      jocaApiKeys: [
        {
          id: "loja",
          label: "Loja",
          variable: "LOJA_API_KEY",
          enabled: true,
          last4: "1234",
          connectedAt: "2026-12-01T10:00:00.000Z",
        },
      ],
    });

    yield* importacao.importar;

    const { copyFolder, ...inteiro } = yield* retrato;
    assert.include(copyFolder, "joca-importacao");
    assert.deepEqual(yield* fileSystem.readDirectory(path.join(copyFolder!, "joca-reg")), [
      "regras.json",
    ]);
    assert.deepEqual(inteiro.importacao, {
      assistantId: project.id as never,
      step: "done",
      checks: { messages: 3, memories: 3, routines: 2 },
      error: null,
    });
    assert.equal(inteiro.assistentes.length, 1);
    assert.deepInclude(inteiro.assistentes[0], {
      name: "JOCA",
      origin: "legacy",
      projectId: project.id,
      mainThreadId: threadId,
      image: { kind: "builtin", name: "eye" },
    });
    assert.deepInclude(inteiro.assistentes[0]?.proactivity, {
      wakeOnRoutines: true,
      maxProactivePerHour: 2,
    });
    assert.deepEqual(
      inteiro.permissoes.map(({ capability, target, effect }) => [capability, target, effect]),
      [
        // The account it already used, by its name: «*» would open the vault too.
        ["access", "connection:loja", "allow"],
        ["delete", "*", "deny"],
        ["send", "*", "allow"],
      ],
    );
    assert.deepEqual(
      inteiro.rotinas.map((rotina) => rotina.assistant_delivery),
      ["message", "bot"],
    );
    assert.equal(inteiro.global, "Gosta de café\n§\nMora em Braga");
    assert.include(inteiro.fila, '"p1"');
    assert.equal(yield* assistentes.secretaria(project.id as never), casa);
    // What it was told and what it may run come with it, as something of its own.
    assert.isTrue(yield* fileSystem.exists(path.join(casa, PERFIL_HERDADO)));
    assert.equal(perfilDaPasta(casa), "herdado");

    for (const passo of PASSOS) {
      yield* esquecer;
      yield* TestClock.adjust("1 second");
      assert.deepEqual(yield* assistentes.listar, []);
      assert.deepEqual(yield* sql`SELECT * FROM scheduled_tasks ORDER BY task_id`, rotinasAntes);
      // The step before it did its work and the app stopped before noting it.
      yield* sql.unsafe(`
        CREATE TRIGGER corte BEFORE UPDATE OF step ON assistant_imports WHEN NEW.step = '${passo}'
        BEGIN SELECT RAISE(ABORT, 'cut'); END
      `);
      yield* importacao.importar;
      assert.isNotNull((yield* assistentes.importacao)?.error, passo);
      yield* sql`DROP TRIGGER corte`;
      yield* importacao.importar;
      const { copyFolder: _, ...depois } = yield* retrato;
      assert.deepEqual(depois, inteiro, passo);
    }

    // Every import above left a copy with the memory in it: the first and the last are kept.
    const copias = path.dirname(copyFolder!);
    const guardadas = yield* fileSystem.readDirectory(copias);
    assert.equal(guardadas.length, 2);
    assert.include(guardadas, path.basename(copyFolder!));

    // Deleted by the person: it stays where it is and does not come back.
    yield* esquecer;
    yield* fileSystem.writeFileString(`${casa}/.apagado`, "");
    yield* importacao.importar;
    assert.deepEqual(yield* assistentes.listar, []);
  }).pipe(comBancada),
);

it.effect(
  "after going back to an older version, the memory changed last is the one that stays",
  () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { baseDir } = yield* ServerConfig.ServerConfig;
      const importacao = yield* JocaImportacao.JocaImportacao;
      const assistentes = yield* JocaAssistentes.JocaAssistentes;
      const { casa } = yield* jocaDeAntes;
      const daVersaoAntiga = path.join(casa, "memoria", "dono.md");
      const global = path.join(baseDir, "memoria", "global.md");
      const mudar = (ficheiro: string, texto: string, segundos: number) =>
        fileSystem
          .writeFileString(ficheiro, texto)
          .pipe(Effect.andThen(fileSystem.utimes(ficheiro, segundos, segundos)));

      // A first import that stopped half way: a newer global memory does not hide the older facts.
      yield* fileSystem.makeDirectory(path.dirname(global));
      yield* mudar(global, "Tem um cão", 4_000_000_000);
      yield* importacao.importar;
      assert.equal(
        yield* fileSystem.readFileString(global),
        "Tem um cão\n§\nGosta de café\n§\nMora em Braga",
      );

      // Deleted in the older version: it does not come back.
      yield* esquecer;
      yield* fileSystem.utimes(global, 1_000, 1_000);
      yield* mudar(daVersaoAntiga, "Gosta de chá", 2_000);
      yield* importacao.importar;
      assert.equal(yield* fileSystem.readFileString(global), "Gosta de chá");

      // Deleted here after that: the older file does not bring it back either.
      yield* esquecer;
      yield* mudar(global, "Tem um gato", 4_000_000_000);
      yield* importacao.importar;
      assert.equal(yield* fileSystem.readFileString(global), "Tem um gato");
      assert.deepInclude(yield* assistentes.importacao, { step: "done", error: null });
    }).pipe(comBancada),
);

it.effect("a fact learned while the memory step fails never replaces the older ones", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { baseDir } = yield* ServerConfig.ServerConfig;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const memoria = yield* JocaMemoria.JocaMemoria;
    const { casa, project } = yield* jocaDeAntes;
    const dono = path.join(casa, "memoria", "dono.md");
    const global = path.join(baseDir, "memoria", "global.md");
    const aprender = (content: string) =>
      memoria.aplicar({
        scope: { type: "global" },
        operations: [{ action: "add", content }],
        origem: "owner",
      });
    yield* fileSystem.makeDirectory(global, { recursive: true });

    yield* importacao.importar;

    assert.deepInclude(yield* assistentes.importacao, { step: "memory" });
    // It is in the list, but its chat would answer without what it knows.
    assert.isTrue(yield* assistentes.porTrazer(project.id));
    assert.isNotNull((yield* assistentes.importacao)?.error);
    yield* fileSystem.remove(global, { recursive: true });
    yield* aprender("Tem um gato");
    assert.equal(yield* fileSystem.readFileString(dono), "Gosta de café\n§\nMora em Braga");

    // Even with the older file damaged, checking again brings what the first copy has.
    yield* fileSystem.writeFileString(dono, "Tem um gato");
    yield* fileSystem.writeFileString(path.join(casa, "memoria", "notas.md"), "");
    const primeira = (yield* assistentes.importacao)?.copyFolder;
    assert.deepInclude(yield* importacao.repetir, {
      step: "done",
      error: null,
      copyFolder: primeira,
      checks: { messages: 3, memories: 3, routines: 2 },
    });
    assert.equal(
      yield* fileSystem.readFileString(global),
      "Tem um gato\n§\nGosta de café\n§\nMora em Braga",
    );
    assert.equal(
      yield* fileSystem.readFileString(path.join(casa, "memoria", "notas.md")),
      "O site usa WordPress",
    );
    assert.isFalse(yield* assistentes.porTrazer(project.id));
    // From here on, an older version reads the same memory in the file it knows.
    yield* aprender("Tem um cão");
    assert.include(yield* fileSystem.readFileString(dono), "Tem um cão");
  }).pipe(comBancada),
);

it.effect("an import that cannot even start says so, and comes in whole on the next try", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const { project } = yield* jocaDeAntes;
    const noCaminho = path.join(stateDir, "joca-importacao");
    yield* fileSystem.writeFileString(noCaminho, "");

    yield* importacao.importar;

    assert.deepEqual(yield* assistentes.listar, []);
    assert.deepInclude(yield* assistentes.importacao, {
      step: "backup",
      error: "Something failed while bringing it in.",
    });
    assert.isTrue(yield* assistentes.porTrazer(project.id));
    yield* fileSystem.remove(noCaminho);
    assert.deepInclude(yield* importacao.repetir, { step: "done", error: null });
    assert.equal((yield* assistentes.listar).length, 1);
    assert.isFalse(yield* assistentes.porTrazer(project.id));
  }).pipe(comBancada),
);

it.effect("its old chat never answers without the memory, and answers once it came in", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const sql = yield* SqlClient.SqlClient;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
    const { threadId } = yield* jocaDeAntes;
    yield* sql`DELETE FROM orchestration_v2_projection_messages`;
    const perguntar = Effect.fnUntraced(function* (vez: string) {
      yield* threads.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`pergunta:${vez}`),
        threadId,
        messageId: MessageId.make(`pergunta:${vez}`),
        text: "O que sabes de mim?",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* worker.drain();
      return turns.filter(({ turn }) => turn.threadId === threadId).length;
    });
    const noCaminho = path.join(stateDir, "joca-importacao");
    yield* fileSystem.writeFileString(noCaminho, "");
    yield* importacao.importar;

    assert.equal(yield* perguntar("antes"), 0);
    const { turnItems } = yield* threads.getThreadProjection(threadId);
    assert.deepInclude(
      turnItems.find(({ type }) => type === "error"),
      { title: "The assistant from before hasn't come along yet", status: "failed" },
    );

    yield* fileSystem.remove(noCaminho);
    yield* importacao.repetir;
    assert.equal(yield* perguntar("depois"), 1);
  }).pipe(comBancada),
);

it.effect("a failure before it finds JOCA is said too, and goes once it comes in", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const projects = yield* ProjectService.ProjectService;
    const { casa, project } = yield* jocaDeAntes;
    yield* projects.delete({
      commandId: CommandId.make("remove-project"),
      projectId: project.id,
      force: true,
    });
    const notas = path.join(casa, "memoria", "notas.md");
    yield* fileSystem.remove(notas);
    yield* fileSystem.makeDirectory(notas);

    yield* importacao.importar;

    assert.deepInclude(yield* assistentes.importacao, { step: "backup" });
    assert.isNotNull((yield* assistentes.importacao)?.error);
    yield* fileSystem.remove(notas, { recursive: true });
    assert.deepInclude(yield* importacao.repetir, { step: "done", error: null });
    const [joca] = yield* assistentes.listar;
    assert.equal((yield* assistentes.importacao)?.assistantId, joca?.id);
  }).pipe(comBancada),
);

it.effect("a lost message is said every time, but a chat the person deleted is not a loss", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const gestao = yield* JocaGestao.JocaAssistentesGestao;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const { project, threadId } = yield* jocaDeAntes;
    yield* sql.unsafe(`
      CREATE TRIGGER perda AFTER UPDATE OF step ON assistant_imports WHEN NEW.step = 'verify'
      BEGIN DELETE FROM orchestration_v2_projection_messages WHERE message_id = 'm3'; END
    `);

    yield* importacao.importar;

    const falta = { step: "verify", error: "The chat has 2 messages; it had 3." } as const;
    assert.deepInclude(yield* assistentes.importacao, falta);
    assert.equal((yield* assistentes.listar)[0]?.state, "ready");
    assert.deepInclude(yield* importacao.repetir, falta);

    yield* threads.dispatch({
      type: "thread.delete",
      commandId: CommandId.make("delete-main"),
      threadId,
    });
    const { id } = (yield* assistentes.importado).pipe(Option.getOrThrow);
    assert.notEqual((yield* gestao.garantirChat(id)).threadId, threadId);
    assert.deepInclude(yield* importacao.repetir, { error: null, step: "done" });
    assert.equal((yield* assistentes.listar)[0]?.projectId, project.id);
  }).pipe(comBancada),
);

it.effect("what it knows comes in even when its project was removed", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { baseDir } = yield* ServerConfig.ServerConfig;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const gestao = yield* JocaGestao.JocaAssistentesGestao;
    const projects = yield* ProjectService.ProjectService;
    const { casa, project } = yield* jocaDeAntes;
    yield* projects.delete({
      commandId: CommandId.make("remove-project"),
      projectId: project.id,
      force: true,
    });

    yield* importacao.importar;

    assert.deepInclude(yield* assistentes.importacao, { step: "done", error: null });
    // The one that wrote in its chat still writes there, not in a bot.
    const sql = yield* SqlClient.SqlClient;
    assert.deepEqual(
      yield* sql`SELECT assistant_delivery AS entrega FROM scheduled_tasks ORDER BY task_id`,
      [{ entrega: "message" }, { entrega: "bot" }],
    );
    const [joca] = yield* assistentes.listar;
    assert.equal(
      yield* fileSystem.readFileString(path.join(baseDir, "memoria", "global.md")),
      "Gosta de café\n§\nMora em Braga",
    );

    // Its folder removed by hand is no reason to keep it in the list forever.
    yield* fileSystem.remove(casa, { recursive: true });
    yield* gestao.apagar(joca!.id, joca!.name);
    assert.deepEqual(yield* assistentes.listar, []);
  }).pipe(comBancada),
);

it.effect("bringing back facts that only half fit no longer lists the ones that did", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const { casa } = yield* jocaDeAntes;
    yield* perderMensagem;
    yield* importacao.importar;
    yield* perderFacto("Mora em Braga");
    const memorias = path.join(casa, "memoria");
    yield* fileSystem.writeFileString(
      path.join(memorias, "notas.md"),
      "x".repeat(JOCA_MEMORY_LIMITS.notes - 5),
    );
    yield* fileSystem.remove(path.join(memorias, ".notas.md.versoes.json"), { force: true });
    assert.deepEqual((yield* importacao.repetir)?.missingMemories, [
      "Mora em Braga",
      "O site usa WordPress",
    ]);

    assert.include((yield* Effect.flip(importacao.encerrar("bring"))).detail, "did not fit");

    assert.deepEqual((yield* assistentes.importacao)?.missingMemories, ["O site usa WordPress"]);
  }).pipe(comBancada),
);

it.effect("a folder put back after the app stopped never passes its old memory for newer", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { baseDir } = yield* ServerConfig.ServerConfig;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const memoria = yield* JocaMemoria.JocaMemoria;
    const { casa } = yield* jocaDeAntes;
    const global = path.join(baseDir, "memoria", "global.md");
    yield* importacao.importar;
    yield* memoria.aplicar({
      scope: { type: "global" },
      operations: [{ action: "add", content: "Tem um gato" }],
      origem: "owner",
    });
    const antes = yield* fileSystem.readFileString(global);
    yield* esquecer;
    // An older version left its own file as it was long ago.
    const dono = path.join(casa, "memoria", "dono.md");
    yield* fileSystem.writeFileString(dono, "Gosta de café");
    yield* fileSystem.utimes(dono, 1_000_000, 1_000_000);
    // The app stops before the memory step writes anything down, and the folder goes.
    yield* sql.unsafe(`
      CREATE TRIGGER corte BEFORE UPDATE OF checks_json ON assistant_imports
      BEGIN SELECT RAISE(ABORT, 'cut'); END
    `);
    yield* TestClock.adjust("1 second");
    yield* importacao.importar;
    yield* sql`DROP TRIGGER corte`;
    yield* fileSystem.remove(casa, { recursive: true });

    yield* importacao.importar;

    assert.equal(yield* fileSystem.readFileString(global), antes);
  }).pipe(comBancada),
);

it.effect("a new installation gets no assistant and no folders", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const { baseDir, stateDir } = yield* ServerConfig.ServerConfig;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    yield* importacao.importar;
    assert.deepEqual(yield* assistentes.listar, []);
    assert.isNull(yield* assistentes.importacao);
    const nomes = [
      ...(yield* fileSystem.readDirectory(baseDir)),
      ...(yield* fileSystem.readDirectory(stateDir)),
    ];
    assert.deepEqual(
      nomes.filter((nome) => /^(joca|assistentes|memoria)/u.test(nome)),
      [],
    );
  }).pipe(comBancada),
);

/** Its memory folder cannot be written: the import stops at that step until this is undone. */
const prenderMemoria = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const global = path.join(baseDir, "memoria", "global.md");
  yield* fileSystem.makeDirectory(global, { recursive: true });
  return { global, soltar: fileSystem.remove(global, { recursive: true }) };
});

/** The import loses a message, so it stops at the last check with the memory already in. */
const perderMensagem = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  sql.unsafe(`
    CREATE TRIGGER perda AFTER UPDATE OF step ON assistant_imports WHEN NEW.step = 'verify'
    BEGIN DELETE FROM orchestration_v2_projection_messages WHERE message_id = 'm3'; END
  `),
);

const esquecerFacto = Effect.fnUntraced(function* (scope: JocaMemoryScope, oldText: string) {
  const memoria = yield* JocaMemoria.JocaMemoria;
  yield* memoria.aplicar({
    scope,
    operations: [{ action: "remove", oldText }],
    origem: "owner",
    segredos: "apagar",
  });
});

/** Gone from the global memory with its history, so nothing says the person did it. */
const perderFacto = Effect.fnUntraced(function* (entrada: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const pasta = path.join(baseDir, "memoria");
  const global = path.join(pasta, "global.md");
  const entradas = (yield* fileSystem.readFileString(global)).split("\n§\n");
  yield* fileSystem.writeFileString(global, entradas.filter((e) => e !== entrada).join("\n§\n"));
  yield* fileSystem.remove(path.join(pasta, ".global.md.versoes.json"));
});

/** Holds the import right before its last check, so the memory can change in between. */
const pararAntesDaVerificacao = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  sql.unsafe(`
    CREATE TRIGGER corte BEFORE UPDATE OF step ON assistant_imports WHEN NEW.step = 'verify'
    BEGIN SELECT RAISE(ABORT, 'cut'); END
  `),
);

it.effect("a routine the person deleted while it was stuck is not a loss", () =>
  Effect.gen(function* () {
    const importacao = yield* JocaImportacao.JocaImportacao;
    const tasks = yield* ScheduledTaskService.ScheduledTaskService;
    yield* jocaDeAntes;
    const { soltar } = yield* prenderMemoria;
    yield* importacao.importar;

    yield* tasks.delete({ id: ScheduledTaskId.make("b") });
    yield* soltar;

    assert.deepInclude(yield* importacao.repetir, { step: "done", error: null });
  }).pipe(comBancada),
);

it.effect("a fact that was lost comes back only when asked, and accepting ends it", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { baseDir } = yield* ServerConfig.ServerConfig;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    yield* jocaDeAntes;
    yield* perderMensagem;
    yield* importacao.importar;
    const global = fileSystem.readFileString(path.join(baseDir, "memoria", "global.md"));
    const falta = { step: "verify", error: "The chat has 2 messages; it had 3." } as const;
    assert.deepInclude(yield* assistentes.importacao, falta);
    yield* perderFacto("Mora em Braga");

    const pergunta = { ...falta, missingMemories: ["Mora em Braga"], canEnd: "accept" } as const;
    const estado = yield* importacao.repetir;
    assert.equal(yield* global, "Gosta de café");
    assert.deepInclude(estado, pergunta);
    yield* importacao.importar;
    assert.equal(yield* global, "Gosta de café");
    assert.deepInclude(yield* assistentes.importacao, pergunta);

    const trazida = yield* importacao.encerrar("bring");
    assert.equal(yield* global, "Gosta de café\n§\nMora em Braga");
    assert.deepInclude(trazida, { ...falta, canEnd: "accept" });
    assert.isUndefined(trazida?.missingMemories);

    yield* esquecerFacto({ type: "global" }, "Mora em Braga");
    assert.deepInclude(yield* importacao.encerrar("accept"), {
      step: "done",
      error: null,
      checks: null,
    });
    yield* importacao.importar;
    yield* importacao.repetir;
    assert.equal(yield* global, "Gosta de café");
    assert.deepInclude(yield* assistentes.importacao, { step: "done", error: null });
    assert.equal((yield* Effect.flip(importacao.encerrar("bring"))).reason, "conflict");
  }).pipe(comBancada),
);

it.effect("with nothing else wrong, a lost fact is a question and not an error", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const importacao = yield* JocaImportacao.JocaImportacao;
    yield* jocaDeAntes;
    yield* pararAntesDaVerificacao;
    yield* importacao.importar;
    yield* perderFacto("Mora em Braga");
    yield* sql`DROP TRIGGER corte`;

    assert.deepInclude(yield* importacao.repetir, {
      step: "verify",
      error: null,
      missingMemories: ["Mora em Braga"],
      canEnd: "accept",
    });
    assert.deepInclude(yield* importacao.encerrar("bring"), { step: "done", error: null });
  }).pipe(comBancada),
);

it.effect("a fact deleted to make room for the rest does not come back on the next try", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const path = yield* Path.Path;
    const { casa } = yield* jocaDeAntes;
    const { global, soltar } = yield* prenderMemoria;
    yield* importacao.importar;
    yield* soltar;
    const cheio = "x".repeat(JOCA_MEMORY_LIMITS.owner - 20);
    yield* fileSystem.writeFileString(global, `Gosta de café\n§\n${cheio}`);
    yield* fileSystem.writeFileString(path.join(casa, "memoria", "dono.md"), "Gosta de café");
    assert.include((yield* importacao.repetir)?.error, "did not fit");

    yield* esquecerFacto({ type: "global" }, "Gosta de café");
    yield* esquecerFacto({ type: "global" }, cheio);
    yield* importacao.repetir;

    assert.equal(yield* fileSystem.readFileString(global), "Mora em Braga");
    // The history knows the person deleted it, so nobody is asked about it.
    assert.deepInclude(yield* assistentes.importacao, { step: "done", error: null });
  }).pipe(comBancada),
);

it.effect("a password it knew stays in no copy of the old folder once the memory has it", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const path = yield* Path.Path;
    const { casa } = yield* jocaDeAntes;
    const notas = path.join(casa, "memoria", "notas.md");
    yield* fileSystem.writeFileString(
      notas,
      "O site usa WordPress\n§\nA senha do router é Xp2026inventada",
    );

    yield* importacao.importar;

    const copia = (yield* assistentes.importacao)!.copyFolder!;
    assert.equal(
      yield* fileSystem.readFileString(path.join(copia, "joca", "memoria", "notas.md")),
      "O site usa WordPress",
    );
    assert.include(yield* fileSystem.readFileString(notas), "Xp2026inventada");
  }).pipe(comBancada),
);

const SENHA = "A senha do router é Xp2026inventada";
const SITE = "O site usa WordPress";

it.effect("a password deleted while it is stuck leaves the copy only when the person did it", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const memoria = yield* JocaMemoria.JocaMemoria;
    const path = yield* Path.Path;
    const { casa } = yield* jocaDeAntes;
    const outra = "A senha da porta é Zk9031inventada";
    const notas = path.join(casa, "memoria", "notas.md");
    yield* fileSystem.writeFileString(notas, [SITE, SENHA, outra].join("\n§\n"));
    const { soltar } = yield* prenderMemoria;
    yield* importacao.importar;
    const { id } = (yield* assistentes.importado).pipe(Option.getOrThrow);
    const propria: JocaMemoryScope = { type: "assistant", assistantId: id };
    yield* esquecerFacto(propria, SENHA);
    yield* fileSystem.writeFileString(notas, SITE);
    yield* importacao.importar;

    const copiaDasNotas = path.join(
      (yield* assistentes.importacao)!.copyFolder!,
      "joca",
      "memoria",
      "notas.md",
    );
    assert.equal(yield* fileSystem.readFileString(copiaDasNotas), `${SITE}\n§\n${outra}`);

    // Once the memory is in, the other one is asked about and in no copy.
    yield* soltar;
    yield* importacao.repetir;
    assert.equal(yield* fileSystem.readFileString(copiaDasNotas), SITE);
    const { replaced } = yield* memoria.historico(propria);
    assert.deepEqual(
      replaced.map(({ entries, secret }) => [entries[0], secret]),
      [[outra, true]],
    );
  }).pipe(comBancada),
);

it.effect(
  "a full disk while a copy is cleaned leaves it whole, so a lost fact is still asked",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const fileSystem = yield* FileSystem.FileSystem;
      const importacao = yield* JocaImportacao.JocaImportacao;
      const path = yield* Path.Path;
      const { casa } = yield* jocaDeAntes;
      const dono = path.join(casa, "memoria", "dono.md");
      yield* fileSystem.writeFileString(
        dono,
        `${yield* fileSystem.readFileString(dono)}\n§\n${SENHA}`,
      );
      yield* pararAntesDaVerificacao;
      let cheio = 0;
      const comDiscoCheio = yield* JocaImportacao.make.pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...fileSystem,
          writeFileString: (ficheiro, texto, opcoes) =>
            /joca-importacao.*dono\.md/u.test(ficheiro)
              ? fileSystem.writeFileString(ficheiro, "", opcoes).pipe(
                  Effect.andThen(Effect.sync(() => (cheio += 1))),
                  Effect.andThen(
                    Effect.fail(
                      systemError({
                        _tag: "Unknown",
                        module: "FileSystem",
                        method: "writeFileString",
                        description: "ENOSPC",
                      }),
                    ),
                  ),
                )
              : fileSystem.writeFileString(ficheiro, texto, opcoes),
        }),
      );
      yield* comDiscoCheio.importar;
      assert.isAbove(cheio, 0);
      yield* perderFacto("Mora em Braga");
      yield* sql`DROP TRIGGER corte`;
      assert.deepEqual((yield* importacao.repetir)?.missingMemories, ["Mora em Braga"]);
    }).pipe(comBancada),
);

it.effect("a password an older version wrote in the old folder waits for the person", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const memoria = yield* JocaMemoria.JocaMemoria;
    const path = yield* Path.Path;
    const { casa } = yield* jocaDeAntes;
    yield* importacao.importar;
    const dono = path.join(casa, "memoria", "dono.md");
    const antes = yield* fileSystem.readFileString(dono);
    yield* fileSystem.writeFileString(dono, `${antes}\n§\n${SENHA}`);
    yield* importacao.importar;
    yield* importacao.importar;
    assert.equal(yield* fileSystem.readFileString(dono), antes);
    const { replaced } = yield* memoria.historico({ type: "global" });
    assert.deepEqual(
      replaced.map(({ entries }) => entries),
      [[SENHA]],
    );
  }).pipe(comBancada),
);

it.effect("what the person deleted while it was stuck is not a loss, in either memory", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    yield* jocaDeAntes;
    yield* pararAntesDaVerificacao;
    yield* importacao.importar;
    const { id } = (yield* assistentes.importado).pipe(Option.getOrThrow);
    yield* esquecerFacto({ type: "global" }, "Mora em Braga");
    yield* esquecerFacto({ type: "assistant", assistantId: id }, "O site usa WordPress");
    yield* sql`DROP TRIGGER corte`;

    assert.deepInclude(yield* importacao.repetir, {
      step: "done",
      error: null,
      checks: { messages: 3, memories: 3, routines: 2 },
    });
  }).pipe(comBancada),
);

it.effect("a fact that does not fit waits on the memory page and does not stop the import", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const memoria = yield* JocaMemoria.JocaMemoria;
    const { casa } = yield* jocaDeAntes;
    // More than the global memory holds, written by a version with no such limit.
    yield* fileSystem.writeFileString(
      path.join(casa, "memoria", "dono.md"),
      `${"a".repeat(1500)}\n§\n${"b".repeat(1500)}`,
    );

    yield* importacao.importar;

    assert.deepInclude(yield* assistentes.importacao, {
      step: "done",
      error: null,
      checks: { messages: 3, memories: 3, routines: 2 },
    });
    assert.lengthOf((yield* memoria.lerAmbito({ type: "global" })).left ?? [], 1);
  }).pipe(comBancada),
);

it.effect("a folder put back for another try never replaces what the person remembers", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const memoria = yield* JocaMemoria.JocaMemoria;
    const { casa } = yield* jocaDeAntes;
    const { global, soltar } = yield* prenderMemoria;
    yield* importacao.importar;
    yield* soltar;
    // The owner memory is adopted, and then its notes do not fit next to the newer ones.
    yield* fileSystem.writeFileString(
      path.join(casa, "memoria", "notas.md"),
      "x".repeat(JOCA_MEMORY_LIMITS.notes - 10),
    );
    assert.include((yield* importacao.repetir)?.error, "did not fit");

    yield* memoria.aplicar({
      scope: { type: "global" },
      operations: [{ action: "add", content: "Tem um gato" }],
      origem: "owner",
    });
    yield* esquecerFacto({ type: "global" }, "Mora em Braga");
    const sabido = "Gosta de café\n§\nTem um gato";
    assert.equal(yield* fileSystem.readFileString(global), sabido);
    // Older than the folder that is about to be put back.
    yield* fileSystem.utimes(global, 1_000, 1_000);
    yield* fileSystem.remove(casa, { recursive: true });

    assert.deepInclude(yield* importacao.repetir, { step: "done", error: null });
    assert.equal(yield* fileSystem.readFileString(global), sabido);
  }).pipe(comBancada),
);

it.effect("a copy whose last file is broken is made again", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const fileSystem = yield* FileSystem.FileSystem;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    yield* jocaDeAntes;
    yield* sql.unsafe(`
      CREATE TRIGGER corte BEFORE UPDATE OF step ON assistant_imports WHEN NEW.step = 'identity'
      BEGIN SELECT RAISE(ABORT, 'cut'); END
    `);
    yield* importacao.importar;
    yield* sql`DROP TRIGGER corte`;
    const copia = (yield* assistentes.importacao)?.copyFolder;
    yield* fileSystem.writeFileString(`${copia}/antes.json`, "");

    assert.deepInclude(yield* importacao.repetir, {
      step: "done",
      error: null,
      checks: { messages: 3, memories: 3, routines: 2 },
    });
  }).pipe(comBancada),
);

it.effect("a folder removed after it was copied is put back", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const { casa } = yield* jocaDeAntes;
    const { global, soltar } = yield* prenderMemoria;
    yield* importacao.importar;
    yield* soltar;
    yield* fileSystem.remove(casa, { recursive: true });

    assert.deepInclude(yield* importacao.repetir, { step: "done", error: null });
    assert.equal(yield* fileSystem.readFileString(global), "Gosta de café\n§\nMora em Braga");
    assert.equal(yield* fileSystem.readFileString(path.join(casa, "AGENTS.md")), "JOCA");
  }).pipe(comBancada),
);

it.effect("putting the folder back does not bring back the notes on its own", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const { casa, project } = yield* jocaDeAntes;
    yield* perderMensagem;
    yield* importacao.importar;
    yield* esquecerFacto(
      { type: "assistant", assistantId: AssistantId.make(project.id) },
      "O site usa WordPress",
    );
    yield* fileSystem.remove(casa, { recursive: true });

    assert.deepInclude(yield* importacao.repetir, {
      step: "verify",
      missingMemories: ["O site usa WordPress"],
    });
    const memorias = path.join(casa, "memoria");
    assert.isFalse(yield* fileSystem.exists(path.join(memorias, "notas.md")));
    // An older version still finds what every assistant shares.
    assert.include(yield* fileSystem.readFileString(path.join(memorias, "dono.md")), "Braga");
  }).pipe(comBancada),
);

it.effect("without its folder and without a copy, the person can go on without it", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const projects = yield* ProjectService.ProjectService;
    const { casa, project, threadId } = yield* jocaDeAntes;
    const noCaminho = path.join(stateDir, "joca-importacao");
    yield* fileSystem.writeFileString(noCaminho, "");
    yield* importacao.importar;
    yield* fileSystem.remove(noCaminho);
    yield* fileSystem.rename(casa, `${casa}-fora`);

    assert.deepInclude(yield* importacao.repetir, {
      error: "Its folder was not found.",
      canEnd: "leave",
    });
    // Back in its place: leaving it behind now would be a loss.
    yield* fileSystem.rename(`${casa}-fora`, casa);
    assert.equal((yield* Effect.flip(importacao.encerrar("leave"))).reason, "conflict");
    yield* fileSystem.rename(casa, `${casa}-fora`);

    // Half a copy, with a password in the notes of an assistant that never came to be.
    const meia = path.join(noCaminho, "2026-12-01T10-00-00.000", "joca", "memoria");
    yield* fileSystem.makeDirectory(meia, { recursive: true });
    yield* fileSystem.writeFileString(path.join(meia, "notas.md"), `${SITE}\n§\n${SENHA}`);
    assert.deepInclude(yield* importacao.encerrar("leave"), { step: "done", error: null });
    assert.equal(yield* fileSystem.readFileString(path.join(meia, "notas.md")), SITE);
    const memoria = yield* JocaMemoria.JocaMemoria;
    assert.deepEqual(
      (yield* memoria.historico({ type: "global" })).replaced.map(({ entries }) => entries),
      [[SENHA]],
    );
    yield* importacao.importar;
    assert.deepInclude(yield* assistentes.importacao, { step: "done", error: null });
    const threads = yield* ThreadManagementService.ThreadManagementService;
    assert.isNull((yield* threads.getThreadShell(threadId))?.deletedAt);
    assert.isTrue(Option.isSome(yield* projects.getById(project.id)));
  }).pipe(comBancada),
);

it.effect("its project can't be removed while it is still coming in", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const projects = yield* ProjectService.ProjectService;
    const { project } = yield* jocaDeAntes;
    const noCaminho = path.join(stateDir, "joca-importacao");
    yield* fileSystem.writeFileString(noCaminho, "");
    yield* importacao.importar;

    const recusa = yield* Effect.exit(
      projects.delete({
        commandId: CommandId.make("remove-project"),
        projectId: project.id,
        force: true,
      }),
    );

    assert.equal(recusa._tag, "Failure");
    yield* fileSystem.remove(noCaminho);
    assert.deepInclude(yield* importacao.repetir, {
      assistantId: AssistantId.make(project.id),
      step: "done",
      checks: { messages: 3, memories: 3, routines: 2 },
    });
  }).pipe(comBancada),
);

it.effect("a record that names a project removed since moves to the new one", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const projects = yield* ProjectService.ProjectService;
    const { project } = yield* jocaDeAntes;
    yield* projects.delete({
      commandId: CommandId.make("remove-project"),
      projectId: project.id,
      force: true,
    });
    const { soltar } = yield* prenderMemoria;
    yield* importacao.importar;
    // As an older build left it.
    yield* sql`UPDATE assistant_imports SET assistant_id = ${project.id}`;
    yield* importacao.importar;

    const [joca] = yield* assistentes.listar;
    assert.equal((yield* assistentes.importacao)?.assistantId, joca?.id);
    assert.isTrue(yield* assistentes.porTrazer(joca!.projectId!));
    yield* soltar;
  }).pipe(comBancada),
);

it.effect("the old chat waits also when its folder can't be read", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const { casa, project } = yield* jocaDeAntes;
    // Stands in for a folder this app may not open, which Windows and root do not refuse by mode.
    const fechada = Layer.effect(JocaImportacao.JocaImportacao, JocaImportacao.make).pipe(
      Layer.provide(
        Layer.succeed(FileSystem.FileSystem, {
          ...fileSystem,
          exists: (caminho) =>
            caminho.startsWith(`${casa}/`) || caminho.startsWith(`${casa}\\`)
              ? Effect.fail(
                  systemError({
                    _tag: "PermissionDenied",
                    module: "FileSystem",
                    method: "access",
                    pathOrDescriptor: caminho,
                  }),
                )
              : fileSystem.exists(caminho),
        }),
      ),
    );
    yield* Effect.flatMap(JocaImportacao.JocaImportacao, (presa) => presa.importar).pipe(
      Effect.provide(fechada),
    );

    assert.isNotNull((yield* assistentes.importacao)?.error);
    assert.isTrue(yield* assistentes.porTrazer(project.id));
    assert.deepInclude(yield* importacao.repetir, { step: "done", error: null });
    assert.isFalse(yield* assistentes.porTrazer(project.id));
  }).pipe(comBancada),
);

it.effect("routines of a project removed before come along, turned off, and say why", () =>
  Effect.gen(function* () {
    const importacao = yield* JocaImportacao.JocaImportacao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const projects = yield* ProjectService.ProjectService;
    const tasks = yield* ScheduledTaskService.ScheduledTaskService;
    const { project } = yield* jocaDeAntes;
    yield* projects.delete({
      commandId: CommandId.make("remove-project"),
      projectId: project.id,
      force: true,
    });

    yield* importacao.importar;

    const [joca] = yield* assistentes.listar;
    assert.deepInclude(yield* assistentes.importacao, {
      step: "done",
      checks: { messages: 0, memories: 3, routines: 2 },
    });
    assert.deepInclude(yield* tasks.find(ScheduledTaskId.make("a")), {
      assistantId: joca?.id,
      projectId: joca!.projectId!,
      threadId: null,
      enabled: false,
      lastRunError: "Turned off: the project it worked in was removed.",
    });
    assert.deepInclude(yield* tasks.find(ScheduledTaskId.make("b")), {
      assistantId: joca?.id,
      enabled: false,
      lastRunError: null,
    });
  }).pipe(comBancada),
);
