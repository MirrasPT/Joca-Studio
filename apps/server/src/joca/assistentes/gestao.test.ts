import { assert, it } from "@effect/vitest";
import {
  AssistantId,
  CommandId,
  type JocaAssistant,
  type JocaAssistantCreateInput,
  type JocaAssistantsError,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  type ServerProvider,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { MUDAR_CAMINHOS, MudancaDeCaminhos } from "../copias/assistentes.ts";
import { mudarCaminhosRepostos } from "../copias/caminhos.ts";
import { bancada } from "./bancada.testkit.ts";
import * as JocaGestao from "./gestao.ts";
import * as JocaAssistentes from "./JocaAssistentes.ts";
import * as JocaSkills from "./skills.ts";

const encodeMudanca = Schema.encodeEffect(Schema.fromJsonString(MudancaDeCaminhos));
const comBancada = Effect.provide(
  Layer.mergeAll(JocaGestao.layer, JocaAssistentes.layer, JocaSkills.layer).pipe(
    Layer.provideMerge(bancada()),
  ),
);
const id = AssistantId.make("0d9c1a52-8f0e-4b6e-9d53-5b1f6f0a7c11");
const pedido = (extra: Partial<JocaAssistantCreateInput> = {}): JocaAssistantCreateInput => ({
  requestId: id,
  name: "Bia",
  instructions: "Trata das encomendas.",
  ...extra,
});
const motivo = <A, R>(effect: Effect.Effect<A, JocaAssistantsError, R>) =>
  Effect.flip(effect).pipe(Effect.map((error) => error.reason));

/** An older version let a live assistant's project go, so its row still names one that is gone. */
const retirarProjeto = Effect.fn("retirarProjeto")(function* (assistente: JocaAssistant) {
  const projects = yield* ProjectService.ProjectService;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE assistants SET state = 'creating' WHERE assistant_id = ${assistente.id}`;
  yield* projects.delete({
    commandId: CommandId.make("remove-project"),
    projectId: assistente.projectId!,
    force: true,
  });
  yield* sql`UPDATE assistants SET state = 'ready' WHERE assistant_id = ${assistente.id}`;
});

it.effect("the same request creates one assistant, with its folder, project and chat", () =>
  Effect.gen(function* () {
    const gestao = yield* JocaGestao.JocaAssistentesGestao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const settings = yield* ServerSettings.ServerSettingsService;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { baseDir } = yield* ServerConfig.ServerConfig;
    const raiz = path.join(baseDir, "assistentes");
    yield* gestao.retomar;
    assert.isFalse(yield* fileSystem.exists(raiz));

    const [bia, outra] = yield* Effect.all([gestao.criar(pedido()), gestao.criar(pedido())], {
      concurrency: "unbounded",
    });

    assert.deepEqual(outra, bia);
    assert.equal((yield* assistentes.listar).length, 1);
    assert.equal(bia.state, "ready");
    const pasta = yield* assistentes.secretaria(id);
    assert.equal(pasta, path.join(raiz, id));
    assert.equal(
      yield* fileSystem.readFileString(path.join(pasta, "INSTRUCOES.md")),
      "Trata das encomendas.\n",
    );
    const chat = yield* threads.getThreadShell(bia.mainThreadId!);
    assert.equal(chat?.title, "Bia");
    assert.equal(chat?.projectId, bia.projectId);
    assert.isNull(
      (yield* settings.getSettings).projectSettingsOverrides[bia.projectId!]
        ?.sidebarAutoSettleAfterDays,
    );
    assert.deepEqual(yield* assistentes.autoridadeDoFio(bia.mainThreadId!), {
      tipo: "assistente",
      assistantId: id,
      environmentId: null,
      papel: "main",
    });
  }).pipe(comBancada),
);

it.effect("a repeated request keeps what the person corrected in between", () =>
  Effect.gen(function* () {
    const gestao = yield* JocaGestao.JocaAssistentesGestao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const bia = yield* gestao.criar(pedido());

    const corrigida = yield* gestao.criar(
      pedido({ name: "Beatriz", instructions: "Trata das devoluções." }),
    );

    assert.deepInclude(corrigida, { id, name: "Beatriz", mainThreadId: bia.mainThreadId });
    assert.equal((yield* assistentes.listar).length, 1);
    assert.equal(
      yield* fileSystem.readFileString(
        path.join(yield* assistentes.secretaria(id), "INSTRUCOES.md"),
      ),
      "Trata das devoluções.\n",
    );
  }).pipe(comBancada),
);

it.effect("the project of a live assistant can't be removed or archived on its own", () =>
  Effect.gen(function* () {
    const gestao = yield* JocaGestao.JocaAssistentesGestao;
    const projects = yield* ProjectService.ProjectService;
    const bia = yield* gestao.criar(pedido());

    const recusa = yield* Effect.flip(
      projects.delete({
        commandId: CommandId.make("remove-project"),
        projectId: bia.projectId!,
        force: true,
      }),
    );

    assert.include(recusa.message, "Bia");
    assert.isTrue(Option.isSome(yield* projects.getById(bia.projectId!)));

    const arquivo = yield* Effect.flip(
      projects.update({
        commandId: CommandId.make("archive-project"),
        projectId: bia.projectId!,
        archived: true,
      }),
    );

    assert.include(arquivo.message, "Bia");
    assert.isNull(Option.getOrThrow(yield* projects.getById(bia.projectId!)).archivedAt ?? null);
  }).pipe(comBancada),
);

it.effect("changes from an old version are refused, and a deleted chat comes back", () =>
  Effect.gen(function* () {
    const gestao = yield* JocaGestao.JocaAssistentesGestao;
    const projects = yield* ProjectService.ProjectService;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const bia = yield* gestao.criar(pedido());
    const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };

    const nova = yield* gestao.atualizar(id, bia.revision, { name: "Rita", modelSelection });

    assert.deepInclude(nova, { name: "Rita", modelSelection, revision: bia.revision + 1 });
    const project = Option.getOrThrow(yield* projects.getById(bia.projectId!));
    assert.equal(project.title, "Rita");
    const chat = yield* threads.getThreadShell(bia.mainThreadId!);
    assert.deepInclude(chat, { title: "Rita", modelSelection });
    assert.equal(yield* motivo(gestao.atualizar(id, bia.revision, { name: "Ana" })), "conflict");

    yield* threads.dispatch({
      type: "thread.delete",
      commandId: "delete-chat" as never,
      threadId: bia.mainThreadId!,
    });
    const aberto = yield* gestao.garantirChat(id);
    assert.notEqual(aberto.threadId, bia.mainThreadId);
    assert.deepEqual(yield* gestao.garantirChat(id), aberto);
  }).pipe(comBancada),
);

it.effect("an assistant whose project was removed opens again in the same folder", () =>
  Effect.gen(function* () {
    const gestao = yield* JocaGestao.JocaAssistentesGestao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const projects = yield* ProjectService.ProjectService;
    const settings = yield* ServerSettings.ServerSettingsService;
    const bia = yield* gestao.criar(pedido());
    yield* retirarProjeto(bia);

    const aberto = yield* gestao.garantirChat(id);

    assert.notEqual(aberto.projectId, bia.projectId);
    const project = Option.getOrThrow(yield* projects.getById(aberto.projectId));
    assert.equal(project.workspaceRoot, yield* assistentes.secretaria(id));
    assert.deepInclude(yield* assistentes.obter(id), {
      projectId: aberto.projectId,
      mainThreadId: aberto.threadId,
    });
    assert.isNull(
      (yield* settings.getSettings).projectSettingsOverrides[aberto.projectId]
        ?.sidebarAutoSettleAfterDays,
    );
    assert.deepEqual(yield* gestao.garantirChat(id), aberto);
  }).pipe(comBancada),
);

it.effect("its routines follow it to the new project, turned off, and say why", () =>
  Effect.gen(function* () {
    const gestao = yield* JocaGestao.JocaAssistentesGestao;
    const tasks = yield* ScheduledTaskService.ScheduledTaskService;
    const bia = yield* gestao.criar(pedido());
    const rotina = (chave: string, enabled: boolean) =>
      tasks.upsert({
        id: ScheduledTaskId.make(chave),
        title: chave,
        prompt: "Resume o dia.",
        projectId: bia.projectId!,
        assistantId: id,
        schedule: { type: "interval", everyMs: 3_600_000 },
        enabled,
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
      });
    yield* rotina("ligada", true);
    yield* rotina("parada", false);
    yield* retirarProjeto(bia);

    const { projectId } = yield* gestao.garantirChat(id);

    const ligada = ScheduledTaskId.make("ligada");
    assert.deepInclude(yield* tasks.find(ligada), {
      projectId,
      enabled: false,
      nextRunAt: null,
      lastRunError: "Turned off: the project it worked in was removed.",
    });
    // The person had stopped this one, so it does not count as turned off now.
    assert.deepInclude(yield* tasks.find(ScheduledTaskId.make("parada")), {
      projectId,
      enabled: false,
      lastRunError: null,
    });
    yield* tasks.setEnabled({ id: ligada, enabled: true });
    assert.deepInclude(yield* tasks.find(ligada), { enabled: true, lastRunError: null });
  }).pipe(comBancada),
);

it.live("an assistant whose project was removed can still be deleted", () =>
  Effect.gen(function* () {
    const gestao = yield* JocaGestao.JocaAssistentesGestao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const fileSystem = yield* FileSystem.FileSystem;
    const bia = yield* gestao.criar(pedido());
    yield* retirarProjeto(bia);

    assert.isTrue(yield* fileSystem.exists(yield* gestao.apagar(id, "Bia")));
    assert.deepEqual(yield* assistentes.listar, []);
  }).pipe(comBancada),
);

// Windows ignores the folder's mode.
it.live.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "a folder somebody still has open is said without its path",
  () =>
    Effect.gen(function* () {
      const gestao = yield* JocaGestao.JocaAssistentesGestao;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      yield* gestao.criar(pedido());
      const { baseDir } = yield* ServerConfig.ServerConfig;
      // A place that takes nothing new: the move fails like on a folder in use.
      const apagados = path.join(baseDir, "assistentes", ".apagados");
      yield* fileSystem.makeDirectory(apagados, { recursive: true });
      yield* fileSystem.chmod(apagados, 0o500);

      const erro = yield* Effect.flip(gestao.apagar(id, "Bia"));

      assert.equal(erro.reason, "busy");
      assert.notMatch(erro.detail, /[\\/]/u);
      yield* fileSystem.chmod(apagados, 0o700);
      yield* gestao.retomar;
    }).pipe(comBancada),
);

// Live clock: Windows can hold the folder for a moment and the move waits for it.
it.live("deleting keeps the folder, stops the routines and archives the chat", () =>
  Effect.gen(function* () {
    const gestao = yield* JocaGestao.JocaAssistentesGestao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const projects = yield* ProjectService.ProjectService;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const tasks = yield* ScheduledTaskService.ScheduledTaskService;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const bia = yield* gestao.criar(pedido());
    const pasta = yield* assistentes.secretaria(id);
    const { task } = yield* tasks.upsert({
      title: "Resumo",
      prompt: "Resume o dia.",
      projectId: bia.projectId!,
      assistantId: id,
      schedule: { type: "interval", everyMs: 3_600_000 },
      enabled: true,
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      runtimeMode: "full-access",
      interactionMode: "default",
    });
    assert.equal(yield* motivo(gestao.apagar(id, "Outra")), "invalid");

    const guardada = yield* gestao.apagar(id, "Bia");

    assert.equal(path.basename(path.dirname(guardada)), ".apagados");
    assert.isTrue(yield* fileSystem.exists(path.join(guardada, "INSTRUCOES.md")));
    assert.isFalse(yield* fileSystem.exists(pasta));
    assert.deepEqual(yield* assistentes.listar, []);
    assert.isFalse((yield* tasks.find(ScheduledTaskId.make(task.id)))?.enabled);
    assert.isNotNull((yield* threads.getThreadShell(bia.mainThreadId!))?.archivedAt);
    const project = Option.getOrThrow(yield* projects.getById(bia.projectId!));
    assert.equal(project.workspaceRoot, guardada);
    // Its archived chats still open, but it is not a project to work in.
    assert.deepEqual(yield* assistentes.projetos, [bia.projectId!]);
    assert.equal(yield* motivo(gestao.apagar(id, "Bia")), "not-found");
  }).pipe(comBancada),
);

it.effect("a restart finishes a written assistant and undoes one without instructions", () =>
  Effect.gen(function* () {
    const gestao = yield* JocaGestao.JocaAssistentesGestao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const sql = yield* SqlClient.SqlClient;
    const fileSystem = yield* FileSystem.FileSystem;
    const bia = yield* gestao.criar(pedido());
    // As left by a stop after the folder was written and before the chat was noted.
    yield* sql`
      UPDATE assistants SET state = 'creating', project_id = NULL, main_thread_id = NULL
    `;
    yield* gestao.retomar.pipe(TestClock.withLive);
    const retomada = yield* assistentes.obter(id);
    assert.deepInclude(retomada, {
      state: "ready",
      projectId: bia.projectId,
      mainThreadId: bia.mainThreadId,
    });

    const pasta = yield* assistentes.secretaria(id);
    yield* fileSystem.remove(`${pasta}/INSTRUCOES.md`);
    yield* sql`UPDATE assistants SET state = 'creating'`;
    yield* gestao.retomar.pipe(TestClock.withLive);
    assert.deepEqual(yield* assistentes.listar, []);
    assert.isFalse(yield* fileSystem.exists(pasta));

    // Undone up to its folder, which something held: the project is already gone.
    const outra = yield* gestao.criar(pedido());
    yield* retirarProjeto(outra);
    yield* fileSystem.remove(`${pasta}/INSTRUCOES.md`);
    yield* sql`UPDATE assistants SET state = 'creating'`;
    yield* gestao.retomar.pipe(TestClock.withLive);
    assert.deepEqual(yield* assistentes.listar, []);
    assert.isFalse(yield* fileSystem.exists(pasta));

    // Half deleted: the folder already moved.
    yield* gestao.criar(pedido());
    yield* sql`UPDATE assistants SET state = 'deleting', workspace_root = ${`${pasta}-moved`}`;
    yield* fileSystem.makeDirectory(`${pasta}/../.apagados/${id}-2026-12-01`, { recursive: true });
    yield* gestao.retomar.pipe(TestClock.withLive);
    assert.deepEqual(yield* assistentes.listar, []);
  }).pipe(comBancada),
);

it.effect("undoes a half-made assistant whose folder a process still holds for a moment", () =>
  Effect.gen(function* () {
    const gestao = yield* JocaGestao.JocaAssistentesGestao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const sql = yield* SqlClient.SqlClient;
    const fileSystem = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    yield* gestao.criar(pedido());
    const pasta = yield* assistentes.secretaria(id);
    yield* fileSystem.remove(`${pasta}/INSTRUCOES.md`);
    yield* sql`UPDATE assistants SET state = 'creating'`;
    // Windows refuses to remove the folder a process runs in.
    const preso = yield* spawner.spawn(
      ChildProcess.make(
        process.execPath,
        ["-e", "console.log('here'); setTimeout(() => {}, 1500)"],
        { cwd: pasta },
      ),
    );
    yield* preso.stdout.pipe(Stream.take(1), Stream.runDrain);
    yield* gestao.retomar.pipe(TestClock.withLive);
    assert.deepEqual(yield* assistentes.listar, []);
    assert.isFalse(yield* fileSystem.exists(pasta));
  }).pipe(Effect.scoped, comBancada),
);

it.effect("a bad image or skill leaves nothing behind; good ones are copied in", () =>
  Effect.gen(function* () {
    const gestao = yield* JocaGestao.JocaAssistentesGestao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const skills = yield* JocaSkills.JocaSkillsDoAssistente;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const config = yield* ServerConfig.ServerConfig;
    const anexo = (nome: string, bytes: Uint8Array) =>
      fileSystem
        .makeDirectory(config.attachmentsDir, { recursive: true })
        .pipe(Effect.andThen(fileSystem.writeFile(path.join(config.attachmentsDir, nome), bytes)));
    yield* anexo("falsa.png", new TextEncoder().encode("<svg/>"));
    assert.equal(
      yield* motivo(gestao.criar(pedido({ image: { attachmentId: "falsa" } }))),
      "invalid",
    );
    assert.equal(
      yield* motivo(gestao.criar(pedido({ skillPaths: [config.attachmentsDir] }))),
      "invalid",
    );
    assert.deepEqual(yield* assistentes.listar, []);
    assert.isFalse(yield* fileSystem.exists(path.join(config.baseDir, "assistentes", id)));

    const origem = path.join(config.baseDir, "origem", "encomendas");
    yield* fileSystem.makeDirectory(origem, { recursive: true });
    yield* fileSystem.writeFileString(
      path.join(origem, "SKILL.md"),
      "---\nname: encomendas\ndescription: Segue encomendas\n---\n",
    );
    yield* anexo("boa.png", Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1));
    const bia = yield* gestao.criar(
      pedido({ image: { attachmentId: "boa" }, skillPaths: [origem] }),
    );
    const pasta = yield* assistentes.secretaria(id);
    assert.equal(bia.image?.kind, "file");
    assert.deepEqual(yield* skills.ler(id), [
      {
        name: "encomendas",
        description: "Segue encomendas",
        path: path.join(pasta, ".agents", "skills", "encomendas", "SKILL.md"),
      },
    ]);
    // A copy says where it came from, and is never written over once the assistant changed it.
    const [copiada] = yield* skills.lerComOrigem(id);
    assert.equal(copiada?.origin, path.join(origem, "SKILL.md"));
    assert.isFalse(copiada?.changed);
    const outra = path.join(config.baseDir, "plugin", "encomendas");
    yield* fileSystem.makeDirectory(outra, { recursive: true });
    yield* fileSystem.writeFileString(path.join(outra, "SKILL.md"), "outra");
    assert.equal(yield* motivo(skills.juntar(id, outra)), "invalid");
    const dele = path.join(pasta, ".agents", "skills", "encomendas", "SKILL.md");
    yield* fileSystem.writeFileString(dele, "melhorada");
    assert.isTrue((yield* skills.lerComOrigem(id))[0]?.changed);
    assert.equal(yield* motivo(skills.juntar(id, origem)), "invalid");
    assert.equal(yield* fileSystem.readFileString(dele), "melhorada");
    const daPessoa = path.join(pasta, ".claude", "skills", "minha");
    yield* fileSystem.makeDirectory(daPessoa);
    yield* fileSystem.writeFileString(path.join(daPessoa, "SKILL.md"), "");
    // What an assistant already used before the app kept this list goes on in use.
    yield* fileSystem.remove(path.join(config.baseDir, "skills", ".aprovadas"), {
      recursive: true,
    });
    assert.lengthOf(yield* skills.ler(id), 1);
    yield* skills.espelhar(id);
    assert.lengthOf(yield* skills.ler(id), 1);
    const copia = path.join(pasta, ".claude", "skills", "encomendas", "SKILL.md");
    assert.isTrue(yield* fileSystem.exists(copia));
    yield* skills.retirar(id, "encomendas");
    assert.isFalse(yield* fileSystem.exists(copia));
    assert.isTrue(yield* fileSystem.exists(daPessoa));

    assert.isNull((yield* gestao.definirImagem(id, null)).image);
    assert.deepEqual(yield* fileSystem.readDirectory(path.join(pasta, ".perfil")), []);
  }).pipe(comBancada),
);

it.effect("after a restore, projects point at this data folder and the chat stays permanent", () =>
  Effect.gen(function* () {
    const gestao = yield* JocaGestao.JocaAssistentesGestao;
    const projects = yield* ProjectService.ProjectService;
    const settings = yield* ServerSettings.ServerSettingsService;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { baseDir, stateDir } = yield* ServerConfig.ServerConfig;
    const bia = yield* gestao.criar(pedido());
    // Where things were on the machine the copy came from.
    const antiga = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-antiga-" });
    const solta = path.join(antiga, "scratch", "um-chat");
    yield* fileSystem.makeDirectory(solta, { recursive: true });
    const { project } = yield* projects.bootstrap({
      commandId: CommandId.make("folderless"),
      projectId: ProjectId.make("project-folderless"),
      title: "Sem projeto",
      workspaceRoot: solta,
    });
    const origem = path.dirname(path.dirname(project.workspaceRoot));
    yield* fileSystem.makeDirectory(path.join(stateDir, "joca-copias"), { recursive: true });
    const pedidoDeMudanca = path.join(stateDir, "joca-copias", MUDAR_CAMINHOS);
    yield* fileSystem.writeFileString(
      pedidoDeMudanca,
      yield* encodeMudanca({ id: "teste", origem, secretarias: [] }),
    );
    yield* settings.updateProjectSettingsOverrides(bia.projectId!, () => ({}));

    yield* mudarCaminhosRepostos;
    yield* gestao.retomar;

    const movido = yield* projects.getById(project.id);
    const destino = path.join(baseDir, "scratch", "um-chat");
    assert.equal(Option.getOrThrow(movido).workspaceRoot, destino);
    assert.isTrue(yield* fileSystem.exists(destino));
    assert.isFalse(yield* fileSystem.exists(pedidoDeMudanca));
    const excecoes = (yield* settings.getSettings).projectSettingsOverrides[bia.projectId!];
    assert.strictEqual(excecoes?.sidebarAutoSettleAfterDays, null);

    // A copy taken here carries the commands of that restore. Restored on a third machine, the
    // project says where this one had it, and has to move all the same.
    const noutra = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-segunda-" });
    yield* fileSystem.makeDirectory(path.join(noutra, "scratch", "um-chat"), { recursive: true });
    yield* projects.update({
      commandId: CommandId.make("como-veio-na-copia"),
      projectId: project.id,
      workspaceRoot: path.join(noutra, "scratch", "um-chat"),
    });
    yield* fileSystem.writeFileString(
      pedidoDeMudanca,
      yield* encodeMudanca({ id: "segunda", origem: noutra, secretarias: [] }),
    );
    yield* mudarCaminhosRepostos;
    assert.equal(Option.getOrThrow(yield* projects.getById(project.id)).workspaceRoot, destino);
  }).pipe(comBancada),
);

it.effect("a new assistant starts on a provider this computer has, not one it only knows of", () =>
  Effect.gen(function* () {
    const gestao = yield* JocaGestao.JocaAssistentesGestao;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    // The app's model is Codex's, which is not installed here.
    const bia = yield* gestao.criar(pedido());
    const chat = yield* threads.getThreadShell(bia.mainThreadId!);
    // The model a person's own new chat gets, not the small one that writes titles.
    assert.deepEqual(chat?.modelSelection, {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-opus-5-6",
    });
  }).pipe(
    Effect.provide(
      Layer.mergeAll(JocaGestao.layer, JocaAssistentes.layer, JocaSkills.layer).pipe(
        Layer.provideMerge(
          bancada({
            providers: ["codex", "claudeAgent"].map(
              (driver) =>
                ({
                  instanceId: driver,
                  driver,
                  enabled: true,
                  installed: driver !== "codex",
                  status: "ready",
                  auth: { status: "authenticated" },
                  models: [],
                }) as unknown as ServerProvider,
            ),
          }),
        ),
      ),
    ),
  ),
);

it.effect("an assistant is never made, changed or left on a provider it cannot use", () =>
  Effect.gen(function* () {
    const gestao = yield* JocaGestao.JocaAssistentesGestao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const settings = yield* ServerSettings.ServerSettingsService;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const cursor = { instanceId: ProviderInstanceId.make("cursor"), model: "auto" };
    assert.equal(yield* motivo(gestao.criar(pedido({ modelSelection: cursor }))), "invalid");
    assert.lengthOf(yield* assistentes.listar, 0);

    // The app may use it for the person's own chats: the assistant starts on one of its own.
    yield* settings.updateSettings({ defaultModelSelection: cursor });
    const bia = yield* gestao.criar(pedido());
    const doChat = Effect.map(
      threads.getThreadShell(bia.mainThreadId!),
      (chat) => chat?.modelSelection.instanceId,
    );
    const antes = yield* doChat;
    assert.equal(antes, "codex");
    assert.equal(
      yield* motivo(gestao.atualizar(id, bia.revision, { name: "Rui", modelSelection: cursor })),
      "invalid",
    );
    assert.equal((yield* assistentes.obter(id)).name, "Bia");
    assert.equal(yield* doChat, antes);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(JocaGestao.layer, JocaAssistentes.layer, JocaSkills.layer).pipe(
        Layer.provideMerge(
          bancada({
            providers: ["cursor", "codex"].map(
              (driver) =>
                ({
                  instanceId: driver,
                  driver,
                  enabled: true,
                  installed: true,
                  status: "ready",
                  auth: { status: "authenticated" },
                  models: [],
                }) as unknown as ServerProvider,
            ),
          }),
        ),
      ),
    ),
  ),
);
