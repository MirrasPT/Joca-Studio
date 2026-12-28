// Joca Studio — passar um assistente para outro computador, ligado ou a partir de uma cópia. Nunca há dois
// a trabalhar: o de cá para, rotinas e mensagens, antes de o pacote se fazer (`mudado.ts`), para que nada do
// que escreva fique por levar; o de lá chega parado, e um só botão o liga. Voltar atrás é o mesmo botão.
import {
  AssistantId,
  CommandId,
  EnvironmentId,
  JocaAssistantsError,
  JocaAssistantVoice,
  ModelSelection,
  ProviderInteractionMode,
  RuntimeMode,
  ScheduledTaskAssistantDelivery,
  ScheduledTaskId,
  ScheduledTaskSendMode,
  ScheduledTaskUpsertSchedule,
  type ThreadId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import packageJson from "../../../package.json" with { type: "json" };
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as ThreadImportService from "../../orchestration-v2/ThreadImportService.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { gravarRotina } from "../assistente/rotinas/ficheiros.ts";
import { acessoTotal } from "../assistente/rotinas/tarefa.ts";
import { RotinaGuardada } from "../assistente/rotinas/tipos.ts";
import { nomesSeguros } from "../copias/assistentes.ts";
import { ESPERA, pararChats } from "./apagar.ts";
import { erroDeDisco, INSTRUCOES } from "./criar.ts";
import * as JocaGestao from "./gestao.ts";
import * as JocaAssistentes from "./JocaAssistentes.ts";
import {
  apagarPassagemDe,
  ficheiroDaPassagem,
  type LugarDaPassagem,
  lerPassagemDe,
  Passagem,
} from "./mudado.ts";
import {
  escreverPacote,
  fazerPacote,
  fonteDaqui,
  MAXIMO_DOS_FICHEIROS,
  type Pacote,
  type RotinaDoPacote,
} from "./pacote.ts";

const encodePassagem = Schema.encodeSync(Schema.fromJsonString(Passagem));

const decodeSchedule = Schema.decodeUnknownEffect(
  Schema.fromJsonString(ScheduledTaskUpsertSchedule),
);
const ModelSelectionJson = Schema.fromJsonString(ModelSelection);
const decodeModelSelection = Schema.decodeUnknownEffect(ModelSelectionJson);
const decodeModelOrNone = Schema.decodeUnknownOption(ModelSelectionJson);
const decodeVoiceOrNone = Schema.decodeUnknownOption(Schema.fromJsonString(JocaAssistantVoice));
const decodeImageOrNone = Schema.decodeUnknownOption(
  Schema.fromJsonString(JocaAssistentes.StoredImage),
);
const decodeSendMode = Schema.decodeUnknownEffect(ScheduledTaskSendMode);
const decodeRuntimeMode = Schema.decodeUnknownEffect(RuntimeMode);
const decodeInteractionMode = Schema.decodeUnknownEffect(ProviderInteractionMode);
const decodeDelivery = Schema.decodeUnknownEffect(ScheduledTaskAssistantDelivery);
const decodeGuardada = Schema.decodeUnknownOption(Schema.fromJsonString(RotinaGuardada));

export class JocaPassagem extends Context.Service<
  JocaPassagem,
  {
    /** Stops it here and answers what the other machine needs; it opens again if that fails. */
    readonly sair: (input: {
      readonly assistantId: AssistantId;
      readonly toMachine: string;
      readonly toEnvironmentId?: EnvironmentId;
    }) => Effect.Effect<string, JocaAssistantsError>;
    /** Stops it here: the other machine has it, or is about to turn it on. */
    readonly parar: (input: {
      readonly assistantId: AssistantId;
      readonly toMachine: string;
      readonly toEnvironmentId?: EnvironmentId;
    }) => Effect.Effect<void, JocaAssistantsError>;
    /** Brings it in with its routines stopped. `fechado`: and taking no messages until turned on. */
    readonly receber: (
      pacote: Pacote,
      opcoes?: { readonly fechado: boolean },
    ) => Effect.Effect<AssistantId, JocaAssistantsError>;
    readonly estado: (assistantId: AssistantId) => Effect.Effect<
      {
        readonly passagem: Passagem | null;
        readonly here: "absent" | "arriving" | "present";
      },
      JocaAssistantsError
    >;
    /** Where it arrived, or back where it left from. */
    readonly ligarRotinas: (
      assistantId: AssistantId,
    ) => Effect.Effect<{ readonly started: number; readonly failed: number }, JocaAssistantsError>;
  }
>()("t3/joca/assistentes/passar/JocaPassagem") {}

const A_TRABALHAR: ReadonlySet<string> = new Set(["preparing", "starting", "running"]);

const jaDito = Schema.is(JocaAssistantsError);
const falhou = (detail: string) =>
  Effect.catch((cause: unknown) =>
    jaDito(cause)
      ? Effect.fail(cause)
      : Effect.logWarning(detail, { cause }).pipe(Effect.andThen(Effect.fail(erroDeDisco(detail)))),
  );

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const plataforma = yield* HostProcess.Platform;
  const assistentes = yield* JocaAssistentes.JocaAssistentes;
  const gestao = yield* JocaGestao.JocaAssistentesGestao;
  const tarefas = yield* ScheduledTaskService.ScheduledTaskService;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const importacao = yield* ThreadImportService.ThreadImportService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const ambiente = yield* ServerEnvironment.ServerEnvironment;
  const environmentId: EnvironmentId = yield* ambiente.getEnvironmentId;
  const agora = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const novoId = random.uuidV4().pipe(Effect.orDie);
  const correr = Effect.runPromiseWith(yield* Effect.context<never>());
  const aChegar = new Set<AssistantId>();
  const estaCa = (assistantId: AssistantId) =>
    assistentes.listar.pipe(
      Effect.map((todos) => todos.some((assistente) => assistente.id === assistantId)),
    );
  const comDisco = <A, E>(
    effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | ServerConfig.ServerConfig>,
  ) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.provideService(ServerConfig.ServerConfig, config),
    );

  const lugar: LugarDaPassagem = { fileSystem, path, baseDir: config.baseDir };
  const lerPassagem = Effect.fnUntraced(function* (assistantId: AssistantId) {
    return yield* lerPassagemDe(lugar, assistantId, yield* assistentes.secretaria(assistantId));
  });
  const gravarPassagem = Effect.fnUntraced(function* (
    assistantId: AssistantId,
    passagem: Passagem,
  ) {
    const ficheiro = ficheiroDaPassagem(lugar, assistantId);
    yield* fileSystem.makeDirectory(path.dirname(ficheiro), { recursive: true, mode: 0o700 });
    // In one step: a cut in the middle must not leave a note that does not read.
    const porEscrever = `${ficheiro}.novo`;
    yield* fileSystem.writeFileString(porEscrever, encodePassagem(passagem), { mode: 0o600 });
    yield* fileSystem.rename(porEscrever, ficheiro);
    yield* assistentes.publicarMudanca;
  });

  const ligarRotinas: JocaPassagem["Service"]["ligarRotinas"] = Effect.fn(
    "JocaPassagem.ligarRotinas",
  )(function* (assistantId) {
    const passagem = yield* lerPassagem(assistantId);
    let started = 0;
    let failed = 0;
    const suas = new Set(
      (yield* tarefas.list()).tasks.flatMap((task) =>
        task.assistantId === assistantId ? [task.id] : [],
      ),
    );
    for (const id of (passagem?.routines ?? []).filter((rotina) => suas.has(rotina))) {
      // An alarm whose time went by has nothing left to ring.
      yield* tarefas.setEnabled({ id, enabled: true }).pipe(
        Effect.tap(() => Effect.sync(() => void started++)),
        Effect.catch((cause) =>
          Effect.logWarning("Could not turn a routine back on", { id, cause }).pipe(
            Effect.tap(() => Effect.sync(() => void failed++)),
          ),
        ),
      );
    }
    if (passagem !== null) {
      yield* apagarPassagemDe(lugar, assistantId, yield* assistentes.secretaria(assistantId));
      yield* assistentes.publicarMudanca;
    }
    return { started, failed };
  }, falhou("Could not turn the routines on."));

  /**
   * Stops it here: no more messages, its routines and alarms off, its chats and bots stopped. Says
   * where it went, and answers the routines that wait.
   */
  const pararTudo = Effect.fnUntraced(function* (input: {
    readonly assistantId: AssistantId;
    readonly toMachine: string;
    readonly toEnvironmentId?: EnvironmentId;
    readonly unconfirmed?: true;
  }) {
    const { assistantId, toMachine, toEnvironmentId, unconfirmed } = input;
    const anterior = yield* lerPassagem(assistantId);
    const { tasks } = yield* tarefas.list();
    const ligadas = tasks.filter((task) => task.assistantId === assistantId && task.enabled);
    // What waited here from an earlier move still waits.
    const paradas = new Set([...(anterior?.routines ?? []), ...ligadas.map((task) => task.id)]);
    // Written first: a cut after this still knows what to turn back on.
    yield* gravarPassagem(assistantId, {
      kind: "left",
      machine: toMachine,
      ...(toEnvironmentId === undefined ? {} : { environment: toEnvironmentId }),
      at: yield* agora,
      routines: [...paradas],
      closed: true,
      ...(unconfirmed === undefined ? {} : { unconfirmed }),
    });
    for (const task of ligadas) yield* tarefas.setEnabled({ id: task.id, enabled: false });
    // After the note, so nothing starts in the chats that stop.
    const chats = yield* pararChats(
      {
        sql,
        threads,
        novoComando: (acao) =>
          novoId.pipe(Effect.map((id) => CommandId.make(`joca-passar:${acao}:${id}`))),
      },
      yield* assistentes.obter(assistantId),
      true,
    );
    return { paradas, chats };
  });

  const parar: JocaPassagem["Service"]["parar"] = Effect.fn("JocaPassagem.parar")(function* (
    input,
  ) {
    if (aChegar.has(input.assistantId)) {
      return yield* new JocaAssistantsError({
        reason: "conflict",
        detail: "This assistant is still arriving on this computer. Try again in a moment.",
      });
    }
    // Not here, so nothing of it runs here.
    if (!(yield* estaCa(input.assistantId))) return;
    yield* pararTudo(input);
  }, falhou("Could not stop the routines."));

  /** What a stopped turn was still writing goes in the package too. */
  const esperarQueParem = Effect.fnUntraced(function* (
    chats: ReadonlyArray<{ readonly id: ThreadId }>,
  ) {
    yield* Effect.forEach(
      chats,
      ({ id }) =>
        threads.getThreadShell(id).pipe(
          Effect.filterOrFail(
            (shell) => shell === null || !A_TRABALHAR.has(shell.status),
            () =>
              new JocaAssistantsError({
                reason: "busy",
                detail: "It is still finishing something here. Try again in a moment.",
              }),
          ),
          Effect.retry(ESPERA),
        ),
      { discard: true },
    );
  });

  const sair: JocaPassagem["Service"]["sair"] = Effect.fn("JocaPassagem.sair")(function* (input) {
    const { assistantId } = input;
    yield* assistentes.obter(assistantId);
    const antes = yield* lerPassagem(assistantId);
    if (antes?.closed === true) {
      return yield* new JocaAssistantsError({
        reason: "conflict",
        detail: "This assistant is stopped on this computer. Turn it on here before moving it.",
      });
    }
    return yield* Effect.gen(function* () {
      // The other machine says it has it by asking, later, for the routines to stay stopped.
      const { paradas, chats } = yield* pararTudo({ ...input, unconfirmed: true });
      yield* esperarQueParem(chats);
      const { label } = yield* ambiente.getDescriptor;
      return yield* Effect.tryPromise({
        try: async () =>
          escreverPacote(
            await fazerPacote(
              fonteDaqui(config.baseDir, (consulta, valores) =>
                correr(sql.unsafe<Record<string, unknown>>(consulta, valores)),
              ),
              assistantId,
              { app: packageJson.version, ambiente: environmentId, maquina: label },
              { maximo: MAXIMO_DOS_FICHEIROS, ligadas: paradas },
            ),
          ),
        catch: (cause) =>
          jaDito(cause) ? cause : new JocaAssistantsError({ reason: "io", detail: String(cause) }),
      });
      // Nothing left, so nothing stays stopped; one cut half way included.
    }).pipe(Effect.onError(() => ligarRotinas(assistantId).pipe(Effect.ignore)));
  }, falhou("Could not get the assistant ready to leave."));

  const escrever = Effect.fnUntraced(function* (pacote: Pacote) {
    const id = pacote.assistente.id;
    const secretaria = yield* assistentes.secretaria(id);
    const em = (caminho: string) =>
      path.join(secretaria, ...nomesSeguros(plataforma, caminho.split("/")));
    for (const caminho of pacote.vazias) {
      yield* fileSystem.makeDirectory(em(caminho), { recursive: true, mode: 0o700 });
    }
    for (const { caminho, dados } of pacote.ficheiros) {
      const destino = em(caminho);
      yield* fileSystem.makeDirectory(path.dirname(destino), { recursive: true, mode: 0o700 });
      yield* fileSystem.writeFile(destino, Buffer.from(dados, "base64"), { mode: 0o600 });
    }
    const image = decodeImageOrNone(pacote.assistente.image);
    yield* sql`
      UPDATE assistants SET origin = 'restored',
        image_json = ${Option.isSome(image) ? pacote.assistente.image : null},
        proactivity_json = ${pacote.assistente.proactivity},
        revision = revision + 1, updated_at = ${yield* agora}
      WHERE assistant_id = ${id}
    `;
  });

  /** The conversation so far, as the context of the first turn it has here. */
  const trazerConversa = Effect.fnUntraced(function* (pacote: Pacote) {
    const { chat, id, name } = pacote.assistente;
    if (chat === null || pacote.mensagens.length === 0) return;
    const { projectId, threadId: vazio } = yield* gestao.garantirChat(id);
    const shell = yield* threads.getThreadShell(vazio);
    if (shell === null) return yield* erroDeDisco("Could not open the assistant's chat.");
    const { threadId } = yield* importacao.importThread({
      source: {
        environmentId: pacote.ambiente,
        threadId: chat,
        handoffId: `joca-passar:${yield* novoId}`,
      },
      projectId,
      title: name,
      modelSelection: shell.modelSelection,
      runtimeMode: shell.runtimeMode,
      interactionMode: shell.interactionMode,
      linkOrigin: undefined,
      messages: pacote.mensagens,
    });
    yield* sql`UPDATE assistants SET main_thread_id = ${threadId} WHERE assistant_id = ${id}`;
    yield* threads.dispatch({
      type: "thread.metadata.update",
      commandId: CommandId.make(`joca-passar:title:${threadId}`),
      threadId,
      title: name,
    });
    yield* threads.dispatch({
      type: "thread.delete",
      commandId: CommandId.make(`joca-passar:empty:${vazio}`),
      threadId: vazio,
    });
  });

  const trazerRotina = Effect.fnUntraced(function* (
    assistantId: AssistantId,
    rotina: RotinaDoPacote,
    app: string,
  ) {
    const { projectId } = yield* assistentes.obter(assistantId);
    if (projectId === null) return yield* erroDeDisco("The assistant has no folder here yet.");
    const guardado = yield* decodeRuntimeMode(rotina.runtimeMode);
    // Before 1.1.4 the app itself saved every routine asking for approval, and answered for it.
    const runtimeMode =
      guardado === "approval-required" && compareSemverVersions(app, "1.1.4") < 0
        ? acessoTotal(settingsService)
        : guardado;
    const { task } = yield* tarefas.upsert({
      title: rotina.title,
      prompt: rotina.prompt,
      enabled: false,
      schedule: yield* decodeSchedule(rotina.schedule),
      projectId,
      workspaceStrategy: { type: "root" },
      modelSelection: yield* decodeModelSelection(rotina.modelSelection),
      runtimeMode,
      interactionMode: yield* decodeInteractionMode(rotina.interactionMode),
      sendMode: yield* decodeSendMode(rotina.sendMode),
      gateScript: rotina.gateScript,
      assistantId,
      ...(rotina.delivery === null ? {} : { delivery: yield* decodeDelivery(rotina.delivery) }),
    });
    const guardada = decodeGuardada(rotina.guardada);
    if (Option.isSome(guardada)) {
      yield* comDisco(gravarRotina({ ...guardada.value, id: task.id }));
    }
    return task.id;
  });

  const trazer: JocaPassagem["Service"]["receber"] = Effect.fn("JocaPassagem.receber")(
    function* (pacote, opcoes) {
      const fechado = opcoes?.fechado === true;
      if (compareSemverVersions(pacote.app, packageJson.version) > 0) {
        return yield* new JocaAssistantsError({
          reason: "invalid",
          detail: `This assistant comes from version ${pacote.app} of the app. Update this computer first.`,
        });
      }
      const { id, name } = pacote.assistente;
      const aqui = (yield* assistentes.listar).find((assistente) => assistente.id === id);
      if (aqui !== undefined) {
        const antes = yield* lerPassagem(id);
        // One an earlier try brought in and nobody turned on has done nothing to lose.
        if (
          antes === null ||
          antes.unreadable === true ||
          (antes.kind !== "left" && antes.closed !== true)
        ) {
          return yield* new JocaAssistantsError({
            reason: "conflict",
            detail: "This assistant is already on this computer.",
          });
        }
        // It left from here and is coming back: the old one goes to the kept folders.
        yield* gestao.apagar(id, aqui.name);
      }
      // Routines an earlier stay left behind, stopped: the ones that arrive take their place.
      for (const task of (yield* tarefas.list()).tasks) {
        if (task.assistantId === id) yield* tarefas.delete({ id: task.id });
      }
      const instrucoes = pacote.ficheiros.find(({ caminho }) => caminho === INSTRUCOES);
      const modelSelection = Option.getOrNull(decodeModelOrNone(pacote.assistente.modelSelection));
      const pedido = {
        requestId: id,
        name,
        instructions: Buffer.from(instrucoes?.dados ?? "", "base64")
          .toString("utf8")
          .slice(0, 20_000),
        voice: Option.getOrNull(decodeVoiceOrNone(pacote.assistente.voice)),
        modelSelection,
      };
      // A model this machine does not have is not a reason to leave the assistant behind.
      yield* gestao
        .criar(pedido)
        .pipe(
          Effect.catch((cause) =>
            modelSelection === null
              ? Effect.fail(cause)
              : gestao.criar({ ...pedido, modelSelection: null }),
          ),
        );
      return yield* Effect.gen(function* () {
        yield* escrever(pacote);
        yield* trazerConversa(pacote);
        const ligar: Array<ScheduledTaskId> = [];
        for (const rotina of pacote.rotinas) {
          const novo = yield* trazerRotina(id, rotina, pacote.app);
          if (rotina.enabled) ligar.push(novo);
        }
        if (ligar.length > 0 || fechado) {
          yield* gravarPassagem(id, {
            kind: "arrived",
            machine: pacote.maquina,
            environment: pacote.ambiente,
            at: yield* agora,
            routines: ligar,
            ...(fechado ? { closed: true } : {}),
          });
        }
        yield* assistentes.publicarMudanca;
        return id;
      }).pipe(
        // Half an assistant is worse than none.
        Effect.tapCause(() => gestao.apagar(id, name).pipe(Effect.ignore)),
      );
    },
    falhou("Could not bring the assistant in."),
    Effect.uninterruptible,
  );

  /** Marked while it runs, so the other computer can tell «still arriving» from «not there». */
  const receber: JocaPassagem["Service"]["receber"] = Effect.fnUntraced(function* (pacote, opcoes) {
    const { id } = pacote.assistente;
    aChegar.add(id);
    return yield* trazer(pacote, opcoes).pipe(
      Effect.ensuring(Effect.sync(() => void aChegar.delete(id))),
    );
  });

  return JocaPassagem.of({
    sair,
    parar,
    receber,
    estado: Effect.fn("JocaPassagem.estado")(function* (assistantId) {
      const chegando = aChegar.has(assistantId);
      if (!(yield* estaCa(assistantId))) {
        return { passagem: null, here: chegando ? ("arriving" as const) : ("absent" as const) };
      }
      return {
        passagem: yield* lerPassagem(assistantId),
        here: chegando ? ("arriving" as const) : ("present" as const),
      };
    }, falhou("Could not read the move.")),
    ligarRotinas,
  });
});

export const layer = Layer.effect(JocaPassagem, make);
