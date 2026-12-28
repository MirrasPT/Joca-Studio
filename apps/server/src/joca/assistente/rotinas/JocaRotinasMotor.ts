// JOCA: ROT — o trabalhador das rotinas. Regista a porta nas tarefas agendadas, transforma o que
// acontece nos fios das rotinas em avisos (feito, pergunta, aprovação) e, de 5 em 5 minutos,
// expira o que ninguém decidiu em 24 h e apanha pedidos sem aviso (Lei 2). Nunca aprova nem
// responde por ninguém.
import {
  type AssistantId,
  CommandId,
  EnvironmentId,
  isRuntimeModeAbove,
  type JocaNotice,
  type JocaRoutineDelivery,
  MessageId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
  type ProjectId,
  type RunId,
  type RuntimeMode,
  type RuntimeRequestId,
  type ScheduledTask,
  type ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts";
import { formatThreadLink } from "@t3tools/shared/threadLinks";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../../config.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ScheduledTaskService from "../../../scheduledTasks/ScheduledTaskService.ts";
import { forkParked } from "../../../serverActivation.ts";
import {
  agoraOuAoRetomar,
  definirAoRetomar,
  emEsperaDaReposicao,
  tudoParado,
} from "../../copias/espera.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as ServerEnvironment from "../../../environment/ServerEnvironment.ts";
import { JocaAssistentesGestao } from "../../assistentes/gestao.ts";
import { passagemFechada } from "../../assistentes/mudado.ts";
import { jocaViveNoutraMaquina } from "../casa.ts";
// JOCA: PROATIVIDADE
import { JocaChefe } from "../chefe/JocaChefe.ts";
import {
  diaDaUltimaHora,
  eventosNaUltimaHora,
  NO_CHAT_DO_JOCA,
  resumosNaUltimaHora,
} from "../proatividade.ts";
import { vigiarChats } from "../../avisos/chats.ts";
import { comConfirmacao, pedidoPorLer } from "../../avisos/pedido.ts";
import { linguaDaPessoa } from "../../gasto/frases.ts";
import { limparSegredos } from "../reg/segredos.ts";
import { classificarPedidoDoFornecedor } from "../reg/regras/classificar.ts";
import { JocaRegisto, JocaRegras } from "../reg/tipos.ts";
import * as JocaAvisos from "./avisos/JocaAvisos.ts";
import { porPedido } from "./avisos/armazem.ts";
import * as ModeloDeDecisao from "./decisao/ModeloDeDecisao.ts";
import { type Dono, procurarDono, rotinaDoPedido } from "./dono.ts";
import {
  lerPreferencias,
  // JOCA: ROT-TAREFAS
  lerRelatoriosAoJoca,
  gravarPorSubir,
  gravarRotina,
  gravarSemeadas,
  jaNaoSobe,
  lerPorSubir,
  lerRotina,
  lerSemeadas,
  listarRotinas,
  mudarRotina,
} from "./ficheiros.ts";
import * as JocaRotinas from "./JocaRotinas.ts";
import { correrPorta } from "./porta.ts";
// JOCA: TAREFAS
import {
  avisoDaRotinaParada,
  avisoDaSemente,
  chaveSemLigacao,
  type PorqueNaoCorre,
} from "../../tarefas/avisos.ts";
import { ligacaoVisivel, ouvirLigacao } from "../../tarefas/ligacao.ts";
import { falhaDaSemente } from "../../tarefas/semente.ts";
import { fusoDaPessoa } from "./hora.ts";
import {
  definirAoGravarTarefa,
  definirPortaDasRotinas,
  JOCA_OCUPADO,
  MUDOU_DE_COMPUTADOR,
  SEM_SABER_SE_CHEGOU,
} from "./portaRegisto.ts";
import {
  comRegraDoNada,
  corpoDoResultado,
  destinoDaNovidade,
  entregaDaRotina,
  itensPorEntregar,
  juntarEntregues,
  primeiraFrase,
  rotinasPodemAcordarOChat,
  textoDoEvento,
  // JOCA: ROT-TAREFAS
  textoDoRelatorio,
  textoDoResultado,
} from "./regras.ts";
import { entradaDePreferencias } from "./preferencias.ts";
import { chatPrincipalDoJoca, eFioRestritoDoJoca, idDoProjetoDoJoca } from "./projeto.ts";
import { acessoTotal } from "./tarefa.ts";
import {
  type AvisoNovo,
  type DecisaoDaPorta,
  JOCA_NADA,
  JOCA_NOTICE_EXPIRY_MS,
  JOCA_ROTINAS_PREFIXO_EVENTO,
  JOCA_TEXTO_CONTINUA,
  type Novidade,
  type PortaDasRotinas,
  // JOCA: TAREFAS
  presetConhecido,
  type RotinaGuardada,
} from "./tipos.ts";

const VARREDURA = Duration.minutes(5);
const ESPERA_PELO_ASSISTENTE = Duration.seconds(5);
const UMA_HORA = 60 * 60 * 1000;
const EXPIROU = "expirou sem resposta do dono em 24 h";
const PASSOU_A_VEZ =
  "o dono não respondeu e já há outra corrida desta rotina à espera. Escreve o que falta na resposta e acaba";
/** For how long a run waits for a yes before it gives its place to the next one of its routine. */
const VEZ_DE_ESPERAR = 30 * 60 * 1000;
const COMANDO_DO_ACESSO = "joca-rotinas:access:";
const FINAIS: ReadonlySet<string> = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);
/** Chat-only events waiting for JOCA's answer, for the notice that says JOCA spoke. */
const EVENTOS_POR_AVISAR_MAX = 100;
const RUNS_TRATADOS_MAX = 500;
const CONVERSAS_A_SALTAR = 10;
/** How long an alarm's result may wait for the app to open again. */
const ALARME_POR_ENTREGAR_MS = 7 * 24 * UMA_HORA;
const VIVOS: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

type Precisa =
  | Effect.Services<ReturnType<typeof correrPorta>>
  | ModeloDeDecisao.ModeloDeDecisao
  | FileSystem.FileSystem
  | Path.Path
  | ServerConfig.ServerConfig;

interface FioDeRotina {
  readonly shell: OrchestrationV2ThreadShell;
  readonly task: ScheduledTask | undefined;
  readonly rotina: RotinaGuardada | undefined;
}

const nomeDe = (fio: FioDeRotina) => fio.task?.title ?? fio.shell.title;

const eAlarme = (task: ScheduledTask | undefined) => task?.schedule.type === "once";

const origem = (fio: FioDeRotina): AvisoNovo["source"] =>
  fio.task === undefined
    ? { type: "routine", routineName: nomeDe(fio) }
    : { type: "routine", routineId: fio.task.id, routineName: fio.task.title };

const deQuem = (dono: Dono | null) => ({
  ...(dono === null ? {} : { projectId: dono.projectId }),
  ...(dono?.assistantId == null ? {} : { assistantId: dono.assistantId }),
});

const expirado = (aviso: JocaNotice, agoraMs: number) =>
  aviso.expiresAt !== undefined && Date.parse(aviso.expiresAt) <= agoraMs;

const recentes = (disparos: ReadonlyArray<string>, agoraMs: number) =>
  disparos.filter((disparo) => Date.parse(disparo) > agoraMs - UMA_HORA);

export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;
  const avisos = yield* JocaAvisos.JocaAvisos;
  const rotinas = yield* JocaRotinas.JocaRotinas;
  const regras = yield* JocaRegras;
  const registo = yield* JocaRegisto;
  const modeloReal = yield* ModeloDeDecisao.ModeloDeDecisao;
  const random = yield* SecureRandom.SecureRandom;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);
  const idDoJoca = yield* idDoProjetoDoJoca;
  // JOCA: PROATIVIDADE — the chief's summaries share the hourly limit.
  const chefe = yield* Effect.serviceOption(JocaChefe);
  const gestao = yield* Effect.serviceOption(JocaAssistentesGestao);
  const ambiente = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
  const contexto = yield* Effect.context<Precisa>();
  const comContexto = <A, E>(effect: Effect.Effect<A, E, Precisa>) =>
    Effect.provideContext(effect, contexto);
  // Event and sweep may meet the same request; one at a time keeps it to one notice.
  const cadeadoDosPedidos = yield* Semaphore.make(1);
  // The resume sweeps too: two at once would expire the same request twice.
  const cadeadoDaVarredura = yield* Semaphore.make(1);

  const novoId = random.uuidV4().pipe(Effect.orDie);
  // JOCA: JOCA-V2 — chat-only events by message id, until JOCA's turn on them ends.
  const eventosPorAvisar = new Map<
    string,
    {
      readonly routineId: ScheduledTaskId;
      readonly nome: string;
      readonly resumo: string;
      readonly dono: Dono;
    }
  >();

  // The orchestrator may report a run as completed more than once: each handler takes a run once.
  const primeiraVez = (tratados: Set<string>, threadId: ThreadId, runId: RunId) => {
    const chave = `${threadId}|${runId}`;
    if (tratados.has(chave)) return false;
    if (tratados.size >= RUNS_TRATADOS_MAX) tratados.delete(tratados.values().next().value!);
    tratados.add(chave);
    return true;
  };
  const runsAcabados = new Set<string>();
  const chatsVistos = new Set<ThreadId>();
  let alarmesRecuperados = false;
  const tarefasAcabadas = new Set<string>();

  /** The switch on the assistant's own page; where nobody touched it, this machine's. */
  const rotinasFalamNoChat = Effect.fnUntraced(function* (dono: Dono | null) {
    const proatividade =
      dono?.proatividade ??
      (yield* settingsService.getSettings.pipe(
        Effect.map((settings) => settings.jocaProactivity),
        Effect.orElseSucceed(() => null),
      ));
    return {
      podem: proatividade === null || rotinasPodemAcordarOChat(proatividade),
      porHora: proatividade?.maxProactivePerHour ?? null,
    };
  });

  /** For what a check finds on its own, which has an hourly limit besides the switch. */
  const podeAcordarOChat = Effect.fnUntraced(function* (dono: Dono | null) {
    const { podem, porHora } = yield* rotinasFalamNoChat(dono);
    if (!podem || porHora === null) return podem;
    // JOCA: PROATIVIDADE — over `maxProactivePerHour`, the news goes as a notice instead.
    const agoraMs = DateTime.toEpochMillis(yield* DateTime.now);
    const eventos = eventosNaUltimaHora(yield* registo.desde(diaDaUltimaHora(agoraMs)), agoraMs);
    const resumos = Option.isNone(chefe)
      ? 0
      : resumosNaUltimaHora((yield* chefe.value.lerFicheiro).trabalhadores, agoraMs);
    return eventos + resumos < porHora;
  });

  /** Runs `effect` with a decision model that counts its calls, for the routines' spend. */
  const contarChamadas = <A, E, R>(effect: Effect.Effect<A, E, R>, routineId?: ScheduledTaskId) =>
    Effect.suspend(() => {
      let chamadas = 0;
      const contador = ModeloDeDecisao.ModeloDeDecisao.of({
        decidir: Effect.fn("JocaRotinasMotor.decidirContado")(function* (pedido) {
          chamadas++;
          return yield* modeloReal.decidir({ ...pedido, routineId });
        }),
        efetivo: modeloReal.efetivo,
      });
      return effect.pipe(
        Effect.provideService(ModeloDeDecisao.ModeloDeDecisao, contador),
        Effect.map((resultado) => [resultado, chamadas] as const),
      );
    });
  const expiraEm = DateTime.now.pipe(
    Effect.map((agora) => DateTime.formatIso(DateTime.addDuration(agora, JOCA_NOTICE_EXPIRY_MS))),
  );
  // A routine that reads email can quote it: outside the app its notice only says that it ended.
  const semCitacoes = Effect.fnUntraced(function* (novo: AvisoNovo) {
    const { routineId } = novo.source;
    if (novo.kind !== "done" || routineId === undefined) return novo;
    const deEmail = yield* comContexto(lerRotina(routineId)).pipe(
      Effect.map((rotina) => {
        const tipo = Option.getOrUndefined(rotina)?.check.kind;
        return tipo === "email" || tipo === "gmail";
      }),
      // Unreadable: the careful side.
      Effect.orElseSucceed(() => true),
    );
    return deEmail ? { ...novo, lockBody: "Acabou. Abre para veres o que trouxe." } : novo;
  });

  const criarAviso = (novo: AvisoNovo) =>
    semCitacoes(novo).pipe(
      Effect.flatMap(avisos.criar),
      Effect.asVoid,
      Effect.catch((error) =>
        Effect.logWarning("JOCA could not create a notice", { detail: error.detail }),
      ),
    );

  const ultimaResposta = (threadId: ThreadId, runId: RunId) =>
    threads
      .getThreadRecords(threadId, ["messages"], {
        messageRunIds: [runId],
        messageRoles: ["assistant"],
      })
      .pipe(
        Effect.map(
          ({ messages }) =>
            messages
              .filter((message) => message.role === "assistant" && !message.streaming)
              .toSorted(
                (a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt),
              )
              .at(-1)
              ?.text.trim() ?? "",
        ),
      );

  const chatDoJoca = (projectId: ProjectId) =>
    threads.getShellSnapshot({ projectId }).pipe(
      Effect.map(({ threads: shells }) => chatPrincipalDoJoca(shells)),
      Effect.map((chat) => (chat === null ? null : { projectId, threadId: chat.id })),
      Effect.orElseSucceed(() => null),
    );

  const donoAntigo = Effect.fnUntraced(function* (projectId: ProjectId) {
    return {
      assistantId: null,
      nome: "JOCA",
      projectId,
      pasta: null,
      chat: yield* chatDoJoca(projectId),
      importado: true,
      proatividade: null,
    } satisfies Dono;
  });

  const donoComId = (assistantId: AssistantId) => procurarDono(scheduledTasks, assistantId);

  /** The person may have deleted or archived the permanent chat: news needs one that is open. */
  const comChatAberto = Effect.fn("JocaRotinasMotor.comChatAberto")(function* (dono: Dono) {
    if (dono.assistantId === null || dono.chat === null || Option.isNone(gestao)) return dono;
    const shell = yield* threads
      .getThreadShell(dono.chat.threadId)
      .pipe(Effect.orElseSucceed(() => undefined));
    if (shell === undefined) return dono;
    if (shell !== null && shell.deletedAt === null && shell.archivedAt === null) return dono;
    return yield* gestao.value.garantirChat(dono.assistantId).pipe(
      Effect.map((chat): Dono => ({ ...dono, chat })),
      Effect.catch((cause) =>
        Effect.logWarning("Could not open the assistant's chat for a routine", { cause }).pipe(
          Effect.as(dono),
        ),
      ),
    );
  });

  /** Null: a scheduled task of the person's own, from before assistants. */
  const donoDaTarefa = Effect.fnUntraced(function* (task: ScheduledTask) {
    if (task.assistantId !== undefined) return yield* donoComId(task.assistantId);
    const projeto = yield* idDoJoca;
    return Option.isSome(projeto) && task.projectId === projeto.value
      ? yield* donoAntigo(projeto.value)
      : null;
  });

  // JOCA: JOCA-V2 — brings a routine's news to JOCA's chat as a queued system message, never
  // interrupting the owner. False when it could not go, so the caller falls back to a notice.
  const enviarEvento = Effect.fn("JocaRotinasMotor.enviarEvento")(function* (input: {
    readonly chat: { readonly projectId: ProjectId; readonly threadId: ThreadId };
    readonly dono: Dono;
    readonly rotina: {
      readonly id: ScheduledTaskId;
      readonly nome: string;
      readonly instrucoes?: string;
    };
    readonly novidade: Novidade;
    readonly entrega: JocaRoutineDelivery;
    // JOCA: ROT-TAREFAS — a scheduled task's report has its own wording.
    readonly texto?: string;
    /** The same news sent again under the same id arrives once. */
    readonly id?: string;
  }) {
    const id = input.id ?? `${JOCA_ROTINAS_PREFIXO_EVENTO}${yield* novoId}`;
    const enviado = yield* threads
      .sendToThread({
        projectId: input.chat.projectId,
        threadId: input.chat.threadId,
        commandId: CommandId.make(id),
        messageId: MessageId.make(id),
        text:
          input.texto ??
          textoDoEvento({
            nome: input.rotina.nome,
            fonte: input.novidade.fonte,
            itens: input.novidade.itens,
            ...(input.rotina.instrucoes === undefined
              ? {}
              : { instrucoes: input.rotina.instrucoes }),
          }),
        attachments: [],
        mode: "queue",
        createdBy: "system",
        creationSource: "server",
      })
      .pipe(
        Effect.as(true),
        Effect.catch((cause) =>
          Effect.logWarning("JOCA could not bring a routine's news to its chat", {
            routineId: input.rotina.id,
            cause,
          }).pipe(Effect.as(false)),
        ),
      );
    const n = input.novidade.itens.length;
    yield* registo.registar({
      origin: {
        type: "routine",
        routineId: input.rotina.id,
        name: input.rotina.nome.slice(0, 80),
        threadId: input.chat.threadId,
      },
      kind: "routine",
      // JOCA: PROATIVIDADE — the hourly limit counts these by their ending.
      action: `levou ${n === 1 ? "uma novidade" : `${n} novidades`} ${NO_CHAT_DO_JOCA}`,
      actionKind: null,
      result: enviado ? "sent" : "failed",
      threadId: input.chat.threadId,
    });
    if (enviado && input.entrega === "chat") {
      if (eventosPorAvisar.size >= EVENTOS_POR_AVISAR_MAX) {
        eventosPorAvisar.delete(eventosPorAvisar.keys().next().value!);
      }
      eventosPorAvisar.set(id, {
        routineId: input.rotina.id,
        nome: input.rotina.nome,
        dono: input.dono,
        resumo: limparSegredos(
          input.novidade.itens.map((item) => item.assunto ?? item.resumo).join("\n"),
        ).slice(0, 1200),
      });
    }
    return enviado;
  });

  // JOCA: JOCA-V2 — JOCA answered a chat-only event: a short notice with its first sentence,
  // opening JOCA's chat, so the owner hears of it (push on the phone) without a second notice.
  const aoAcabarEvento = Effect.fn("JocaRotinasMotor.aoAcabarEvento")(
    function* (threadId: ThreadId, runId: RunId, messageId: string, status: string) {
      const evento = eventosPorAvisar.get(messageId);
      if (evento === undefined) return;
      eventosPorAvisar.delete(messageId);
      const texto = status === "completed" ? yield* ultimaResposta(threadId, runId) : "";
      yield* criarAviso({
        kind: "done",
        title: evento.dono.nome,
        body: texto === "" || texto === JOCA_NADA ? evento.resumo : primeiraFrase(texto),
        urgent: false,
        source: { type: "routine", routineId: evento.routineId, routineName: evento.nome },
        target: { environmentId: null, threadId },
        ...deQuem(evento.dono),
      });
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("JOCA could not report its answer to a routine's news", {
            threadId,
            cause,
          }),
        ),
      ),
  );

  /** The routine behind a thread that runs without the owner, in the folder of its assistant. */
  const fioDeRotina = Effect.fn("JocaRotinasMotor.fioDeRotina")(function* (threadId: ThreadId) {
    const shell = yield* threads.getThreadShell(threadId);
    if (shell === null) return Option.none<FioDeRotina>();
    const { tasks } = yield* scheduledTasks.list();
    const task = tasks.find(
      (item) =>
        // A message is said in the permanent chat, which answers for itself.
        item.delivery !== "message" &&
        (item.threadId === threadId || item.threadId === shell.lineage.rootThreadId),
    );
    const projeto =
      task?.assistantId === undefined
        ? Option.getOrNull(yield* idDoJoca)
        : ((yield* donoComId(task.assistantId))?.projectId ?? null);
    const doAssistente = task?.assistantId !== undefined && shell.bot !== undefined;
    if (projeto === null || !(doAssistente || eFioRestritoDoJoca(shell, projeto))) {
      return Option.none<FioDeRotina>();
    }
    const rotina = task === undefined ? Option.none() : yield* comContexto(lerRotina(task.id));
    return Option.some<FioDeRotina>({
      shell,
      task,
      rotina: Option.getOrUndefined(rotina),
    });
  });

  const responder = (
    threadId: ThreadId,
    requestId: RuntimeRequestId,
    feedback: string,
  ): Effect.Effect<void, never> =>
    novoId.pipe(
      Effect.flatMap((id) =>
        threads.dispatch({
          type: "runtime-request.respond",
          commandId: CommandId.make(`joca-rotinas:${id}`),
          threadId,
          requestId,
          decision: "decline",
          feedback,
        }),
      ),
      Effect.asVoid,
      Effect.catch((cause) =>
        Effect.logWarning("JOCA could not decline a routine's request", { threadId, cause }),
      ),
    );

  const pedidoPendente = (threadId: ThreadId, requestId: RuntimeRequestId) =>
    threads
      .getThreadRecords(threadId, ["runtimeRequests"], { runtimeRequestStatuses: ["pending"] })
      .pipe(
        Effect.map(({ runtimeRequests }) =>
          runtimeRequests.some(
            (request) => request.id === requestId && request.status === "pending",
          ),
        ),
      );

  /** An assistant's routine that just ran in this chat, wherever the chat works. */
  const rotinaDoAssistente = Effect.fnUntraced(function* (
    threadId: ThreadId,
    userMessageId: string,
    conhecidas?: ReadonlyArray<ScheduledTask>,
  ) {
    const shell = yield* threads.getThreadShell(threadId);
    if (shell === null) return null;
    const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
      messageIds: [MessageId.make(userMessageId)],
    });
    const pedido = messages.find((message) => message.id === userMessageId);
    const tasks = conhecidas ?? (yield* scheduledTasks.list()).tasks;
    // Null: the person talking in this chat, or a bot that is no routine.
    const feita = rotinaDoPedido(
      pedido,
      tasks.filter((item) => item.assistantId !== undefined && item.delivery !== "message"),
      threadId,
    );
    if (feita === null) return null;
    const { task } = feita;
    // An alarm is gone from the list as soon as it is done, maybe before this event.
    const assistantId = task?.assistantId ?? shell.bot?.assistantId;
    if (assistantId == null) return null;
    const dono = yield* donoComId(assistantId);
    if (dono === null) return null;
    return {
      dono,
      id: feita.id,
      nome: task?.title ?? shell.title,
      alarme: task === undefined || eAlarme(task),
    };
  });

  const idDaEntrega = (threadId: ThreadId, runId: RunId) =>
    `${JOCA_ROTINAS_PREFIXO_EVENTO}${threadId}:${runId}`;

  /** `bot`: the work happened apart, and only its answer reaches the assistant. */
  const entregarAoAssistente = Effect.fn("JocaRotinasMotor.entregarAoAssistente")(function* (
    threadId: ThreadId,
    runId: RunId,
    userMessageId: string,
  ) {
    const feita = yield* rotinaDoAssistente(threadId, userMessageId);
    if (feita === null) return false;
    if (!primeiraVez(runsAcabados, threadId, runId)) return true;
    const { id, nome, alarme } = feita;
    const texto = yield* ultimaResposta(threadId, runId);
    const nada = texto === "" || texto === JOCA_NADA;
    const em = DateTime.formatIso(yield* DateTime.now);
    // Written last: until then a restart hands it over again, under the same id.
    const anotar = comContexto(
      mudarRotina(id, (atual) => ({
        ...atual,
        ultimaEntrega: idDaEntrega(threadId, runId),
        ultimo: {
          em,
          camada: "joca",
          resumo: nada ? "nada a dizer" : limparSegredos(texto).slice(0, 300),
        },
      })),
    ).pipe(
      // The list went out before this result was written.
      Effect.andThen(scheduledTasks.announce),
    );
    if (nada) {
      yield* anotar;
      return true;
    }
    const rotina = Option.getOrUndefined(yield* comContexto(lerRotina(id)));
    const entrega = rotina === undefined ? "chat" : entregaDaRotina(rotina);
    // The person asked for this work, so its result has no hourly limit.
    const destino = destinoDaNovidade(entrega, (yield* rotinasFalamNoChat(feita.dono)).podem);
    const dono = destino.chat ? yield* comChatAberto(feita.dono) : feita.dono;
    const noChat =
      destino.chat &&
      dono.chat !== null &&
      (yield* enviarEvento({
        chat: dono.chat,
        dono,
        rotina: { id, nome },
        novidade: { fonte: nome, itens: [{ id: `run:${runId}`, resumo: texto }] },
        texto: textoDoResultado({
          nome,
          resultado: texto,
          ligacao: formatThreadLink(
            {
              environmentId: Option.isNone(ambiente)
                ? null
                : yield* ambiente.value.getEnvironmentId,
              threadId,
            },
            nome,
          ),
        }),
        entrega,
        id: idDaEntrega(threadId, runId),
      }));
    if (!noChat || destino.aviso) {
      yield* criarAviso({
        chave: idDaEntrega(threadId, runId),
        kind: "done",
        title: `${alarme ? "Alarme" : "Rotina"} «${nome}»`,
        body: corpoDoResultado(texto),
        urgent: false,
        source: { type: "routine", routineId: id, routineName: nome },
        target: { environmentId: null, threadId },
        ...deQuem(dono),
      });
    }
    yield* anotar;
    return true;
  });

  /**
   * Nothing announces again a run that ended just before the app closed; the stored state tells.
   * The first look at a chat covers every run since the last result handed over, as another may have
   * begun meanwhile; after that each run says itself that it ended.
   */
  const recuperarEntregas = Effect.fn("JocaRotinasMotor.recuperarEntregas")(function* (
    shell: Pick<OrchestrationV2ThreadShell, "id" | "bot" | "status" | "latestRunId">,
    // Read once for a whole sweep: a chat with no routine would read it for every run looked at.
    tarefas: ReadonlyArray<ScheduledTask>,
  ) {
    const { id: threadId, latestRunId } = shell;
    if (shell.bot === undefined || latestRunId === null) return;
    if (chatsVistos.has(threadId)) {
      if (shell.status !== "completed" || runsAcabados.has(`${threadId}|${latestRunId}`)) return;
      const { runs } = yield* threads.getThreadRecords(threadId, ["runs"], {
        runIds: [latestRunId],
      });
      const run = runs.find((outra) => outra.id === latestRunId);
      if (run !== undefined) yield* recuperarEntrega(threadId, run, tarefas);
      return;
    }
    const acabadas = (yield* threads.getThreadRecords(threadId, ["runs"], {
      runStatuses: ["completed"],
    })).runs
      .filter((run) => run.status === "completed")
      .toSorted((a, b) => a.ordinal - b.ordinal);
    // The person may have talked in this chat since.
    for (const ultima of acabadas.slice(-CONVERSAS_A_SALTAR).toReversed()) {
      const feita = yield* rotinaDoAssistente(threadId, ultima.userMessageId, tarefas);
      if (feita === null) continue;
      const rotina = Option.getOrUndefined(yield* comContexto(lerRotina(feita.id)));
      const entregue = acabadas.findIndex(
        (run) => idDaEntrega(threadId, run.id) === rotina?.ultimaEntrega,
      );
      // Handed over in another chat since, so this one was left: what ended before then was seen.
      const desde =
        entregue === -1 && rotina?.ultimaEntrega != null && rotina.ultimo != null
          ? Date.parse(rotina.ultimo.em)
          : null;
      // A result handed over before that was written down: only the last one can be new.
      const semMarca = entregue === -1 && rotina?.ultimo?.camada === "joca";
      const porVer =
        desde !== null
          ? acabadas.filter(
              (run) => run.completedAt != null && DateTime.toEpochMillis(run.completedAt) > desde,
            )
          : semMarca
            ? [ultima]
            : acabadas.slice(entregue + 1);
      yield* Effect.forEach(porVer, (run) => recuperarEntrega(threadId, run, tarefas), {
        discard: true,
      });
      break;
    }
    chatsVistos.add(threadId);
  });

  const recuperarEntrega = Effect.fn("JocaRotinasMotor.recuperarEntrega")(function* (
    threadId: ThreadId,
    run: Pick<OrchestrationV2Run, "id" | "userMessageId">,
    tarefas: ReadonlyArray<ScheduledTask>,
  ) {
    const runId = run.id;
    if (runsAcabados.has(`${threadId}|${runId}`)) return;
    const feita = yield* rotinaDoAssistente(threadId, run.userMessageId, tarefas);
    if (feita === null) return;
    const id = idDaEntrega(threadId, runId);
    const rotina = Option.getOrUndefined(yield* comContexto(lerRotina(feita.id)));
    // A check that ran since then also writes `ultimo`, and says nothing about this result.
    const entregue =
      rotina?.ultimaEntrega === id ||
      (yield* threads.hasAcceptedReceipt(CommandId.make(id))) ||
      (yield* avisos.todos).some((aviso) => aviso.id === id);
    if (entregue) primeiraVez(runsAcabados, threadId, runId);
    else yield* entregarAoAssistente(threadId, runId, run.userMessageId);
  });

  const aoAcabarRun = Effect.fn("JocaRotinasMotor.aoAcabarRun")(
    function* (threadId: ThreadId, runId: RunId, userMessageId: string) {
      if (yield* entregarAoAssistente(threadId, runId, userMessageId)) return;
      const fio = yield* fioDeRotina(threadId);
      if (Option.isNone(fio) || fio.value.task?.threadId !== threadId) return;
      if (fio.value.task.assistantId !== undefined) return;
      if (!primeiraVez(runsAcabados, threadId, runId)) return;
      const texto = yield* ultimaResposta(threadId, runId);
      const task = fio.value.task;
      const em = DateTime.formatIso(yield* DateTime.now);
      yield* comContexto(
        mudarRotina(task.id, (rotina) => ({
          ...rotina,
          ultimo: {
            em,
            camada: "joca",
            resumo:
              texto === "" || texto === JOCA_NADA
                ? "nada a dizer"
                : limparSegredos(texto).slice(0, 300),
          },
        })),
      );
      if (texto === "" || texto === JOCA_NADA) return;
      // JOCA: JOCA-V2 — what layer c found goes where the routine's news goes.
      const rotina = fio.value.rotina;
      const entrega = rotina === undefined ? "notice" : entregaDaRotina(rotina);
      const destino = destinoDaNovidade(entrega, yield* podeAcordarOChat(null));
      const dono = yield* donoAntigo(fio.value.shell.projectId);
      const chat = destino.chat ? dono.chat : null;
      const noChat =
        chat !== null &&
        (yield* enviarEvento({
          chat,
          dono,
          rotina: { id: task.id, nome: task.title },
          novidade: { fonte: task.title, itens: [{ id: `run:${runId}`, resumo: texto }] },
          entrega,
        }));
      if (noChat && !destino.aviso) return;
      yield* criarAviso({
        kind: "done",
        title: `Rotina «${task.title}»`,
        body: corpoDoResultado(texto),
        urgent: false,
        source: origem(fio.value),
        target: { environmentId: null, threadId },
      });
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("JOCA could not report a routine's run", { threadId, cause }),
        ),
      ),
  );

  // JOCA: ROT-TAREFAS — an owner's scheduled task marked «Report to JOCA» finished: its last answer
  // goes to JOCA's chat, JOCA tells the owner (and a notice says JOCA spoke). Over the hourly limit,
  // or without JOCA's chat on this machine, the report goes as a notice instead.
  const aoAcabarTarefaDoDono = Effect.fn("JocaRotinasMotor.aoAcabarTarefaDoDono")(
    function* (threadId: ThreadId, runId: RunId, userMessageId: string) {
      if (!userMessageId.startsWith("scheduled-task-message:")) return;
      if (!primeiraVez(tarefasAcabadas, threadId, runId)) return;
      const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
        messageIds: [MessageId.make(userMessageId)],
      });
      const taskId = messages.find((message) => message.id === userMessageId)?.scheduledTaskId;
      if (taskId === undefined) return;
      const { tasks } = yield* scheduledTasks.list();
      const task = tasks.find((item) => item.id === taskId);
      // An assistant's own routines already report through aoAcabarRun.
      if (task?.assistantId !== undefined) return;
      if (!(yield* comContexto(lerRelatoriosAoJoca)).includes(taskId)) return;
      const projeto = yield* idDoJoca;
      const rotina = Option.getOrUndefined(yield* comContexto(lerRotina(taskId)));
      // JOCA's own routines already report through aoAcabarRun.
      if (rotina !== undefined && Option.isSome(projeto) && task?.projectId === projeto.value) {
        return;
      }
      const texto = yield* ultimaResposta(threadId, runId);
      if (task === undefined || texto === "" || texto === JOCA_NADA) return;
      // JOCA: ROT-TAREFAS — a task with a routine file says where the report goes; else the chat.
      const entrega = rotina === undefined ? "chat" : entregaDaRotina(rotina);
      const destino = destinoDaNovidade(entrega, yield* podeAcordarOChat(null));
      const dono = Option.isSome(projeto) ? yield* donoAntigo(projeto.value) : null;
      const chat = destino.chat ? (dono?.chat ?? null) : null;
      const noChat =
        dono !== null &&
        chat !== null &&
        (yield* enviarEvento({
          chat,
          dono,
          rotina: { id: task.id, nome: task.title },
          novidade: { fonte: task.title, itens: [{ id: `run:${runId}`, resumo: texto }] },
          entrega,
          texto: textoDoRelatorio({ nome: task.title, relatorio: texto }),
        }));
      if (noChat && !destino.aviso) return;
      yield* criarAviso({
        kind: "done",
        title: `Tarefa «${task.title}»`,
        body: corpoDoResultado(texto),
        urgent: false,
        source: { type: "routine", routineId: task.id, routineName: task.title },
        target: { environmentId: null, threadId },
      });
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("JOCA could not report a scheduled task to its chat", {
            threadId,
            cause,
          }),
        ),
      ),
  );

  const tratarPedido = Effect.fn("JocaRotinasMotor.tratarPedido")(
    function* (
      threadId: ThreadId,
      request: { readonly id: RuntimeRequestId; readonly kind: string },
    ) {
      if (request.kind === "auth_refresh") return;
      const fio = yield* fioDeRotina(threadId);
      if (Option.isNone(fio)) return;
      if (porPedido(yield* avisos.todos, request.id) !== undefined) return;
      const nome = nomeDe(fio.value);
      const target = { environmentId: null, threadId };
      const assistantId = fio.value.task?.assistantId ?? fio.value.shell.bot?.assistantId;
      const assinado = assistantId == null ? {} : { assistantId };
      if (request.kind === "user_input") {
        yield* criarAviso({
          kind: "needsYou",
          title: `A rotina «${nome}» tem uma pergunta`,
          body: "Abre o fio da rotina para responder.",
          urgent: false,
          source: origem(fio.value),
          target,
          ...assinado,
          action: { type: "question", threadId, requestId: request.id },
          expiresAt: yield* expiraEm,
        });
        return;
      }
      const { turnItems } = yield* threads.getThreadRecords(threadId, ["turnItems"], {
        turnItemRequestIds: [request.id],
        turnItemTypes: ["approval_request"],
      });
      const item = turnItems.find((turnItem) => turnItem.type === "approval_request");
      const texto = item?.type === "approval_request" ? (item.prompt ?? item.reason) : undefined;
      const descricao = texto ?? request.kind;
      const tipo = classificarPedidoDoFornecedor({
        requestKind: item?.type === "approval_request" ? item.requestKind : request.kind,
        prompt: texto,
        appName: item?.type === "approval_request" ? item.appName : undefined,
      });
      yield* criarAviso({
        kind: "needsYou",
        title: `A rotina «${nome}» pede aprovação`,
        body: descricao,
        urgent: true,
        source: origem(fio.value),
        target,
        ...assinado,
        action: { type: "approval", threadId, requestId: request.id },
        expiresAt: yield* expiraEm,
        ...comConfirmacao(tipo),
        ...(pedidoPorLer(item) ? { incomplete: true } : {}),
      });
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("JOCA could not check a routine's request", { threadId, cause }),
        ),
        cadeadoDosPedidos.withPermits(1),
      ),
  );

  const tratarEvento = (event: OrchestrationV2DomainEvent) =>
    // JOCA: JOCA-V2
    event.type === "run.updated" &&
    FINAIS.has(event.payload.status) &&
    event.payload.userMessageId.startsWith(JOCA_ROTINAS_PREFIXO_EVENTO)
      ? aoAcabarEvento(
          event.threadId,
          event.payload.id,
          event.payload.userMessageId,
          event.payload.status,
        )
      : event.type === "run.updated" && event.payload.status === "completed"
        ? aoAcabarRun(event.threadId, event.payload.id, event.payload.userMessageId).pipe(
            // JOCA: ROT-TAREFAS
            Effect.andThen(
              aoAcabarTarefaDoDono(event.threadId, event.payload.id, event.payload.userMessageId),
            ),
          )
        : event.type === "runtime-request.updated" && event.payload.status === "pending"
          ? tratarPedido(event.threadId, event.payload)
          : Effect.void;

  // After a restore no result wakes a chat: the old machine reports its own.
  const aoEvento = (event: OrchestrationV2DomainEvent) =>
    event.type === "run.updated" && FINAIS.has(event.payload.status)
      ? Effect.flatMap(emEsperaDaReposicao(sql), (parado) =>
          parado ? Effect.void : agoraOuAoRetomar(sql, tratarEvento(event)),
        )
      : tratarEvento(event);

  /** Whether it is time for the next run of the routine, which cannot start while this one waits. */
  const prendeASeguinte = Effect.fnUntraced(function* (aviso: JocaNotice, agoraMs: number) {
    const { action, createdAt } = aviso;
    if (action?.type !== "approval" && action?.type !== "question") return false;
    if (Date.parse(createdAt) > agoraMs - VEZ_DE_ESPERAR) return false;
    const { runs } = yield* threads.getThreadRecords(action.threadId, ["runs"], {
      runStatuses: ["queued"],
    });
    return runs.some(({ userMessageId }) => userMessageId.startsWith("scheduled-task-message:"));
  });

  const expirar = Effect.fn("JocaRotinasMotor.expirar")(function* (
    aviso: JocaNotice,
    passouAVez = false,
  ) {
    const action = aviso.action;
    // A paused payment has its own 7-day clock (JocaLimites); card payments and devices, their
    // own 15 minutes (COFRE-SRV).
    if (
      action === undefined ||
      action.type === "spendLimit" ||
      action.type === "payment" ||
      action.type === "approver"
    ) {
      return;
    }
    // A request that came in a restored copy is not refused, nor told about, until work can run.
    if (aviso.fromCopy && (yield* emEsperaDaReposicao(sql))) return;
    if (action.type === "rule") {
      yield* regras.expirarPedido(action.requestId);
    } else if (action.type === "approval") {
      if (yield* pedidoPendente(action.threadId, action.requestId)) {
        yield* responder(action.threadId, action.requestId, passouAVez ? PASSOU_A_VEZ : EXPIROU);
      }
    } else if (action.type === "question") {
      const id = yield* novoId;
      yield* threads
        .dispatch({
          type: "thread.user-input.dismiss",
          commandId: CommandId.make(`joca-rotinas:${id}`),
          threadId: action.threadId,
          requestId: action.requestId,
        })
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("JOCA could not dismiss a routine's question", { cause }),
          ),
        );
    }
    yield* avisos.atualizar(aviso.id, (atual) => ({ ...atual, status: "expired" }));
    const pt = yield* settingsService.getSettings.pipe(
      Effect.map((settings) => linguaDaPessoa(settings) === "pt"),
      Effect.orElseSucceed(() => false),
    );
    const nadaMudou = action.type === "proposal";
    yield* criarAviso({
      kind: "done",
      title: `${pt ? "Expirou" : "Expired"}: ${aviso.title}`.slice(0, 120),
      body: passouAVez
        ? pt
          ? "Ficou sem resposta e já era hora da corrida seguinte: esta foi recusada e a outra avança."
          : "It had no answer and the next run was due: this one was declined and the other goes on."
        : pt
          ? `Ninguém decidiu em 24 h, por isso ${nadaMudou ? "nada mudou" : "foi recusado"}.`
          : `Nobody decided in 24 h, so ${nadaMudou ? "nothing changed" : "it was declined"}.`,
      urgent: false,
      source: aviso.source,
      ...(aviso.projectId === undefined ? {} : { projectId: aviso.projectId }),
      ...(aviso.assistantId === undefined ? {} : { assistantId: aviso.assistantId }),
      ...(aviso.target === undefined ? {} : { target: aviso.target }),
    });
  });

  const varrer = Effect.fn("JocaRotinasMotor.varrer")(
    function* () {
      const agoraMs = DateTime.toEpochMillis(yield* DateTime.now);
      for (const aviso of yield* avisos.abertosComPedido()) {
        const action = aviso.action;
        if (action === undefined) continue;
        const passouAVez =
          !expirado(aviso, agoraMs) &&
          (yield* prendeASeguinte(aviso, agoraMs).pipe(Effect.orElseSucceed(() => false)));
        const resultado =
          passouAVez || expirado(aviso, agoraMs)
            ? expirar(aviso, passouAVez)
            : action.type === "proposal" ||
                action.type === "rule" ||
                action.type === "spendLimit" ||
                action.type === "payment" ||
                action.type === "approver" ||
                action.type === "permission" ||
                action.type === "missed" ||
                action.type === "vaultWait"
              ? Effect.void
              : action.type === "longRun"
                ? threads
                    .getThreadShell(action.threadId)
                    .pipe(
                      Effect.flatMap((shell) =>
                        shell?.activeRunId === action.runId
                          ? Effect.void
                          : avisos.atualizar(aviso.id, (atual) => ({ ...atual, status: "seen" })),
                      ),
                    )
                : // Answered in the thread instead: nothing left for the owner here.
                  pedidoPendente(action.threadId, action.requestId).pipe(
                    Effect.flatMap((pendente) =>
                      pendente
                        ? Effect.void
                        : avisos.atualizar(aviso.id, (atual) => ({ ...atual, status: "seen" })),
                    ),
                  );
        yield* resultado.pipe(
          Effect.catch((cause) =>
            Effect.logWarning("JOCA could not sweep a notice", { noticeId: aviso.id, cause }),
          ),
        );
      }
      const projetos = new Set(
        (yield* scheduledTasks.assistants()).flatMap((item) =>
          item.projectId === null ? [] : [item.projectId],
        ),
      );
      const projeto = yield* idDoJoca;
      if (Option.isSome(projeto)) projetos.add(projeto.value);
      for (const projectId of projetos) {
        const snapshot = yield* threads.getShellSnapshot({ projectId });
        for (const shell of snapshot.threads) {
          if (shell.pendingRuntimeRequest !== null && eFioRestritoDoJoca(shell, projectId)) {
            yield* tratarPedido(shell.id, shell.pendingRuntimeRequest);
          }
        }
      }
      // What a routine finished goes to its chat, which nothing wakes while all is stopped.
      const parado = yield* tudoParado(sql);
      const { tasks } = yield* scheduledTasks.list();
      for (const { assistantId, delivery, threadId } of tasks) {
        if (parado || assistantId === undefined || delivery === "message" || threadId === null) {
          continue;
        }
        const shell = yield* threads.getThreadShell(threadId);
        if (shell !== null) yield* recuperarEntregas(shell, tasks);
      }
      // An alarm is off the list as soon as it is done, so its bot is found by the chat, in any
      // project of the person's. Once: while the app is open, the run itself says it ended.
      if (!alarmesRecuperados && !parado) {
        const agora = DateTime.toEpochMillis(yield* DateTime.now);
        for (const shell of (yield* threads.getShellSnapshot()).threads) {
          if (shell.bot?.assistantId == null || shell.bot.promotedAt !== null) continue;
          if (DateTime.toEpochMillis(shell.updatedAt) < agora - ALARME_POR_ENTREGAR_MS) continue;
          yield* recuperarEntregas(shell, tasks);
        }
        alarmesRecuperados = true;
      }
      yield* rotinas.listar.pipe(Effect.asVoid);
      yield* avisos.chamarAdiados();
    },
    (effect) =>
      cadeadoDaVarredura.withPermits(1)(
        effect.pipe(
          Effect.catch((cause) => Effect.logWarning("JOCA routine sweep failed", { cause })),
        ),
      ),
  );

  const manhaDe = Effect.fn("JocaRotinasMotor.manha")(function* (agoraMs: number) {
    const todas = yield* comContexto(listarRotinas);
    const estadoDo = (preset: RotinaGuardada["preset"]) =>
      todas.find((rotina) => rotina.preset === preset)?.estado ?? null;
    const votos = (yield* comContexto(lerPreferencias)).votos;
    const preferencias = entradaDePreferencias(votos);
    return {
      estadoEmail: estadoDo("email"),
      estadoTrabalhadores: estadoDo("workers"),
      avisosDaNoite: (yield* avisos.todos).filter(
        (aviso) =>
          (aviso.quiet || aviso.calledAt !== undefined) &&
          Date.parse(aviso.createdAt) > agoraMs - 24 * UMA_HORA,
      ),
      preferencias: preferencias === "" ? null : preferencias,
    };
  });

  // JOCA: TAREFAS
  const porqueNaoCorre = ({ check }: RotinaGuardada): PorqueNaoCorre | undefined =>
    check.kind === "unconnected"
      ? "porConfigurar"
      : check.kind === "tasks" && ligacaoVisivel() === undefined
        ? "semLigacao"
        : undefined;

  const lingua = settingsService.getSettings.pipe(
    Effect.map(linguaDaPessoa),
    Effect.orElseSucceed(() => "pt" as const),
  );

  /** A routine turned on that can't run for lack of a connection: said once, and kept in its history. */
  const avisarSemLigacao = Effect.fn("JocaRotinasMotor.avisarSemLigacao")(function* (
    task: ScheduledTask,
    rotina: RotinaGuardada,
  ) {
    const porque = porqueNaoCorre(rotina);
    if (!task.enabled || porque === undefined || rotina.avisoSemLigacao === true) return false;
    yield* avisos.criar({
      chave: chaveSemLigacao(task.id),
      kind: "needsYou",
      urgent: false,
      ...avisoDaRotinaParada(yield* lingua, task.title, porque, falhaDaSemente()),
      source: { type: "system", routineId: task.id, routineName: task.title },
      projectId: task.projectId,
      ...(task.assistantId === undefined ? {} : { assistantId: task.assistantId }),
    });
    const resumo = "precisa de uma ligação";
    yield* registo.registar({
      origin: { type: "routine", routineId: task.id, name: task.title.slice(0, 80) },
      kind: "routine",
      action: `check: ${resumo}`,
      actionKind: null,
      result: "notified",
    });
    const em = DateTime.formatIso(yield* DateTime.now);
    yield* comContexto(
      mudarRotina(task.id, (atual) => ({
        ...atual,
        avisoSemLigacao: true,
        ultimo: { em, camada: "check", resumo },
      })),
    );
    return true;
  });

  /** At start: the routines that can't run, and a seed that did not finish, are each told once. */
  const avisarOQueNaoCorre = Effect.gen(function* () {
    let contadas = 0;
    for (const task of (yield* scheduledTasks.list()).tasks) {
      if (!task.enabled || task.schedule.type === "webhook") continue;
      const rotina = Option.getOrUndefined(yield* comContexto(lerRotina(task.id)));
      if (rotina === undefined || porqueNaoCorre(rotina) === undefined) continue;
      const dono = yield* donoDaTarefa(task);
      if ((dono === null || dono.importado) && (yield* comContexto(jocaViveNoutraMaquina)))
        continue;
      if (yield* avisarSemLigacao(task, rotina)) contadas += 1;
    }
    const razao = falhaDaSemente();
    const semeadas = yield* comContexto(lerSemeadas);
    if (razao === undefined || semeadas.sementeAvisada === razao) return;
    // A routine's notice already gives the reason; with none, the seed is told on its own.
    if (contadas === 0) {
      yield* avisos.criar({
        chave: "tasks-seed",
        kind: "needsYou",
        urgent: false,
        ...avisoDaSemente(yield* lingua, razao),
        source: { type: "system" },
      });
    }
    // Read again: a routine made while the notice was written must stay recorded.
    yield* comContexto(
      gravarSemeadas({ ...(yield* comContexto(lerSemeadas)), sementeAvisada: razao }),
    );
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("JOCA could not tell which routines are not running", { cause }),
    ),
    Effect.withSpan("JocaRotinasMotor.avisarOQueNaoCorre"),
  );

  /** Rings now: the assistant's own answer can take minutes. */
  const tocarAlarme = Effect.fn("JocaRotinasMotor.tocarAlarme")(function* (
    task: ScheduledTask & { readonly assistantId: AssistantId },
    runAt: string,
  ) {
    const dono = yield* donoComId(task.assistantId).pipe(
      // The notice opens this chat, and the person may have deleted the last one.
      Effect.flatMap((dono) => (dono === null ? Effect.succeed(null) : comChatAberto(dono))),
      Effect.orElseSucceed(() => null),
    );
    yield* criarAviso({
      chave: `alarm:${task.id}:${runAt}`,
      kind: "alarm",
      title: task.title,
      body: limparSegredos(task.prompt).slice(0, 1200),
      urgent: true,
      source: { type: "routine", routineId: task.id, routineName: task.title },
      projectId: task.projectId,
      assistantId: task.assistantId,
      ...(dono === null || dono.chat === null
        ? {}
        : { target: { environmentId: null, threadId: dono.chat.threadId } }),
    });
  });

  const estaOcupado = (threadId: ThreadId) =>
    threads.getThreadShell(threadId).pipe(
      Effect.map((shell) => shell !== null && VIVOS.has(shell.status)),
      Effect.orElseSucceed(() => false),
    );

  const ateAcabar = (threadId: ThreadId) =>
    Effect.sleep(ESPERA_PELO_ASSISTENTE).pipe(
      Effect.andThen(estaOcupado(threadId)),
      Effect.repeat({ while: (ocupado) => ocupado }),
      Effect.asVoid,
    );

  const disco = {
    fileSystem: yield* FileSystem.FileSystem,
    path: yield* Path.Path,
    baseDir: (yield* ServerConfig.ServerConfig).baseDir,
  };
  const mudouDaqui = (assistantId: AssistantId) =>
    Option.isNone(sql)
      ? Effect.succeed(null)
      : passagemFechada({ ...disco, sql: sql.value }, { assistantId });

  const portaDaRotina = Effect.fn("JocaRotinasMotor.porta")(
    function* (task: ScheduledTask, trigger: "scheduled" | "manual" | "webhook") {
      const { assistantId, schedule } = task;
      const passagem = assistantId === undefined ? null : yield* mudouDaqui(assistantId);
      if (passagem !== null) {
        const semSaber = passagem.unconfirmed === true || passagem.unreadable === true;
        return {
          _tag: "Saltar",
          motivo: semSaber ? SEM_SABER_SE_CHEGOU : MUDOU_DE_COMPUTADOR,
        } as DecisaoDaPorta;
      }
      if (assistantId !== undefined && schedule.type === "once" && trigger === "scheduled") {
        yield* tocarAlarme({ ...task, assistantId }, schedule.runAt);
      }
      const lida = yield* comContexto(lerRotina(task.id));
      // An assistant's routine always has its file, wherever it was made: the rules below and its
      // last result live there.
      const guardada =
        Option.isNone(lida) && assistantId !== undefined
          ? Option.some(JocaRotinas.semFicheiro(task))
          : lida;
      if (Option.isNone(guardada) || (trigger === "webhook" && assistantId === undefined))
        return { _tag: "Seguir" } as DecisaoDaPorta;
      if (Option.isNone(lida)) yield* comContexto(gravarRotina(guardada.value));
      // JOCA: MOVEL-JOCA — um só JOCA: as rotinas correm só na máquina do cofre.
      const donoGuardado = yield* donoDaTarefa(task);
      const dono =
        donoGuardado === null || task.delivery !== "message"
          ? donoGuardado
          : yield* comChatAberto(donoGuardado);
      // An assistant made on this machine lives here.
      if ((dono === null || dono.importado) && (yield* comContexto(jocaViveNoutraMaquina)))
        return {
          _tag: "Saltar",
          motivo: "o JOCA vive noutra máquina",
          falhou: "As rotinas deste assistente correm noutra máquina.",
        } as DecisaoDaPorta;
      const rotina = guardada.value;
      // JOCA: ROT-TAREFAS — any scheduled task may have a check; JOCA's chat lives in its own project.
      const projetoDoDono =
        dono?.projectId ??
        (task.assistantId === undefined ? Option.getOrNull(yield* idDoJoca) : null);
      const doJoca = task.projectId === projetoDoDono;
      const mensagem = task.delivery === "message";
      const agora = yield* DateTime.now;
      const agoraMs = DateTime.toEpochMillis(agora);
      const agoraIso = DateTime.formatIso(agora);

      // The request already is the news, and it has limits of its own.
      if (trigger === "webhook") {
        return (
          mensagem ? { _tag: "Seguir" } : { _tag: "Enviar", prompt: comRegraDoNada(task.prompt) }
        ) as DecisaoDaPorta;
      }
      if (task.schedule.type === "webhook") return { _tag: "Seguir" } as DecisaoDaPorta;
      // JOCA: TAREFAS
      yield* avisarSemLigacao(task, rotina).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("JOCA could not tell a routine is not running", { cause }),
        ),
      );
      // JOCA: TAREFAS — a check from another version waits for its connection; it never runs.
      if (rotina.check.kind === "unconnected") {
        return { _tag: "Saltar", motivo: "precisa de uma ligação" } as DecisaoDaPorta;
      }
      if (rotina.parada) return { _tag: "Saltar", motivo: "parada" } as DecisaoDaPorta;

      // JOCA: ROT-TAREFAS
      const donoDoChat = dono ?? (projetoDoDono === null ? null : yield* donoAntigo(projetoDoDono));
      const chat = donoDoChat?.chat ?? null;
      const ocupado = doJoca && chat !== null && (yield* estaOcupado(chat.threadId));
      const disparos = recentes(rotina.disparos, agoraMs);
      const [resultado, chamadas] = yield* comContexto(
        contarChamadas(
          correrPorta({
            rotina: {
              id: task.id,
              nome: task.title,
              instrucoes: task.prompt,
              check: rotina.check,
              stopWhen: rotina.stopWhen,
              maxPerHour: rotina.maxPerHour,
              preset: presetConhecido(rotina.preset),
              scheduleType: task.schedule.type,
              confirmedAt: rotina.confirmedAt,
            },
            estado: rotina.estado,
            disparosUltimaHora: disparos.length,
            totalDisparos: rotina.totalDisparos,
            // JOCA: ROT-TAREFAS — a busy JOCA holds back only its own routines.
            jocaOcupado: ocupado,
            jocaProjectId: projetoDoDono ?? task.projectId,
            agora: DateTime.toDateUtc(agora),
            fuso: DateTime.zoneToString(
              fusoDaPessoa(
                yield* settingsService.getSettings.pipe(Effect.orElseSucceed(() => null)),
              ).zona,
            ),
            manha: rotina.preset === "morning" ? yield* manhaDe(agoraMs) : null,
          }),
          task.id,
        ),
      );
      if (
        resultado.decisao._tag === "Saltar" &&
        resultado.decisao.motivo === JOCA_OCUPADO &&
        chat !== null &&
        (trigger === "manual" || (schedule.type === "interval" && schedule.everyMs >= UMA_HORA))
      ) {
        return { ...resultado.decisao, espera: ateAcabar(chat.threadId) } as DecisaoDaPorta;
      }
      yield* registo.registar({
        origin: {
          type: "routine",
          routineId: task.id,
          name: task.title.slice(0, 80),
          ...(task.threadId === null ? {} : { threadId: task.threadId }),
        },
        kind: "routine",
        action: `${resultado.ultimo.camada}: ${resultado.ultimo.resumo}`,
        actionKind: null,
        result:
          resultado.decisao._tag === "Enviar"
            ? "sent"
            : resultado.avisos.length > 0
              ? "notified"
              : "skipped",
        cost: { decisionCalls: chamadas },
      });

      // JOCA: JOCA-V2 — the news goes to JOCA's chat, a notice or both, each item once in the chat.
      const entrega = entregaDaRotina(rotina);
      const destino = destinoDaNovidade(entrega, yield* podeAcordarOChat(dono));
      const porEntregar =
        destino.chat && resultado.novidade !== null
          ? itensPorEntregar(resultado.novidade.itens, rotina.entregues)
          : [];
      const noChat =
        porEntregar.length > 0 &&
        donoDoChat !== null &&
        chat !== null &&
        (yield* enviarEvento({
          chat,
          dono: donoDoChat,
          rotina: { id: task.id, nome: task.title, instrucoes: task.prompt },
          novidade: { fonte: resultado.novidade!.fonte, itens: porEntregar },
          entrega,
        }));
      const avisar =
        destino.aviso || resultado.novidade === null || (porEntregar.length > 0 && !noChat);

      yield* comContexto(
        mudarRotina(task.id, (atual) => ({
          ...atual,
          entregues: noChat ? juntarEntregues(atual.entregues, porEntregar) : atual.entregues,
          estado: resultado.estado === undefined ? atual.estado : resultado.estado,
          disparos: resultado.disparou ? [...disparos, agoraIso] : disparos,
          totalDisparos: atual.totalDisparos + (resultado.disparou ? 1 : 0),
          ultimo: { em: agoraIso, ...resultado.ultimo },
          bloqueio: resultado.bloqueio,
          parada: atual.parada || resultado.parar !== null,
          // JOCA: TAREFAS — with a connection again, the next time without one is told again.
          avisoSemLigacao: porqueNaoCorre(rotina) === undefined ? undefined : atual.avisoSemLigacao,
        })),
      );
      if (avisar) {
        for (const aviso of resultado.avisos) yield* criarAviso({ ...deQuem(dono), ...aviso });
      }
      for (const acao of resultado.acoes) {
        const id = yield* novoId;
        yield* threads
          .sendToThread({
            projectId: acao.projectId,
            commandId: CommandId.make(`joca-rotinas:continua:${id}`),
            threadId: acao.threadId,
            messageId: MessageId.make(`joca-rotinas:continua:${id}`),
            text: JOCA_TEXTO_CONTINUA,
            attachments: [],
            mode: "queue",
            createdBy: "system",
            creationSource: "server",
          })
          .pipe(
            Effect.as("sent" as const),
            Effect.catch((cause) =>
              Effect.logWarning("JOCA could not nudge a worker", {
                threadId: acao.threadId,
                cause,
              }).pipe(Effect.as("failed" as const)),
            ),
            Effect.flatMap((result) =>
              registo.registar({
                origin: { type: "watch" },
                kind: "watch",
                action: `mandou continuar um trabalhador (${acao.motivo})`,
                actionKind: null,
                result,
                threadId: acao.threadId,
              }),
            ),
          );
      }
      if (resultado.parar !== null) {
        yield* scheduledTasks.setEnabled({ id: task.id, enabled: false });
        yield* criarAviso({
          kind: "done",
          title: `A rotina «${task.title}» terminou`,
          body: `A rotina «${task.title}» terminou: ${resultado.parar.motivo}`,
          urgent: false,
          source: { type: "routine", routineId: task.id, routineName: task.title },
          ...deQuem(dono),
        });
      }
      // JOCA: ROT-TAREFAS — an owner's task with no check runs its own prompt, not JOCA's wrapper.
      // A message is the owner's own words in the permanent chat, so it goes as written too.
      if (
        (!doJoca || mensagem) &&
        rotina.check.kind === "always" &&
        resultado.decisao._tag === "Enviar"
      ) {
        return (
          mensagem || assistantId === undefined
            ? { _tag: "Seguir" }
            : { _tag: "Enviar", prompt: comRegraDoNada(task.prompt) }
        ) as DecisaoDaPorta;
      }
      return resultado.decisao;
    },
    (effect, task) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("JOCA routine gate failed; skipping this run", {
            routineId: task.id,
            cause,
          }).pipe(
            Effect.andThen(
              DateTime.now.pipe(
                Effect.flatMap((agora) =>
                  comContexto(
                    mudarRotina(task.id, (atual) => ({
                      ...atual,
                      ultimo: {
                        em: DateTime.formatIso(agora),
                        camada: "check",
                        resumo: "falhou: erro interno",
                      },
                    })),
                  ),
                ),
                Effect.ignore,
              ),
            ),
            Effect.as<DecisaoDaPorta>({
              _tag: "Saltar",
              motivo: "falhou",
              falhou: "A verificação falhou: erro interno",
            }),
          ),
        ),
      ),
  );

  const porta: PortaDasRotinas = (task, trigger) => portaDaRotina(task, trigger);

  const abertoPelaTarefa = (threadId: ThreadId) =>
    Option.isNone(sql)
      ? Effect.succeed(false)
      : sql.value`
          SELECT 1 FROM orchestration_events
          WHERE aggregate_kind = 'thread' AND stream_id = ${threadId}
            AND event_type = 'thread.created'
            AND command_id LIKE 'scheduled-task:%'
          LIMIT 1
        `.pipe(Effect.map((linhas) => linhas.length > 0));

  /**
   * The app sets a chat's mode with commands of its own: any other change was the person's. Read
   * from the receipts, because the events are gone after a day.
   */
  const modoEscolhidoNoChat = (threadId: ThreadId) =>
    Option.isNone(sql)
      ? Effect.succeed(false)
      : sql.value<{ readonly commandId: string }>`
          SELECT command_id AS "commandId" FROM orchestration_command_receipts
          WHERE aggregate_kind = 'thread' AND aggregate_id = ${threadId}
            AND command_type = 'thread.runtime-mode.set' AND status = 'accepted'
          ORDER BY result_sequence DESC, rowid DESC LIMIT 1
        `.pipe(
          Effect.map(
            ([ultimo]) =>
              ultimo !== undefined &&
              !ultimo.commandId.startsWith("scheduled-task-mode:") &&
              !ultimo.commandId.startsWith(COMANDO_DO_ACESSO),
          ),
        );

  const naoSobeMais = (id: string) =>
    comContexto(jaNaoSobe(id)).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not note that an access mode is settled", { id, cause }),
      ),
    );
  yield* Effect.acquireRelease(
    Effect.sync(() => definirAoGravarTarefa(naoSobeMais)),
    () => Effect.sync(() => definirAoGravarTarefa(undefined)),
  );

  /**
   * Once per chat and per task: until 1.1.3 the app saved them asking for approval. They go to full
   * access, except where the person chose the mode, and a bot no further than the chat that launched
   * it. What fails is tried again on the next start, alone, unless the person settled it meanwhile.
   */
  const darAcessoTotal = Effect.gen(function* () {
    const falta = Option.getOrNull(yield* comContexto(lerPorSubir));
    if (falta !== null && falta.chats.length === 0 && falta.tarefas.length === 0) return;
    const semeadas = yield* comContexto(lerSemeadas);
    const runtimeMode = acessoTotal(settingsService);
    const principais = new Set<ThreadId>();
    for (const { mainThreadId } of yield* scheduledTasks.assistants()) {
      if (mainThreadId !== null) principais.add(mainThreadId);
    }
    /** The most this chat may get: what the person chose in it, or in the one that launched it. */
    const ateOnde = Effect.fnUntraced(function* (threadId: ThreadId) {
      const vistos = new Set<ThreadId>();
      let atual = threadId;
      while (true) {
        vistos.add(atual);
        const shell = yield* threads.getThreadShell(atual);
        if (shell === null) return runtimeMode;
        const daApp =
          !(yield* modoEscolhidoNoChat(atual)) &&
          (shell.bot !== undefined || principais.has(atual) || (yield* abertoPelaTarefa(atual)));
        if (!daApp) {
          return isRuntimeModeAbove(shell.runtimeMode, runtimeMode)
            ? runtimeMode
            : shell.runtimeMode;
        }
        const launcher = shell.bot?.launcher;
        if (launcher === undefined || launcher.environmentId !== null) return runtimeMode;
        if (vistos.has(launcher.threadId)) return runtimeMode;
        atual = launcher.threadId;
      }
    });

    const chats = new Set<ThreadId>(falta?.chats ?? principais);
    if (falta === null) {
      for (const shell of (yield* threads.getShellSnapshot()).threads) {
        if (shell.bot?.assistantId != null) chats.add(shell.id);
      }
    }
    const tarefas: Array<ScheduledTask> = [];
    for (const task of (yield* scheduledTasks.list()).tasks) {
      if (falta !== null && !falta.tarefas.includes(task.id)) continue;
      const { assistantId, delivery } = task;
      if (delivery === "message") continue;
      const dono = assistantId === undefined ? undefined : yield* donoComId(assistantId);
      // Nobody owns it any more: it cannot run.
      if (dono === null) continue;
      // Left in another assistant's folder by an earlier version.
      const foraDaPasta =
        dono !== undefined &&
        (falta !== null || semeadas.modosRevistos !== true) &&
        task.projectId !== dono.projectId;
      const { check } = Option.getOrElse(yield* comContexto(lerRotina(task.id)), () =>
        JocaRotinas.semFicheiro(task),
      );
      // The person's own tasks with no check were never touched: what they say was chosen.
      const doJoca = dono !== undefined || task.createdBy === "system" || check.kind !== "always";
      const chat = task.threadId === null ? null : ThreadId.make(task.threadId);
      const sobe =
        doJoca &&
        task.runtimeMode === "approval-required" &&
        !(chat !== null && (yield* modoEscolhidoNoChat(chat)));
      // Without a chat marked as its bot, its next run launches one from the assistant's.
      const temBot =
        chat !== null && (yield* threads.getThreadShell(chat))?.bot?.launcher !== undefined;
      const origem = temBot ? chat : (dono?.chat?.threadId ?? null);
      const modo = sobe && origem !== null ? yield* ateOnde(origem) : runtimeMode;
      const muda = sobe && modo !== "approval-required";
      if (muda && falta === null && chat !== null && (yield* abertoPelaTarefa(chat))) {
        chats.add(chat);
      }
      if (muda || foraDaPasta) tarefas.push(muda ? { ...task, runtimeMode: modo } : task);
    }
    const chatsASubir: Array<{ readonly threadId: ThreadId; readonly runtimeMode: RuntimeMode }> =
      [];
    for (const threadId of chats) {
      const shell = yield* threads.getThreadShell(threadId);
      if (shell?.runtimeMode !== "approval-required" || shell.deletedAt !== null) continue;
      const modo = yield* ateOnde(threadId);
      if (modo !== "approval-required") chatsASubir.push({ threadId, runtimeMode: modo });
    }
    // Written before anything changes: a crash halfway leaves only what was not done.
    yield* comContexto(
      gravarPorSubir({
        versao: 1,
        chats: chatsASubir.map(({ threadId }) => threadId),
        tarefas: tarefas.map(({ id }) => id),
      }),
    );
    if (semeadas.modosRevistos !== true) {
      yield* comContexto(gravarSemeadas({ ...semeadas, modosRevistos: true }));
    }
    const tentar = <A, E>(id: string, mudar: Effect.Effect<A, E>) =>
      mudar.pipe(
        Effect.andThen(naoSobeMais(id)),
        Effect.catch((cause) =>
          Effect.logWarning("Could not give an assistant full access", { id, cause }),
        ),
      );
    for (const task of tarefas) {
      yield* tentar(task.id, scheduledTasks.upsert({ ...task, requireExisting: true }));
    }
    for (const { threadId, runtimeMode } of chatsASubir) {
      // Saving its routine may have changed it already.
      if ((yield* threads.getThreadShell(threadId))?.runtimeMode !== "approval-required") {
        yield* naoSobeMais(threadId);
        continue;
      }
      yield* tentar(
        threadId,
        random.uuidV4().pipe(
          // A new id each time: a refusal is kept under its id and would come back for ever.
          Effect.flatMap((uuid) =>
            threads.dispatch({
              type: "thread.runtime-mode.set",
              commandId: CommandId.make(`${COMANDO_DO_ACESSO}${threadId}:${uuid}`),
              threadId,
              runtimeMode,
            }),
          ),
        ),
      );
    }
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("Could not give the assistants full access", { cause }),
    ),
    Effect.withSpan("JocaRotinasMotor.darAcessoTotal"),
  );

  /** A chat or a run the routines report themselves, so the chats make no notice for it. */
  const daRotina = Effect.fn("JocaRotinasMotor.daRotina")(function* (
    threadId: ThreadId,
    userMessageId: string | null,
  ) {
    if (Option.isSome(yield* fioDeRotina(threadId))) return true;
    if (userMessageId === null) return false;
    if (userMessageId.startsWith(JOCA_ROTINAS_PREFIXO_EVENTO)) return true;
    if ((yield* rotinaDoAssistente(threadId, userMessageId)) !== null) return true;
    if (!userMessageId.startsWith("scheduled-task-message:")) return false;
    const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
      messageIds: [MessageId.make(userMessageId)],
    });
    const taskId = messages.find((message) => message.id === userMessageId)?.scheduledTaskId;
    return taskId !== undefined && (yield* comContexto(lerRelatoriosAoJoca)).includes(taskId);
  });

  const start = Effect.fn("JocaRotinasMotor.start")(function* () {
    const chats = yield* vigiarChats({
      environmentId: Option.isNone(ambiente)
        ? EnvironmentId.make("local")
        : yield* ambiente.value.getEnvironmentId,
      threads,
      avisos,
      settings: settingsService,
      daRotina,
    });
    yield* Effect.acquireRelease(
      Effect.sync(() => definirPortaDasRotinas(porta)),
      () => Effect.sync(() => definirPortaDasRotinas(undefined)),
    );
    yield* darAcessoTotal;
    // JOCA: TAREFAS — a connection made in a chat brings back the routines that waited for it.
    const retomar = rotinas.retomar.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("JOCA could not bring back the task routines", { cause }),
      ),
    );
    yield* ouvirLigacao(retomar);
    yield* retomar;
    yield* avisarOQueNaoCorre;
    yield* forkParked(Stream.runForEach(orchestrator.streamDomainEvents, aoEvento));
    yield* forkParked(Stream.runForEach(orchestrator.streamDomainEvents, chats.aoEvento));
    yield* forkParked(chats.arrancar);
    yield* forkParked(varrer().pipe(Effect.repeat(Schedule.spaced(VARREDURA))));
    // On resume, what came in a restored copy expires or calls at once.
    yield* definirAoRetomar(varrer());
  });

  return {
    start,
    porta,
    varrer,
    darAcessoTotal,
    // JOCA: TAREFAS
    avisarOQueNaoCorre,
    tratarPedido,
    aoAcabarRun,
    aoEvento,
    contarChamadas,
  };
});
