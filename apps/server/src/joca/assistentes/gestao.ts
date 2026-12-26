/**
 * Creates, changes and deletes assistants. Apart from `JocaAssistentes`, which the turn start reads:
 * this needs `ThreadManagementService`, and the orchestrator is built from the turn start.
 */
import {
  type AssistantId,
  CommandId,
  DEFAULT_MODEL,
  DEFAULT_MODEL_BY_PROVIDER,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  type JocaAssistant,
  type JocaAssistantCreateInput,
  type JocaAssistantImageInput,
  type JocaAssistantPatch,
  JocaAssistantsError,
  JocaAssistantVoice,
  JocaProactivity,
  ModelSelection,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import {
  FORNECEDOR_FORA_DOS_ASSISTENTES,
  serveParaAssistentes,
} from "@t3tools/shared/jocaFornecedores";
import {
  fallbackTextGenerationModelSelection,
  resolveTextGenerationModelSelection,
} from "@t3tools/shared/serverSettings";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../../project/ManagedProjectFolders.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { ESPERA, guardarSecretaria, pararTrabalho } from "./apagar.ts";
import { chatPrincipalDoJoca } from "../assistente/rotinas/projeto.ts";
import {
  erroDeDisco,
  escreverInstrucoes,
  INSTRUCOES,
  raizDosAssistentes,
  semearSecretaria,
} from "./criar.ts";
import { forgetAssistant } from "../virtual/forget.ts";
import { guardarImagem, limparImagens } from "./imagem.ts";
import * as JocaAssistentes from "./JocaAssistentes.ts";
import { apagarPassagemDe } from "./mudado.ts";
import * as JocaSkills from "./skills.ts";

export class JocaAssistentesGestao extends Context.Service<
  JocaAssistentesGestao,
  {
    readonly criar: (
      input: JocaAssistantCreateInput,
    ) => Effect.Effect<JocaAssistant, JocaAssistantsError>;
    readonly atualizar: (
      id: AssistantId,
      baseRevision: number,
      patch: JocaAssistantPatch,
    ) => Effect.Effect<JocaAssistant, JocaAssistantsError>;
    readonly definirImagem: (
      id: AssistantId,
      image: JocaAssistantImageInput | null,
    ) => Effect.Effect<JocaAssistant, JocaAssistantsError>;
    /** Where the folder was kept. */
    readonly apagar: (
      id: AssistantId,
      confirmName: string,
    ) => Effect.Effect<string, JocaAssistantsError>;
    /** The permanent chat, made again if the person deleted it. */
    readonly garantirChat: (
      id: AssistantId,
    ) => Effect.Effect<
      { readonly projectId: ProjectId; readonly threadId: ThreadId },
      JocaAssistantsError
    >;
    /** The project's permanent chat, made when it has none. */
    readonly chatDoProjeto: (
      projectId: ProjectId,
      name: string,
    ) => Effect.Effect<ThreadId, JocaAssistantsError>;
    /** Always a new one, named by its first message: without an assistant no chat is permanent. */
    readonly chatSolto: (projectId: ProjectId) => Effect.Effect<ThreadId, JocaAssistantsError>;
    /** Finishes or undoes what a restart left half done. Never fails. */
    readonly retomar: Effect.Effect<void>;
  }
>()("t3/joca/assistentes/gestao/JocaAssistentesGestao") {}

interface Linha {
  readonly id: AssistantId;
  readonly name: string;
  readonly state: JocaAssistant["state"];
  readonly origin: JocaAssistant["origin"];
  readonly pasta: string;
  readonly projectId: ProjectId | null;
  readonly mainThreadId: ThreadId | null;
}

const encodeImage = Schema.encodeEffect(Schema.fromJsonString(JocaAssistentes.StoredImage));
const encodeVoice = Schema.encodeEffect(Schema.fromJsonString(JocaAssistantVoice));
const encodeModel = Schema.encodeEffect(Schema.fromJsonString(ModelSelection));
const encodeProactivity = Schema.encodeEffect(Schema.fromJsonString(JocaProactivity));

const eErroDosAssistentes = Schema.is(JocaAssistantsError);

/** Keeps the errors the person can act on; anything else is logged and becomes `detail`. */
const falhou =
  (detail: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.tapError((cause) =>
        eErroDosAssistentes(cause) ? Effect.void : Effect.logError(detail, { cause }),
      ),
      Effect.mapError((cause) => (eErroDosAssistentes(cause) ? cause : erroDeDisco(detail))),
    );

const iguais = Schema.toEquivalence(
  Schema.NullOr(Schema.Union([ModelSelection, JocaAssistantVoice])),
);

const nulo = <A, E, R>(
  valor: A | null | undefined,
  encode: (valor: A) => Effect.Effect<string, E, R>,
): Effect.Effect<string | null, E, R> => (valor == null ? Effect.succeed(null) : encode(valor));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const managedFolders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const projects = yield* ProjectService.ProjectService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const tasks = yield* ScheduledTaskService.ScheduledTaskService;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const assistentes = yield* JocaAssistentes.JocaAssistentes;
  const skills = yield* JocaSkills.JocaSkillsDoAssistente;
  // One change at a time: a create and a delete of the same assistant never interleave.
  const cadeado = yield* Semaphore.make(1);

  const raiz = raizDosAssistentes(config.baseDir, path);
  const comDisco = <A, E>(
    effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Digest.Digest>,
  ) =>
    effect.pipe(
      Effect.provideService(Digest.Digest, digest),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
  /** `skills.juntar` names a skill by its folder. */
  const daPasta = (origem: string, nome: string) =>
    path.basename(path.basename(origem) === "SKILL.md" ? path.dirname(origem) : origem) === nome;
  const agora = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const novoComando = (acao: string) =>
    random.uuidV4().pipe(Effect.map((id) => CommandId.make(`joca-assistant:${acao}:${id}`)));

  const lerLinhas = sql<Linha>`
    SELECT assistant_id AS id, name, state, origin, workspace_root AS pasta,
      project_id AS "projectId", main_thread_id AS "mainThreadId"
    FROM assistants ORDER BY created_at, assistant_id
  `.pipe(falhou("Could not read the assistants."));
  const procurarLinha = (id: AssistantId) =>
    lerLinhas.pipe(Effect.map((linhas) => linhas.find((linha) => linha.id === id)));
  const lerPronto = Effect.fnUntraced(function* (id: AssistantId) {
    const linha = yield* procurarLinha(id);
    if (linha === undefined) {
      return yield* new JocaAssistantsError({
        reason: "not-found",
        detail: "This assistant does not exist on this machine.",
      });
    }
    if (linha.state !== "ready" || linha.projectId === null || linha.mainThreadId === null) {
      return yield* new JocaAssistantsError({
        reason: "busy",
        detail:
          linha.state === "deleting"
            ? "This assistant is being deleted."
            : "This assistant is still being prepared.",
      });
    }
    return { ...linha, projectId: linha.projectId, mainThreadId: linha.mainThreadId };
  });

  /** The permanent chat never settles or archives by itself; a null model goes back to the app's. */
  const definirExcecoes = (projectId: ProjectId, model: ModelSelection | null) =>
    serverSettings.updateProjectSettingsOverrides(projectId, (atuais) => {
      const { defaultModelSelection: _anterior, ...resto } = atuais ?? {};
      return {
        ...resto,
        ...(model === null ? {} : { defaultModelSelection: model }),
        sidebarAutoSettleAfterDays: null,
        sidebarAutoSettleOnMerge: false,
      };
    });

  const serve = Effect.fnUntraced(function* (modelo: ModelSelection) {
    const doModelo = (yield* providerRegistry.getProviders).find(
      ({ instanceId }) => instanceId === modelo.instanceId,
    );
    return serveParaAssistentes(doModelo?.driver ?? modelo.instanceId);
  });

  const exigirQueSirva = Effect.fnUntraced(function* (modelo: ModelSelection | null | undefined) {
    if (modelo == null || (yield* serve(modelo))) return;
    return yield* new JocaAssistantsError({
      reason: "invalid",
      detail: FORNECEDOR_FORA_DOS_ASSISTENTES,
    });
  });

  /** The model a new chat starts with on this provider, not the small one that writes titles. */
  const modeloDeConversa = (
    instanceId: ProviderInstanceId,
    providers: ReadonlyArray<ServerProvider>,
  ): ModelSelection => {
    const provider = providers.find((entry) => entry.instanceId === instanceId);
    const daCasa = (provider?.models ?? []).filter((entry) => !entry.isCustom);
    return {
      instanceId,
      model:
        (daCasa.find((entry) => entry.isDefault) ?? daCasa[0] ?? provider?.models[0])?.slug ??
        DEFAULT_MODEL_BY_PROVIDER[provider?.driver ?? ProviderDriverKind.make(instanceId)] ??
        DEFAULT_MODEL,
    };
  };

  /** Without a project: what the app uses where nobody chose a model. */
  const omissoes = Effect.fnUntraced(function* (projectId?: ProjectId) {
    const settings = yield* serverSettings.getSettings;
    const usadas =
      projectId === undefined ? settings : resolveProjectSettings(settings, projectId).settings;
    const providers = yield* providerRegistry.getProviders;
    const daApp =
      usadas.defaultModelSelection ??
      modeloDeConversa(
        resolveTextGenerationModelSelection(settings, providers).instanceId,
        providers,
      );
    const aqui = (instanceId: ProviderInstanceId) =>
      providers.some(
        (provider) =>
          provider.instanceId === instanceId &&
          serveParaAssistentes(provider.driver) &&
          provider.enabled &&
          provider.installed &&
          provider.status !== "error" &&
          provider.auth.status !== "unauthenticated",
      );
    // The app's own choice may be one an assistant cannot use, or one this computer does not have.
    const outro = aqui(daApp.instanceId)
      ? null
      : fallbackTextGenerationModelSelection(settings.providerInstances, aqui, settings);
    return {
      modelSelection: outro === null ? daApp : modeloDeConversa(outro.instanceId, providers),
      runtimeMode: usadas.defaultRuntimeMode,
    };
  });

  const criarChat = Effect.fnUntraced(function* (projectId: ProjectId, name: string | null) {
    const threadId = ThreadId.make(yield* random.uuidV4());
    yield* threads.dispatch({
      type: "thread.create",
      createdBy: "user",
      creationSource: "server",
      commandId: yield* novoComando("chat"),
      threadId,
      projectId,
      ...(name === null ? { title: "New thread" } : { title: name, titleRenamed: true }),
      ...(yield* omissoes(projectId)),
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      branch: null,
      worktreePath: null,
    });
    return threadId;
  });

  const chatOuNovo = Effect.fnUntraced(function* (projectId: ProjectId, name: string) {
    const { threads: shells } = yield* threads.getShellSnapshot({ projectId });
    return chatPrincipalDoJoca(shells)?.id ?? (yield* criarChat(projectId, name));
  });

  /** Finds the project of its folder, or makes it: also for one whose project was removed. */
  const abrirProjeto = Effect.fnUntraced(function* (linha: Linha) {
    const { project } = yield* projects.bootstrap({
      commandId: yield* novoComando("project"),
      projectId: ProjectId.make(yield* random.uuidV4()),
      title: linha.name,
      workspaceRoot: linha.pasta,
    });
    yield* sql`
      UPDATE assistants SET project_id = ${project.id} WHERE assistant_id = ${linha.id}
    `;
    yield* tasks.adoptFolderTasks(project.id);
    const { modelSelection } = yield* assistentes.obter(linha.id);
    yield* definirExcecoes(project.id, modelSelection);
    return project.id;
  });

  /** From a written folder to a ready assistant. Each step finds what an earlier try made. */
  const acabarDeCriar = Effect.fn("JocaAssistentesGestao.acabarDeCriar")(function* (linha: Linha) {
    const threadId = yield* chatOuNovo(yield* abrirProjeto(linha), linha.name);
    yield* sql`
      UPDATE assistants SET state = 'ready', main_thread_id = ${threadId}, updated_at = ${yield* agora}
      WHERE assistant_id = ${linha.id}
    `;
  });

  /** Only what creating made: a folder under ours, its project and the row. */
  const desfazer = Effect.fn("JocaAssistentesGestao.desfazer")(
    function* (id: AssistantId) {
      const linha = yield* procurarLinha(id);
      if (linha === undefined || linha.state !== "creating") return;
      if (linha.projectId !== null) {
        yield* (
          projects
            .delete({
              commandId: yield* novoComando("undo"),
              projectId: linha.projectId,
              force: true,
            })
            // An earlier try already removed it and stopped at the folder.
            .pipe(Effect.catchTags({ ProjectNotFoundError: () => Effect.void }))
        );
      }
      if (path.dirname(linha.pasta) === raiz) {
        yield* fileSystem
          .remove(linha.pasta, { recursive: true, force: true })
          .pipe(Effect.retry(ESPERA));
      }
      yield* sql`DELETE FROM assistants WHERE assistant_id = ${id} AND state = 'creating'`;
    },
    (effect, id) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logError("Could not undo a half-made assistant; the next start tries again", {
            id,
            cause,
          }),
        ),
      ),
  );

  /** The answer to the first try was lost: what the person changed since is written over it. */
  const repetirCriacao = Effect.fn("JocaAssistentesGestao.repetirCriacao")(function* (
    input: JocaAssistantCreateInput,
  ) {
    const id = input.requestId;
    const feito = yield* assistentes.obter(id);
    const patch: JocaAssistantPatch = {
      ...(input.name === feito.name ? {} : { name: input.name }),
      ...(iguais(input.voice ?? null, feito.voice) ? {} : { voice: input.voice ?? null }),
      ...(iguais(input.modelSelection ?? null, feito.modelSelection)
        ? {}
        : { modelSelection: input.modelSelection ?? null }),
    };
    if (Object.keys(patch).length > 0) yield* atualizarCom(id, feito.revision, patch);
    const pasta = yield* assistentes.secretaria(id);
    const escritas = yield* fileSystem.readFileString(path.join(pasta, INSTRUCOES));
    if (escritas.trim() !== input.instructions.trim()) {
      yield* escreverInstrucoes(pasta, input.instructions);
    }
    if (input.image != null || feito.image !== null) {
      yield* definirImagemCom(id, input.image ?? null);
    }
    const pedidas = input.skillPaths ?? [];
    yield* Effect.forEach(
      (yield* skills.ler(id)).filter(
        ({ name }) => !pedidas.some((origem) => daPasta(origem, name)),
      ),
      ({ name }) => skills.retirar(id, name),
      { discard: true },
    );
    yield* Effect.forEach(pedidas, (origem) => skills.juntar(id, origem), { discard: true });
    return yield* assistentes.obter(id);
  }, comDisco);

  const criar: JocaAssistentesGestao["Service"]["criar"] = Effect.fn("JocaAssistentesGestao.criar")(
    function* (input) {
      const id = input.requestId;
      const existente = yield* procurarLinha(id);
      if (existente?.state === "ready") return yield* repetirCriacao(input);
      if (existente !== undefined) {
        return yield* new JocaAssistantsError({
          reason: "busy",
          detail: "This assistant is still being prepared or deleted. Try again in a moment.",
        });
      }
      if (Option.isNone(yield* managedFolders.scratchRoot)) {
        yield* Effect.logWarning("Assistants are not available: the data folder is in a Git repo", {
          pasta: config.baseDir,
        });
        return yield* new JocaAssistantsError({
          reason: "unavailable",
          detail:
            "Assistants are not available on this machine: its data folder is inside a Git repository, or Git could not be checked.",
        });
      }
      const pasta = path.join(raiz, id);
      if (yield* fileSystem.exists(pasta)) {
        yield* Effect.logWarning("The new assistant's folder already exists", { pasta });
        return yield* new JocaAssistantsError({
          reason: "conflict",
          detail: "Its folder already exists.",
        });
      }
      yield* exigirQueSirva(input.modelSelection);
      const quando = yield* agora;
      yield* sql`
        INSERT INTO assistants (
          assistant_id, name, state, origin, workspace_root, voice_json, model_selection_json,
          created_at, updated_at
        ) VALUES (
          ${id}, ${input.name}, 'creating', 'created', ${pasta},
          ${yield* nulo(input.voice, encodeVoice)}, ${yield* nulo(input.modelSelection, encodeModel)},
          ${quando}, ${quando}
        )
      `;
      return yield* Effect.gen(function* () {
        yield* assistentes.publicarMudanca;
        yield* semearSecretaria(pasta);
        if (input.image != null) {
          const image = yield* guardarImagem({
            secretaria: pasta,
            attachmentsDir: config.attachmentsDir,
            image: input.image,
          });
          yield* sql`
            UPDATE assistants SET image_json = ${yield* encodeImage(image)} WHERE assistant_id = ${id}
          `;
        }
        yield* Effect.forEach(input.skillPaths ?? [], (origem) => skills.juntar(id, origem), {
          discard: true,
        });
        yield* escreverInstrucoes(pasta, input.instructions);
        const linha = yield* procurarLinha(id);
        if (linha !== undefined) yield* acabarDeCriar(linha);
        return yield* assistentes.obter(id);
      }).pipe(
        comDisco,
        Effect.tapCause(() => desfazer(id)),
      );
    },
    falhou("Could not create the assistant."),
    Effect.ensuring(assistentes.publicarMudanca),
    // The person closing the app must not leave half an assistant behind.
    Effect.uninterruptible,
    cadeado.withPermits(1),
  );

  const garantirChatDe = Effect.fnUntraced(function* (
    linha: Linha & { readonly projectId: ProjectId; readonly mainThreadId: ThreadId },
  ) {
    const projectId = Option.isSome(yield* projects.getById(linha.projectId))
      ? linha.projectId
      : yield* abrirProjeto(linha);
    const shell = yield* threads.getThreadShell(linha.mainThreadId);
    if (shell !== null && shell.deletedAt === null && shell.projectId === projectId) {
      if (shell.archivedAt !== null) {
        yield* threads.dispatch({
          type: "thread.unarchive",
          commandId: yield* novoComando("unarchive"),
          threadId: shell.id,
        });
      }
      return { projectId, threadId: shell.id };
    }
    const threadId = yield* criarChat(projectId, linha.name);
    yield* sql`
      UPDATE assistants SET main_thread_id = ${threadId}, updated_at = ${yield* agora}
      WHERE assistant_id = ${linha.id}
    `;
    yield* assistentes.publicarMudanca;
    return { projectId, threadId };
  });

  const garantirChat: JocaAssistentesGestao["Service"]["garantirChat"] = Effect.fn(
    "JocaAssistentesGestao.garantirChat",
  )(
    function* (id) {
      return yield* garantirChatDe(yield* lerPronto(id));
    },
    falhou("Could not open the assistant's chat."),
    cadeado.withPermits(1),
  );

  const atualizarCom = Effect.fnUntraced(function* (
    id: AssistantId,
    baseRevision: number,
    patch: JocaAssistantPatch,
  ) {
    const linha = yield* lerPronto(id);
    const atual = yield* assistentes.obter(id);
    if (atual.revision !== baseRevision) {
      return yield* new JocaAssistantsError({
        reason: "conflict",
        detail: "This assistant changed on another device.",
      });
    }
    yield* exigirQueSirva(patch.modelSelection);
    const mudouNome = patch.name !== undefined && patch.name !== atual.name;
    if (mudouNome || patch.modelSelection !== undefined) {
      const { projectId, threadId } = yield* garantirChatDe(linha);
      // The model first: it is the one an agent can refuse, and then nothing has changed yet.
      if (patch.modelSelection !== undefined) {
        yield* threads.dispatch({
          type: "thread.model-selection.set",
          commandId: yield* novoComando("model"),
          threadId,
          modelSelection: patch.modelSelection ?? (yield* omissoes()).modelSelection,
        });
        yield* definirExcecoes(projectId, patch.modelSelection);
      }
      if (patch.name !== undefined && mudouNome) {
        yield* projects.update({
          commandId: yield* novoComando("rename"),
          projectId,
          title: patch.name,
        });
        yield* threads.dispatch({
          type: "thread.metadata.update",
          commandId: yield* novoComando("rename-chat"),
          threadId,
          title: patch.name,
        });
      }
    }
    const novo = { ...atual, ...patch };
    yield* sql`
        UPDATE assistants SET
          name = ${novo.name},
          voice_json = ${yield* nulo(novo.voice, encodeVoice)},
          model_selection_json = ${yield* nulo(novo.modelSelection, encodeModel)},
          proactivity_json = ${yield* nulo(novo.proactivity, encodeProactivity)},
          revision = revision + 1, updated_at = ${yield* agora}
        WHERE assistant_id = ${id}
      `;
    yield* assistentes.publicarMudanca;
    return yield* assistentes.obter(id);
  }, falhou("Could not change the assistant."));

  const definirImagemCom = Effect.fnUntraced(
    function* (id: AssistantId, image: JocaAssistantImageInput | null) {
      const { pasta } = yield* lerPronto(id);
      const guardada =
        image === null
          ? null
          : yield* guardarImagem({
              secretaria: pasta,
              attachmentsDir: config.attachmentsDir,
              image,
            });
      yield* sql`
        UPDATE assistants SET image_json = ${yield* nulo(guardada, encodeImage)},
          revision = revision + 1, updated_at = ${yield* agora}
        WHERE assistant_id = ${id}
      `;
      yield* limparImagens(pasta, guardada);
      yield* assistentes.publicarMudanca;
      return yield* assistentes.obter(id);
    },
    comDisco,
    falhou("Could not change the assistant's image."),
  );

  const acabarDeApagar = Effect.fn("JocaAssistentesGestao.acabarDeApagar")(function* (
    linha: Linha,
  ) {
    yield* pararTrabalho({ sql, threads, tasks, novoComando }, linha);
    const pasta = yield* guardarSecretaria({
      raiz,
      linha,
      dia: (yield* agora).slice(0, 10),
    });
    // The same assistant can come back, and that note is not about it.
    yield* apagarPassagemDe({ fileSystem, path, baseDir: config.baseDir }, linha.id, linha.pasta);
    // Its screen on the assistants' computer goes too, with the sites it was signed in to.
    yield* forgetAssistant(config.stateDir, linha.id).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
    // The project follows its folder, so the archived chats still open.
    if (linha.projectId !== null && pasta !== linha.pasta) {
      yield* projects
        .update({
          commandId: yield* novoComando("keep-folder"),
          projectId: linha.projectId,
          workspaceRoot: pasta,
        })
        .pipe(Effect.catchTags({ ProjectNotFoundError: () => Effect.void }));
    }
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`DELETE FROM assistant_imports WHERE assistant_id = ${linha.id}`;
        yield* sql`DELETE FROM assistant_permissions WHERE assistant_id = ${linha.id}`;
        yield* sql`DELETE FROM assistant_permission_requests WHERE assistant_id = ${linha.id}`;
        yield* sql`DELETE FROM assistant_contacts WHERE assistant_id = ${linha.id}`;
        yield* sql`DELETE FROM assistants WHERE assistant_id = ${linha.id}`;
      }),
    );
    return pasta;
  });

  const apagar: JocaAssistentesGestao["Service"]["apagar"] = Effect.fn(
    "JocaAssistentesGestao.apagar",
  )(
    function* (id, confirmName) {
      const linha = yield* procurarLinha(id);
      if (linha === undefined || linha.state === "creating") yield* lerPronto(id);
      if (linha === undefined) return yield* Effect.die("unreachable");
      if (confirmName.trim() !== linha.name.trim()) {
        return yield* new JocaAssistantsError({
          reason: "invalid",
          detail: "The name does not match this assistant's.",
        });
      }
      yield* sql`
        UPDATE assistants SET state = 'deleting', updated_at = ${yield* agora} WHERE assistant_id = ${id}
      `;
      yield* assistentes.publicarMudanca;
      return yield* acabarDeApagar(linha);
    },
    comDisco,
    falhou("Could not delete the assistant. Try again; nothing was lost."),
    Effect.ensuring(assistentes.publicarMudanca),
    Effect.uninterruptible,
    cadeado.withPermits(1),
  );

  const retomarLinha = Effect.fn("JocaAssistentesGestao.retomarLinha")(
    function* (linha: Linha) {
      if (linha.state === "ready") {
        // A restore brings the row and the folder, not this machine's settings.
        if (linha.projectId === null) return;
        const usadas = resolveProjectSettings(
          yield* serverSettings.getSettings,
          linha.projectId,
        ).settings;
        if (usadas.sidebarAutoSettleAfterDays === null && !usadas.sidebarAutoSettleOnMerge) return;
        const { modelSelection } = yield* assistentes.obter(linha.id);
        yield* definirExcecoes(linha.projectId, modelSelection);
        return;
      }
      if (linha.state === "deleting") {
        yield* acabarDeApagar(linha);
      } else if (yield* fileSystem.exists(path.join(linha.pasta, INSTRUCOES))) {
        yield* acabarDeCriar(linha);
      } else {
        yield* desfazer(linha.id);
      }
      yield* assistentes.publicarMudanca;
    },
    (effect, linha) =>
      effect.pipe(
        comDisco,
        Effect.catchCause((cause) =>
          Effect.logError("Could not finish what a restart left half done with an assistant", {
            id: linha.id,
            state: linha.state,
            cause,
          }),
        ),
      ),
  );

  const retomar = lerLinhas.pipe(
    Effect.flatMap((linhas) => Effect.forEach(linhas, retomarLinha, { discard: true })),
    Effect.ignoreCause({ log: true }),
    cadeado.withPermits(1),
    Effect.withSpan("JocaAssistentesGestao.retomar"),
  );

  return JocaAssistentesGestao.of({
    criar,
    atualizar: Effect.fn("JocaAssistentesGestao.atualizar")(
      (id, baseRevision, patch) => atualizarCom(id, baseRevision, patch),
      cadeado.withPermits(1),
    ),
    definirImagem: Effect.fn("JocaAssistentesGestao.definirImagem")(
      (id, image) => definirImagemCom(id, image),
      cadeado.withPermits(1),
    ),
    apagar,
    garantirChat,
    chatDoProjeto: Effect.fn("JocaAssistentesGestao.chatDoProjeto")(
      chatOuNovo,
      falhou("Could not open the assistant's chat."),
    ),
    chatSolto: Effect.fn("JocaAssistentesGestao.chatSolto")(
      (projectId: ProjectId) => criarChat(projectId, null),
      falhou("Could not open a chat."),
    ),
    retomar,
  });
});

export const layer = Layer.effect(JocaAssistentesGestao, make).pipe(
  Layer.provide([JocaAssistentes.layer, JocaSkills.layer]),
);
