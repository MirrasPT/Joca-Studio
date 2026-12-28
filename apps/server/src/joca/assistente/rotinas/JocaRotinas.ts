// JOCA: ROT — a gestão das rotinas: lista (e semeia as rotinas feitas), cartões de proposta, a
// decisão do dono sobre um aviso e as credenciais. `decidirAviso` é o único sítio do JOCA que
// aceita um pedido de aprovação, e só depois de o dono carregar em Aprovar.
import {
  type AssistantId,
  CommandId,
  isRuntimeModeAbove,
  type JocaCredentialName,
  type JocaNotice,
  type JocaNoticeDecideInput,
  type JocaNoticeVoteInput,
  JocaRoutineError,
  type JocaRoutineCheck,
  // JOCA: ROT-TAREFAS
  type JocaRoutineConfig,
  // JOCA: JOCA-V2
  type JocaRoutineDelivery,
  type JocaRoutineDraft,
  type JocaRoutinePreset,
  type JocaRoutineProposal,
  type JocaRoutineSchedule,
  type JocaRoutineSummary,
  type JocaRoutinesSnapshot,
  type ModelSelection,
  type OrchestrationV2ThreadShell,
  type RuntimeMode,
  type ScheduledTask,
  type ScheduledTaskId,
  type SecretRef,
  type ThreadId,
} from "@t3tools/contracts";
import { pedeConfirmacao, pedidoDoAviso, semOPedidoInteiro } from "@t3tools/shared/jocaAvisos";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSecretStore from "../../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../../config.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ScheduledTaskService from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as SecretRequests from "../../../secrets/SecretRequests.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import { decisorDe } from "../../avisos/decisores.ts";
import { abrirInteiros } from "../../avisos/inteiros.ts";
import { semProvaDeLeitura } from "../../avisos/pedido.ts";
import {
  type Lingua,
  linguaDaPessoa,
  motivoDaParagem,
  tituloDaParagem,
} from "../../gasto/frases.ts";
import { aceitarParagem, paragemPorResponder } from "../../gasto/paragens.ts";
import { jocaViveNoutraMaquina } from "../casa.ts";
import * as JocaMemoria from "../memoria/JocaMemoria.ts";
import { limparSegredos } from "../reg/segredos.ts";
import { JocaRegisto, JocaRegras } from "../reg/tipos.ts";
import * as JocaAvisos from "./avisos/JocaAvisos.ts";
import { DIAS_DOS_FECHADOS, PREFIXO_DA_PARAGEM } from "./avisos/armazem.ts";
import { apagarCredencial, guardarCredencial, presencas } from "./credenciais.ts";
import * as ModeloDeDecisao from "./decisao/ModeloDeDecisao.ts";
import { type Dono, procurarDono } from "./dono.ts";
import {
  apagarRotina,
  gravarPreferencias,
  gravarRotina,
  gravarSemeadas,
  lerPreferencias,
  lerRotina,
  lerRelatoriosAoJoca,
  lerSemeadas,
  listarRotinas,
  mudarRelatorioAoJoca,
  mudarRotina,
} from "./ficheiros.ts";
import { entradaDePreferencias, juntarVoto, PREFIXO_PREFERENCIAS } from "./preferencias.ts";
// JOCA: TAREFAS
import { chaveSemLigacao } from "../../tarefas/avisos.ts";
import { ligacaoVisivel } from "../../tarefas/ligacao.ts";
import {
  migrarRotina,
  porMigrar,
  semeadasComoTarefas,
  tipoDoServico,
  tipoQueEsperaTarefas,
} from "../../tarefas/migracao.ts";
import { JOCA_MAX_POR_HORA, presetDasTarefas, PRESETS } from "./presets.ts";
import { chatPrincipalDoJoca, idDoProjetoDoJoca } from "./projeto.ts";
import { entregaDaRotina } from "./regras.ts";
import {
  comHoraCerta,
  type Fuso,
  fusoDaPessoa,
  horaGravada,
  nomeDoFuso,
  semFusoDaqui,
} from "./hora.ts";
import { acessoTotal, rascunhoParaTarefa } from "./tarefa.ts";
import { JOCA_NOTICE_EXPIRY_MS, presetConhecido, type RotinaGuardada } from "./tipos.ts";

const DIAS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

const descreverHorario = (schedule: JocaRoutineSchedule, fuso: Fuso): string => {
  switch (schedule.type) {
    case "interval": {
      const minutos = Math.round(schedule.everyMs / 60_000);
      return minutos % 60 === 0 && minutos >= 60
        ? `De ${minutos / 60} em ${minutos / 60} h`
        : `De ${minutos} em ${minutos} min`;
    }
    case "fixed_time": {
      const dias =
        schedule.weekdays === undefined || schedule.weekdays.length === 7
          ? "Todos os dias"
          : schedule.weekdays.map((dia) => DIAS[dia]).join(", ");
      const zona = Option.getOrElse(
        schedule.timeZone === undefined ? Option.none() : DateTime.zoneMakeNamed(schedule.timeZone),
        () => fuso.zona,
      );
      const dizer = fuso.dizer || DateTime.zoneToString(zona) !== DateTime.zoneToString(fuso.zona);
      return `${dias} às ${schedule.timeOfDay}${dizer ? `, ${nomeDoFuso(zona)}` : ""}`;
    }
    case "once":
      return `Uma vez, ${horaGravada(schedule.runAt, fuso)}`;
  }
};

const descreverVerificacao = (check: JocaRoutineCheck): string => {
  switch (check.kind) {
    case "always":
      return "Sempre";
    case "page":
      return check.contains === undefined
        ? `Página ${check.url}, quando mudar`
        : `Página ${check.url}, quando aparecer «${check.contains}»`;
    case "email":
      return "Emails novos";
    case "workers":
      return `Trabalhadores (parados há ${check.stalledMinutes} min)`;
    case "morning":
      return "Resumo da manhã";
    // JOCA: JOCA-V2 — Onda 3B/3C may word these better.
    case "gmail":
      return check.query === undefined
        ? `Gmail (${check.account})`
        : `Gmail (${check.account}): ${check.query}`;
    case "tasks": {
      const nome = ligacaoVisivel()?.nome;
      return nome === undefined ? "Tarefas do serviço ligado" : `Tarefas de ${nome}`;
    }
    case "webhook":
      return `Endereço ${check.url}`;
  }
};

const TITULOS = {
  create: (nome: string) => `Criar a rotina «${nome}»?`,
  update: (nome: string) => `Mudar a rotina «${nome}»?`,
  delete: (nome: string) => `Apagar a rotina «${nome}»?`,
};

/** What the routine will ask the person, by the mode it runs in. */
const O_QUE_PEDE: Record<Lingua, Record<RuntimeMode, string>> = {
  pt: {
    "approval-required":
      "Modo: Supervisionado. Pede-te antes de correr comandos e de mudar ficheiros.",
    "auto-accept-edits":
      "Modo: Aceitar edições automaticamente. Muda ficheiros sozinho e pede-te antes de outras ações.",
    auto: "Modo: Automático. O fornecedor aprova as ações normais e pede-te as outras; sem essa função, pede-te sempre.",
    "full-access":
      "Modo: Acesso total. Faz sozinho o que as instruções dizem, sem te pedir. Só o cofre pergunta.",
  },
  en: {
    "approval-required":
      "Mode: Supervised. It asks you before running commands and changing files.",
    "auto-accept-edits":
      "Mode: Auto-accept edits. It changes files on its own and asks you before other actions.",
    auto: "Mode: Auto. The provider approves routine actions and asks you about the rest; without that feature, it always asks.",
    "full-access":
      "Mode: Full access. It does what the instructions say on its own, without asking you. Only the vault asks.",
  },
};

const corpoDaProposta = (
  proposal: JocaRoutineProposal,
  fuso: Fuso,
  /** Left out: a card that takes the routine away. */
  corrida: {
    readonly modelo: string;
    readonly ligada: boolean;
    readonly modo: RuntimeMode;
    readonly lingua: Lingua;
  } | null,
) => {
  const draft = proposal.draft ?? proposal.before;
  if (draft === null) return "";
  return [
    `Horário: ${descreverHorario(draft.schedule, fuso)}`,
    ...(corrida === null
      ? []
      : [
          corrida.ligada
            ? "Volta a correr: sim, no horário acima"
            : "Volta a correr: não, está desligada e assim fica",
          `Modelo: ${corrida.modelo}`,
        ]),
    `Verificação: ${descreverVerificacao(draft.check)}`,
    `Instruções: ${draft.instructions}`,
    ...(corrida === null ? [] : [O_QUE_PEDE[corrida.lingua][corrida.modo]]),
  ].join("\n");
};

type Precisa =
  | ServerSecretStore.ServerSecretStore
  | FileSystem.FileSystem
  | Path.Path
  | ServerConfig.ServerConfig;

const mesmaVerificacao = (a: RotinaGuardada["check"], b: RotinaGuardada["check"]) =>
  JSON.stringify(a) === JSON.stringify(b);

// JOCA: ROT-TAREFAS
const mesmaParagem = (a: RotinaGuardada["stopWhen"], b: RotinaGuardada["stopWhen"]) =>
  JSON.stringify(a) === JSON.stringify(b);

const expirou = (aviso: JocaNotice, agoraMs: number) =>
  aviso.expiresAt !== undefined && Date.parse(aviso.expiresAt) <= agoraMs;

const chaveDaParagem = (id: ScheduledTaskId) => `${PREFIXO_DA_PARAGEM}${id}`;

const erro = (reason: JocaRoutineError["reason"], detail: string) =>
  new JocaRoutineError({ reason, detail });

const doChat = ({
  modelSelection,
  runtimeMode,
}: Pick<OrchestrationV2ThreadShell, "modelSelection" | "runtimeMode">) => ({
  modelSelection,
  runtimeMode,
});

// One per process: two reads at once must not seed the same routine twice.
const cadeadoDeSemear = Semaphore.makeUnsafe(1);

const novaRotina = (
  id: ScheduledTaskId,
  // JOCA: ROT-TAREFAS — a draft, or the owner's configuration of any scheduled task.
  draft: Pick<JocaRoutineDraft, "check" | "stopWhen" | "maxPerHour" | "delivery">,
  preset: RotinaGuardada["preset"],
  agora: string,
  bloqueio: RotinaGuardada["bloqueio"] = null,
): RotinaGuardada => ({
  versao: 1,
  id,
  preset,
  check: draft.check,
  stopWhen: draft.stopWhen ?? null,
  maxPerHour: draft.maxPerHour ?? JOCA_MAX_POR_HORA,
  confirmedAt: agora,
  estado: null,
  disparos: [],
  totalDisparos: 0,
  parada: false,
  ultimo: null,
  bloqueio,
  // JOCA: JOCA-V2
  delivery: draft.delivery,
});

/** A task of an assistant that never needed a file: nothing to check, and nothing seen yet. */
export const semFicheiro = (task: ScheduledTask) =>
  novaRotina(task.id, { check: { kind: "always" } }, null, task.createdAt);

// JOCA: ROT-TAREFAS
const configDaRotina = (rotina: RotinaGuardada, check: JocaRoutineCheck): JocaRoutineConfig => ({
  check,
  ...(rotina.delivery === undefined ? {} : { delivery: rotina.delivery }),
  maxPerHour: rotina.maxPerHour,
  ...(rotina.stopWhen === null ? {} : { stopWhen: rotina.stopWhen }),
});

const resumo = (task: ScheduledTask, rotina: RotinaGuardada): JocaRoutineSummary => ({
  id: task.id,
  name: task.title,
  enabled: task.enabled,
  preset: presetConhecido(rotina.preset),
  check: rotina.check.kind,
  // JOCA: JOCA-V2
  delivery: entregaDaRotina(rotina),
  schedule: task.schedule,
  nextRunAt: task.nextRunAt,
  lastRunAt: task.lastRunAt,
  lastRunStatus: task.lastRunStatus,
  lastOutcome:
    rotina.ultimo === null
      ? null
      : {
          at: rotina.ultimo.em,
          layer: rotina.ultimo.camada,
          summary: rotina.ultimo.resumo.slice(0, 300),
        },
  // JOCA: TAREFAS — a check kept from another version is blocked until it has a connection.
  blocked:
    rotina.check.kind === "unconnected"
      ? "missing-credential"
      : rotina.parada
        ? "stopped"
        : rotina.bloqueio,
  threadId: task.threadId,
  // JOCA: ROT-TAREFAS
  ...(rotina.check.kind === "unconnected" ? {} : { config: configDaRotina(rotina, rotina.check) }),
  ...(task.assistantId === undefined ? {} : { assistantId: task.assistantId }),
  ...(task.delivery === undefined ? {} : { run: task.delivery }),
});

export class JocaRotinas extends Context.Service<
  JocaRotinas,
  {
    /** Seeds the made routines still missing and drops files whose task is gone. */
    readonly listar: Effect.Effect<JocaRoutinesSnapshot, JocaRoutineError>;
    /**
     * The routine as the owner confirmed it, for an update or delete card. `porLigar`: its check was
     * saved by another version, so `check` here is a stand-in and an update must give one.
     */
    readonly rascunhoAtual: (
      id: ScheduledTaskId,
    ) => Effect.Effect<JocaRoutineDraft & { readonly porLigar?: true }, JocaRoutineError>;
    /** Only makes the card; nothing changes before the owner approves it. */
    readonly propor: (input: {
      readonly proposal: JocaRoutineProposal;
      /** Left out: the assistant brought from the previous app. */
      readonly assistantId?: AssistantId | undefined;
    }) => Effect.Effect<{ readonly noticeId: string }, JocaRoutineError>;
    /** Does it at once, with no card: for a chat in Full access. */
    readonly aplicar: (input: {
      readonly proposal: JocaRoutineProposal;
      readonly assistantId?: AssistantId | undefined;
    }) => Effect.Effect<ScheduledTaskId, JocaRoutineError>;
    /** «Remind me at 6» is already the request, so an alarm has no card. */
    readonly criarAlarme: (input: {
      readonly draft: JocaRoutineDraft;
      readonly assistantId: AssistantId;
      readonly threadId: ThreadId;
    }) => Effect.Effect<
      {
        readonly id: ScheduledTaskId;
        readonly runAt: string;
        /** The hour as saved, in words, on the person's clock. */
        readonly rings: string;
      },
      JocaRoutineError
    >;
    /**
     * Turns a routine off by itself and asks whether to turn it back on. `motivo` tells the person,
     * in plain words, what happened and why that stopped it.
     */
    readonly suspender: (input: {
      readonly id: ScheduledTaskId;
      readonly motivo: string;
      /** Runs once the routine is off: stops what it left running and says what that was. */
      readonly parar?: Effect.Effect<string>;
    }) => Effect.Effect<void, JocaRoutineError>;
    /**
     * Only the person turns a routine back on after the spending brake. Null when nothing holds it;
     * otherwise the open notice that has the button.
     */
    readonly pedirParaLigar: (
      id: ScheduledTaskId,
    ) => Effect.Effect<{ readonly noticeId: string } | null, JocaRoutineError>;
    /** The notice of a stop that has none, because the app died between turning it off and telling. */
    readonly avisarParagensEmFalta: Effect.Effect<void, JocaRoutineError>;
    // JOCA: TAREFAS — with a service connected, the routines that waited for it run again.
    readonly retomar: Effect.Effect<void, JocaRoutineError>;
    /** `aparelho` is the session that answers: a proof of reading is good for one device. */
    readonly decidirAviso: (
      input: JocaNoticeDecideInput,
      aparelho?: string,
    ) => Effect.Effect<JocaNotice, JocaRoutineError>;
    readonly votar: (input: JocaNoticeVoteInput) => Effect.Effect<JocaNotice, JocaRoutineError>;
    readonly guardarCredencialDeRef: (input: {
      readonly name: JocaCredentialName;
      readonly secretRef: SecretRef;
      readonly user?: string | undefined;
      readonly threadId: ThreadId;
      /** Left out: the assistant brought from the previous app. */
      readonly assistantId?: AssistantId | undefined;
    }) => Effect.Effect<{ readonly saved: JocaCredentialName }, JocaRoutineError>;
    readonly apagarCredencial: (
      name: JocaCredentialName,
    ) => Effect.Effect<JocaRoutinesSnapshot, JocaRoutineError>;
    // JOCA: JOCA-V2 — the owner's own choices, applied at once (no card): where the news goes,
    // and pausing or resuming a routine already confirmed.
    readonly mudarEntrega: (
      id: ScheduledTaskId,
      delivery: JocaRoutineDelivery,
    ) => Effect.Effect<JocaRoutinesSnapshot, JocaRoutineError>;
    // JOCA: JOCA-V2
    readonly ligar: (
      id: ScheduledTaskId,
      enabled: boolean,
    ) => Effect.Effect<JocaRoutinesSnapshot, JocaRoutineError>;
    // JOCA: ROT-TAREFAS — any scheduled task: JOCA reads its result and tells the owner.
    readonly mudarRelatorioAoJoca: (
      id: ScheduledTaskId,
      on: boolean,
    ) => Effect.Effect<JocaRoutinesSnapshot, JocaRoutineError>;
    // JOCA: ROT-TAREFAS — the owner's check, delivery, hourly limit and stop for any scheduled task,
    // applied at once (no card). `null` takes the check off.
    readonly mudarVerificacao: (
      id: ScheduledTaskId,
      config: JocaRoutineConfig | null,
    ) => Effect.Effect<JocaRoutinesSnapshot, JocaRoutineError>;
  }
>()("t3/joca/assistente/rotinas/JocaRotinas") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const secretRequests = yield* SecretRequests.SecretRequests;
  const memoria = yield* JocaMemoria.JocaMemoria;
  const avisos = yield* JocaAvisos.JocaAvisos;
  const regras = yield* JocaRegras;
  const registo = yield* JocaRegisto;
  const random = yield* SecureRandom.SecureRandom;
  const modelo = yield* Effect.serviceOption(ModeloDeDecisao.ModeloDeDecisao);
  const idDoJoca = yield* idDoProjetoDoJoca;
  const contexto = yield* Effect.context<Precisa>();
  const comContexto = <A, E>(effect: Effect.Effect<A, E, Precisa>) =>
    Effect.provideContext(effect, contexto);

  const agoraIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const novoComando = random.uuidV4().pipe(
    Effect.orDie,
    Effect.map((id) => CommandId.make(`joca-rotinas:${id}`)),
  );
  const tarefas = Effect.suspend(() => scheduledTasks.list()).pipe(
    Effect.mapError(() => erro("io", "Could not read the scheduled tasks.")),
  );

  const fuso = settingsService.getSettings.pipe(
    Effect.orElseSucceed(() => null),
    Effect.map(fusoDaPessoa),
  );

  /** Null: nobody set an assistant up here yet, neither now nor in the previous app. */
  const donoOuNada = Effect.fnUntraced(function* (assistantId: AssistantId | undefined) {
    const dono = yield* procurarDono(scheduledTasks, assistantId ?? null).pipe(
      Effect.mapError(() => erro("io", "Could not read the assistants.")),
    );
    if (dono !== null) return dono;
    if (assistantId !== undefined) {
      return yield* erro("not-found", "This assistant does not exist on this machine.");
    }
    const projeto = yield* idDoJoca;
    if (Option.isNone(projeto)) return null;
    return {
      assistantId: null,
      nome: "JOCA",
      projectId: projeto.value,
      pasta: null,
      chat: null,
      importado: true,
      proatividade: null,
    } satisfies Dono;
  });

  /**
   * The model and access of the chat a proposal came from, else of the assistant's own chat. With
   * no chat to follow: the text model, and full access. Never more access than the chat it came from.
   */
  const comoOChat = Effect.fn("JocaRotinas.comoOChat")(function* (
    dono: Dono,
    threadId: ThreadId | null,
  ) {
    const origem =
      threadId === null
        ? null
        : yield* threads
            .getThreadShell(threadId)
            .pipe(Effect.mapError(() => erro("io", "Could not read what this chat may do.")));
    const escolha = yield* modeloEAcesso(dono, threadId);
    return origem !== null && isRuntimeModeAbove(escolha.runtimeMode, origem.runtimeMode)
      ? { ...escolha, runtimeMode: origem.runtimeMode }
      : escolha;
  });

  const modeloEAcesso = Effect.fnUntraced(function* (
    { projectId, chat: permanente }: Dono,
    threadId: ThreadId | null,
  ) {
    for (const id of [threadId, permanente?.threadId ?? null]) {
      if (id === null) continue;
      const shell = yield* threads.getThreadShell(id).pipe(Effect.orElseSucceed(() => null));
      if (shell !== null && shell.projectId === projectId) return doChat(shell);
    }
    const snapshot = yield* threads
      .getShellSnapshot({ projectId })
      .pipe(Effect.orElseSucceed(() => ({ threads: [] as const })));
    const chat = chatPrincipalDoJoca(snapshot.threads);
    if (chat !== null) return doChat(chat);
    const settings = yield* settingsService.getSettings.pipe(
      Effect.mapError(() => erro("io", "Could not read the settings.")),
    );
    return {
      modelSelection: settings.textGenerationModelSelection as ModelSelection,
      runtimeMode: acessoTotal(settingsService),
    };
  });

  // JOCA: TAREFAS — another version's routines of the connected service become this version's,
  // and the ones told they could not run say nothing more. Called under `cadeadoDeSemear`.
  const retomarRotinas = Effect.gen(function* () {
    const servico = ligacaoVisivel();
    if (servico === undefined) return;
    const rotinas = yield* comContexto(listarRotinas);
    // The usual case: nothing waiting and nothing told, so nothing else is read.
    if (!rotinas.some((r) => r.check.kind === "unconnected" || r.avisoSemLigacao === true)) return;
    const { tasks } = yield* tarefas;
    const textos = new Map<string, string>(
      tasks.map((task) => [task.id, `${task.title}\n${task.prompt}`]),
    );
    const tipo = tipoDoServico(rotinas, textos, servico);
    const voltam = rotinas.filter(
      (rotina) =>
        tipo !== undefined &&
        porMigrar(rotina, tipo) &&
        // A check with other fields is not a task check: it stays as written.
        (rotina.check.kind !== "unconnected" || tipoQueEsperaTarefas(rotina)?.tipo === tipo),
    );
    if (tipo !== undefined && voltam.length > 0) {
      // Marked as made first, so no second one is born beside them.
      const semeadas = yield* comContexto(lerSemeadas);
      yield* comContexto(
        gravarSemeadas({
          ...semeadas,
          semeadas: [...new Set([...semeadasComoTarefas(semeadas.semeadas, tipo), "tasks"])],
        }),
      );
      for (const rotina of voltam) {
        yield* comContexto(mudarRotina(rotina.id, (atual) => migrarRotina(atual, tipo)));
      }
    }
    const abertos = new Set(
      (yield* avisos.todos).filter((aviso) => aviso.status === "open").map((aviso) => aviso.id),
    );
    for (const rotina of yield* comContexto(listarRotinas)) {
      if (rotina.check.kind !== "tasks") continue;
      const chave = chaveSemLigacao(rotina.id);
      if (abertos.has(chave)) {
        yield* avisos.atualizar(chave, (atual) => ({ ...atual, status: "seen" }));
      }
      if (rotina.avisoSemLigacao === true) {
        yield* comContexto(
          mudarRotina(rotina.id, (atual) => ({ ...atual, avisoSemLigacao: undefined })),
        );
      }
    }
  });

  const retomar: JocaRotinas["Service"]["retomar"] = retomarRotinas.pipe(
    cadeadoDeSemear.withPermits(1),
    Effect.withSpan("JocaRotinas.retomar"),
  );

  const semear = Effect.fn("JocaRotinas.semear")(function* (dono: Dono) {
    const { projectId } = dono;
    const assistantId = dono.assistantId ?? undefined;
    let semeadas = yield* comContexto(lerSemeadas);
    // JOCA: TAREFAS — its routine is only made once a service is connected, and not beside one
    // that waited for it: those are brought back first, or keep it from being made.
    const servico = ligacaoVisivel();
    let emEspera = false;
    if (servico !== undefined && !semeadas.semeadas.includes("tasks")) {
      yield* retomarRotinas;
      semeadas = yield* comContexto(lerSemeadas);
      emEspera = (yield* comContexto(listarRotinas)).some(
        (rotina) => tipoQueEsperaTarefas(rotina) !== undefined,
      );
    }
    const feitas = [...semeadas.semeadas];
    const faltam = (Object.keys(PRESETS) as Array<JocaRoutinePreset>).filter(
      (preset) =>
        !semeadas.semeadas.includes(preset) &&
        (preset !== "tasks" || (servico !== undefined && !emEspera)),
    );
    if (faltam.length === 0) return;
    const comoChat = yield* comoOChat(dono, null);
    const temEmail = (yield* comContexto(presencas)).email;
    for (const preset of faltam) {
      // JOCA: LIMPO — every made routine is born off, the email one too even with its credential.
      const { semCredencial } = PRESETS[preset];
      const draft =
        preset === "tasks" && servico !== undefined
          ? presetDasTarefas(servico.nome)
          : PRESETS[preset].draft;
      const bloqueada = preset === "email" ? !temEmail : semCredencial;
      const { task } = yield* scheduledTasks
        .upsert(rascunhoParaTarefa(draft, { projectId, ...comoChat, assistantId, enabled: false }))
        .pipe(Effect.mapError(() => erro("io", `Could not create the ${preset} routine.`)));
      yield* comContexto(
        gravarRotina(
          novaRotina(
            task.id,
            draft,
            preset,
            yield* agoraIso,
            bloqueada ? "missing-credential" : null,
          ),
        ),
      ).pipe(Effect.tapError(() => scheduledTasks.delete({ id: task.id }).pipe(Effect.ignore)));
      feitas.push(preset);
      yield* comContexto(gravarSemeadas({ ...semeadas, semeadas: feitas }));
    }
  }, cadeadoDeSemear.withPermits(1));

  const credenciais = comContexto(presencas);

  const listar: JocaRotinas["Service"]["listar"] = Effect.gen(function* () {
    const settings = yield* settingsService.getSettings.pipe(
      Effect.mapError(() => erro("io", "Could not read the settings.")),
    );
    const projeto = yield* idDoJoca;
    // JOCA: MOVEL-JOCA — numa máquina que não é a do cofre não se semeiam rotinas.
    const importado = Option.isSome(projeto) ? yield* donoOuNada(undefined) : null;
    if (importado !== null && !(yield* comContexto(jocaViveNoutraMaquina))) {
      yield* semear(importado).pipe(
        Effect.catch((cause) => Effect.logWarning("JOCA could not seed its routines", { cause })),
      );
    }
    // Files first: a routine is written only after its task exists, so it is in the list below.
    const rotinas = yield* comContexto(listarRotinas);
    const { tasks } = yield* tarefas;
    const ids = new Set(tasks.map((task) => task.id));
    for (const rotina of rotinas) {
      if (!ids.has(rotina.id)) yield* comContexto(apagarRotina(rotina.id));
    }
    const porId = new Map(rotinas.map((rotina) => [rotina.id, rotina] as const));
    const missed = yield* scheduledTasks
      .missedRuns()
      .pipe(Effect.mapError(() => erro("io", "Could not read the missed routines.")));
    const presentes = yield* credenciais;
    const chosen = settings.jocaDecisionProvider;
    const efetivo = Option.isSome(modelo) ? yield* modelo.value.efetivo : null;
    const effective =
      efetivo === null
        ? chosen === "plan" || presentes[chosen]
          ? chosen
          : "plan"
        : efetivo === "plano"
          ? "plan"
          : efetivo;
    return {
      routines: tasks.flatMap((task) => {
        const rotina =
          porId.get(task.id) ?? (task.assistantId === undefined ? undefined : semFicheiro(task));
        if (rotina === undefined) return [];
        return [resumo(task, rotina)];
      }),
      missed,
      decision: { chosen, effective },
      credentials: { ...presentes },
      push: { devices: yield* avisos.contarAparelhos },
      timeZone: JocaAvisos.fusoDoServidor(),
      // JOCA: ROT-TAREFAS
      reportToJoca: (yield* comContexto(lerRelatoriosAoJoca)).filter((id) => ids.has(id)),
      // JOCA: TAREFAS
      ...(ligacaoVisivel() === undefined ? {} : { tasksService: { name: ligacaoVisivel()!.nome } }),
    } satisfies JocaRoutinesSnapshot;
  }).pipe(Effect.withSpan("JocaRotinas.listar"));

  const rascunhoAtual: JocaRotinas["Service"]["rascunhoAtual"] = Effect.fn(
    "JocaRotinas.rascunhoAtual",
  )(function* (id) {
    const task = (yield* tarefas).tasks.find((item) => item.id === id);
    const rotina = Option.orElse(yield* comContexto(lerRotina(id)), () =>
      task?.assistantId === undefined ? Option.none() : Option.some(semFicheiro(task)),
    );
    if (task === undefined || Option.isNone(rotina)) {
      return yield* erro("not-found", `Routine ${id} does not exist.`);
    }
    if (task.schedule.type === "webhook") {
      return yield* erro("invalid", "A webhook task is not a JOCA routine.");
    }
    return {
      name: task.title,
      instructions: task.prompt,
      // Read back as it runs: left out, it would be taken for an hour on the person's clock.
      schedule:
        task.schedule.type === "fixed_time"
          ? { ...task.schedule, timeZone: task.schedule.timeZone ?? JocaAvisos.fusoDoServidor() }
          : task.schedule,
      // JOCA: TAREFAS
      ...(rotina.value.check.kind === "unconnected"
        ? { check: { kind: "always" }, porLigar: true }
        : { check: rotina.value.check }),
      ...(rotina.value.stopWhen === null ? {} : { stopWhen: rotina.value.stopWhen }),
      maxPerHour: rotina.value.maxPerHour,
      // JOCA: JOCA-V2
      delivery: entregaDaRotina(rotina.value),
      ...(task.delivery === undefined ? {} : { run: task.delivery }),
    } as JocaRoutineDraft & { readonly porLigar?: true };
  });

  const comHora = Effect.fnUntraced(function* (draft: JocaRoutineDraft) {
    const schedule = comHoraCerta(draft.schedule, (yield* fuso).zona);
    if (Option.isSome(schedule)) return { ...draft, schedule: schedule.value };
    return yield* erro(
      "invalid",
      draft.schedule.type === "once"
        ? "`runAt` is not a date and time, such as 2027-07-01T09:00."
        : "`timeZone` is not a time zone, such as America/New_York.",
    );
  });

  const propor: JocaRotinas["Service"]["propor"] = Effect.fn("JocaRotinas.propor")(function* ({
    proposal: pedida,
    assistantId,
  }) {
    const nome = (pedida.draft ?? pedida.before)?.name;
    if (nome === undefined) return yield* erro("invalid", "A proposal needs a routine.");
    const proposal: JocaRoutineProposal =
      pedida.draft === null ? pedida : { ...pedida, draft: yield* comHora(pedida.draft) };
    const dono = yield* donoOuNada(assistantId);
    const atual =
      proposal.routineId === null
        ? undefined
        : (yield* tarefas).tasks.find((task) => task.id === proposal.routineId);
    const corre = atual ?? (dono === null ? null : yield* comoOChat(dono, proposal.threadId));
    // A message is said in the assistant's permanent chat, in the mode of that chat.
    const naConversa = dono?.chat != null && (pedida.draft?.run ?? atual?.delivery) === "message";
    const modo = naConversa ? (yield* comoOChat(dono, null)).runtimeMode : corre?.runtimeMode;
    const lingua = yield* settingsService.getSettings.pipe(
      Effect.map(linguaDaPessoa),
      Effect.orElseSucceed(() => "pt" as const),
    );
    const agora = yield* DateTime.now;
    const aviso = yield* avisos.criar({
      kind: "needsYou",
      title: TITULOS[proposal.operation](nome),
      body: corpoDaProposta(
        proposal,
        yield* fuso,
        corre === null || modo === undefined || proposal.operation === "delete"
          ? null
          : {
              modelo: corre.modelSelection.model,
              ligada: proposal.enabled ?? atual?.enabled ?? true,
              modo,
              lingua,
            },
      ),
      urgent: false,
      source: {
        type: "proposal",
        routineName: nome,
        ...(proposal.routineId === null ? {} : { routineId: proposal.routineId }),
      },
      action: { type: "proposal", proposal },
      expiresAt: DateTime.formatIso(DateTime.addDuration(agora, JOCA_NOTICE_EXPIRY_MS)),
      ...(dono === null ? {} : { projectId: dono.projectId }),
      ...(dono?.assistantId == null ? {} : { assistantId: dono.assistantId }),
    });
    return { noticeId: aviso.id };
  });

  const guardarNova = Effect.fn("JocaRotinas.guardarNova")(function* (
    dono: Dono,
    draft: JocaRoutineDraft,
    threadId: ThreadId | null,
    /** What it comes from: the same one again changes the routine already made. */
    origem?: CommandId,
  ) {
    const { task } = yield* scheduledTasks
      .upsert({
        ...rascunhoParaTarefa(
          { ...draft, schedule: semFusoDaqui(draft.schedule) },
          {
            projectId: dono.projectId,
            ...(yield* comoOChat(dono, threadId)),
            assistantId: dono.assistantId ?? undefined,
          },
        ),
        ...(origem === undefined ? {} : { commandId: origem }),
      })
      .pipe(Effect.mapError((error) => erro("invalid", error.message)));
    yield* comContexto(gravarRotina(novaRotina(task.id, draft, null, yield* agoraIso))).pipe(
      Effect.tapError(() => scheduledTasks.delete({ id: task.id }).pipe(Effect.ignore)),
    );
    return task;
  });

  const criarAlarme: JocaRotinas["Service"]["criarAlarme"] = Effect.fn("JocaRotinas.criarAlarme")(
    function* ({ draft, assistantId, threadId }) {
      if (draft.schedule.type !== "once") return yield* erro("invalid", "An alarm runs once.");
      const dono = yield* donoOuNada(assistantId);
      if (dono === null) return yield* erro("unavailable", "There is no assistant here yet.");
      const task = yield* guardarNova(dono, yield* comHora(draft), threadId);
      const runAt = task.schedule.type === "once" ? task.schedule.runAt : draft.schedule.runAt;
      return { id: task.id, runAt, rings: horaGravada(runAt, yield* fuso) };
    },
  );

  const aplicarProposta = Effect.fn("JocaRotinas.aplicarProposta")(function* (
    proposal: JocaRoutineProposal,
    assistantId: AssistantId | undefined,
    /** An answer that reaches here twice, after a crash, must not leave two routines. */
    noticeId?: string,
  ) {
    const dono = yield* donoOuNada(assistantId);
    if (dono === null) return yield* erro("unavailable", "JOCA is not set up on this server.");
    const falhou = () => erro("io", "Could not save the routine.");
    if (proposal.operation === "delete") {
      if (proposal.routineId === null) return yield* erro("invalid", "Nothing to delete.");
      yield* scheduledTasks.delete({ id: proposal.routineId }).pipe(Effect.mapError(falhou));
      yield* comContexto(apagarRotina(proposal.routineId));
      return proposal.routineId;
    }
    if (proposal.draft === null) return yield* erro("invalid", "The proposal has no routine.");
    const draft = yield* comHora(proposal.draft);
    if (proposal.operation === "update") {
      const { routineId } = proposal;
      if (routineId === null) return yield* erro("invalid", "Nothing to change.");
      const agora = yield* agoraIso;
      const atual = (yield* tarefas).tasks.find((item) => item.id === routineId);
      if (atual === undefined) {
        return yield* erro("not-found", `Routine ${routineId} does not exist.`);
      }
      const anterior = yield* comContexto(lerRotina(routineId));
      const tinhaFuso =
        atual.schedule.type === "fixed_time" && atual.schedule.timeZone !== undefined;
      const schedule = tinhaFuso ? draft.schedule : semFusoDaqui(draft.schedule);
      yield* scheduledTasks
        .upsert(
          rascunhoParaTarefa(
            { ...draft, schedule },
            {
              projectId: atual.projectId,
              modelSelection: atual.modelSelection,
              runtimeMode: atual.runtimeMode,
              enabled: proposal.enabled ?? atual.enabled,
              workspaceStrategy: atual.workspaceStrategy,
              interactionMode: atual.interactionMode,
              id: routineId,
              assistantId: dono.assistantId ?? undefined,
            },
          ),
        )
        .pipe(Effect.mapError(falhou));
      const manterEstado =
        Option.isSome(anterior) && mesmaVerificacao(anterior.value.check, draft.check);
      yield* comContexto(
        gravarRotina({
          ...novaRotina(
            routineId,
            draft,
            Option.isSome(anterior) ? anterior.value.preset : null,
            agora,
          ),
          ...(manterEstado && Option.isSome(anterior)
            ? {
                estado: anterior.value.estado,
                entregues: anterior.value.entregues,
                bloqueio: anterior.value.bloqueio,
              }
            : {}),
          ...(Option.isSome(anterior)
            ? {
                ultimo: anterior.value.ultimo,
                disparos: anterior.value.disparos,
                totalDisparos: anterior.value.totalDisparos,
                parada:
                  anterior.value.parada &&
                  mesmaParagem(anterior.value.stopWhen, draft.stopWhen ?? null),
              }
            : {}),
          // JOCA: JOCA-V2 — an update that does not say keeps where the news went.
          delivery:
            draft.delivery ?? (Option.isSome(anterior) ? anterior.value.delivery : undefined),
        }),
      );
      return routineId;
    }
    const nova = yield* guardarNova(
      dono,
      draft,
      proposal.threadId,
      noticeId === undefined ? undefined : CommandId.make(`joca-aviso:${noticeId}`),
    );
    return nova.id;
  });

  const aplicar: JocaRotinas["Service"]["aplicar"] = Effect.fn("JocaRotinas.aplicar")(
    ({ proposal, assistantId }) => aplicarProposta(proposal, assistantId),
  );

  const pedidoPendente = Effect.fn("JocaRotinas.pedidoPendente")(function* (
    threadId: ThreadId,
    requestId: string,
  ) {
    const records = yield* threads
      .getThreadRecords(threadId, ["runtimeRequests"], { runtimeRequestStatuses: ["pending"] })
      .pipe(Effect.mapError(() => erro("io", "Could not read the thread.")));
    return records.runtimeRequests.some(
      (request) => request.id === requestId && request.status === "pending",
    );
  });

  // Two devices can answer at once: the second waits, then finds the notice already decided. One lock
  // per notice, so a slow answer («Correr agora» checks its routine first) holds back no other one.
  const porAviso = yield* KeyedLock.make<string>();
  const inteiros = yield* abrirInteiros;

  const decidirAviso: JocaRotinas["Service"]["decidirAviso"] = Effect.fn(
    "JocaRotinas.decidirAviso",
  )(
    function* (input, aparelho) {
      const aviso = yield* avisos.obter(input.id);
      const agora = yield* DateTime.now;
      if (aviso.status !== "open") {
        return yield* erro("conflict", "Este pedido já foi respondido.");
      }
      if (expirou(aviso, DateTime.toEpochMillis(agora))) {
        return yield* erro("conflict", "Este pedido expirou.");
      }
      if (input.seen !== pedidoDoAviso(aviso)) {
        return yield* erro(
          "conflict",
          "This notice now asks for something else. Nothing was approved or declined; read it again.",
        );
      }
      const aprovar = input.decision === "approve";
      const action = aviso.action;
      if (action === undefined) return yield* erro("invalid", "This notice has nothing to decide.");
      // Refused here too, wherever the answer comes from: a notification, a link or an old client.
      if (aprovar && semOPedidoInteiro(aviso)) {
        return yield* erro(
          "invalid",
          "This notice does not show the whole request. Nothing was approved: read it in the chat, or ask for it again.",
        );
      }
      if (
        aprovar &&
        aviso.hidden !== undefined &&
        !(
          "requestId" in action &&
          (yield* inteiros.provado(action.requestId, aparelho, input.proof))
        )
      ) {
        const lingua = yield* settingsService.getSettings.pipe(
          Effect.map(linguaDaPessoa),
          Effect.orElseSucceed(() => "en" as const),
        );
        return yield* erro("invalid", semProvaDeLeitura(lingua));
      }
      if (aprovar && pedeConfirmacao(aviso) && input.confirmed !== true) {
        return yield* erro(
          "invalid",
          "Paying, buying and deleting are confirmed on the notice card in the app. Nothing was approved.",
        );
      }
      const fechar = (status: JocaNotice["status"]) =>
        avisos
          .atualizar(aviso.id, (atual) => ({ ...atual, status }))
          .pipe(
            Effect.tap(() =>
              registo.registar({
                origin: { type: "owner" },
                kind: "notice",
                action: aviso.title,
                actionKind: action.type === "rule" ? action.actionKind : null,
                result: status === "approved" || status === "declined" ? status : "ok",
                ...(aviso.target === undefined ? {} : { threadId: aviso.target.threadId }),
              }),
            ),
          );
      switch (action.type) {
        case "question":
          return yield* fechar("seen");
        case "rule":
          yield* regras
            .decidirPedido({ requestId: action.requestId, decision: input.decision })
            .pipe(
              // Answered before and left open: the card goes, and the person is told why.
              Effect.tapError((error) =>
                error.reason === "conflict" ? fechar("seen") : Effect.void,
              ),
              Effect.mapError((error) => erro(error.reason, error.detail)),
            );
          return yield* fechar(aprovar ? "approved" : "declined");
        case "spendLimit":
          return yield* erro("invalid", "This notice has nothing to decide.");
        case "vaultWait":
          // Only the vault's machine answering resumes the chat (`cofre/espera.ts`).
          if (aprovar) return yield* erro("invalid", "This chat goes on by itself.");
          return yield* fechar("declined");
        case "permission":
          // Asked before 1.1.4. Nothing waits for the answer any more.
          yield* fechar("expired");
          return yield* erro("conflict", "The request is no longer waiting.");
        case "longRun":
        case "missed": {
          const decidir = decisorDe(action.type);
          if (decidir === undefined) {
            return yield* erro("invalid", "This version cannot decide this notice.");
          }
          yield* decidir({ aviso, decision: input.decision });
          const depois = yield* avisos.obter(aviso.id);
          if (depois.status !== "open") return depois;
          return yield* fechar(aprovar ? "approved" : "declined");
        }
        case "payment":
        case "approver":
          return yield* erro(
            "invalid",
            "Decide payments and devices with joca.paymentDecide / joca.approverDecide.",
          );
        case "approval": {
          if (!(yield* pedidoPendente(action.threadId, action.requestId))) {
            yield* fechar("expired");
            return yield* erro("conflict", "The request is no longer waiting.");
          }
          // The only place JOCA accepts a provider's request: the owner pressed Approve.
          const resposta = aprovar
            ? { decision: "accept" as const }
            : { decision: "decline" as const, feedback: "O dono recusou." };
          yield* threads
            .dispatch({
              type: "runtime-request.respond",
              commandId: yield* novoComando,
              threadId: action.threadId,
              requestId: action.requestId,
              ...resposta,
            })
            .pipe(Effect.mapError(() => erro("io", "Could not answer the request.")));
          return yield* fechar(aprovar ? "approved" : "declined");
        }
        case "proposal":
          // From `suspender`: nothing about it changes, it only goes on again.
          if (aprovar && aviso.source.type === "routine" && action.proposal.routineId !== null) {
            yield* aceitarParagem(sql, action.proposal.routineId).pipe(
              Effect.mapError(() => erro("io", "Could not save the answer.")),
            );
            yield* scheduledTasks
              .setEnabled({ id: action.proposal.routineId, enabled: true })
              .pipe(Effect.mapError(() => erro("io", "Could not turn the routine on.")));
          } else if (aprovar) {
            yield* aplicarProposta(action.proposal, aviso.assistantId, aviso.id);
          }
          return yield* fechar(aprovar ? "approved" : "declined");
      }
    }, // A client that goes away must not leave an action done and its notice still asking.
    Effect.uninterruptible,
    (effect, input) => porAviso.withLock(input.id, effect),
  );

  const votar: JocaRotinas["Service"]["votar"] = Effect.fn("JocaRotinas.votar")(function* (input) {
    const aviso = yield* avisos.obter(input.id);
    const ponto = aviso.points?.find((item) => item.id === input.pointId);
    if (ponto === undefined) return yield* erro("not-found", "This point does not exist.");
    const preferencias = yield* comContexto(lerPreferencias);
    const votos = juntarVoto(preferencias.votos, {
      categoria: ponto.category,
      texto: ponto.text,
      voto: input.vote,
      em: yield* agoraIso,
    });
    const entrada = entradaDePreferencias(votos);
    const snapshot = yield* memoria.ler.pipe(
      Effect.mapError(() => erro("io", "Could not read JOCA's memory.")),
    );
    const atual = snapshot.files
      .find((file) => file.target === "owner")
      ?.entries.find((entry) => entry.text.startsWith(PREFIXO_PREFERENCIAS))?.text;
    const operacao =
      atual === undefined
        ? entrada === ""
          ? null
          : { action: "add" as const, content: entrada }
        : entrada === ""
          ? { action: "remove" as const, oldText: atual }
          : { action: "patch" as const, oldText: atual, content: entrada };
    if (operacao !== null) {
      yield* memoria
        .aplicar({ target: "owner", operations: [operacao], origem: "owner" })
        .pipe(
          Effect.mapError((error) =>
            erro(
              "invalid",
              error.reason === "full"
                ? "JOCA's memory is full: free some space in Joca Studio and vote again."
                : "Could not save this preference in JOCA's memory.",
            ),
          ),
        );
    }
    yield* comContexto(gravarPreferencias({ versao: 1, votos }));
    return yield* avisos.atualizar(aviso.id, (atualAviso) => ({
      ...atualAviso,
      points: (atualAviso.points ?? []).map((item) =>
        item.id === input.pointId ? { ...item, vote: input.vote } : item,
      ),
    }));
  });

  /** The made email routine waits off until its credential exists; turn it on now. */
  const ligarEmail = Effect.gen(function* () {
    const rotinas = yield* comContexto(listarRotinas);
    const email = rotinas.find(
      (rotina) => rotina.preset === "email" && rotina.bloqueio === "missing-credential",
    );
    if (email === undefined) return;
    const task = (yield* tarefas).tasks.find((item) => item.id === email.id);
    if (task !== undefined && !task.enabled) {
      yield* scheduledTasks
        .setEnabled({ id: task.id, enabled: true })
        .pipe(Effect.mapError(() => erro("io", "Could not turn the email routine on.")));
    }
    yield* comContexto(mudarRotina(email.id, (rotina) => ({ ...rotina, bloqueio: null })));
  }).pipe(Effect.withSpan("JocaRotinas.ligarEmail"));

  const guardarCredencialDeRef: JocaRotinas["Service"]["guardarCredencialDeRef"] = Effect.fn(
    "JocaRotinas.guardarCredencialDeRef",
  )(function* (input) {
    const dono = yield* donoOuNada(input.assistantId);
    if (dono === null) return yield* erro("unavailable", "There is no assistant here yet.");
    const { projectId } = dono;
    const valor = yield* secretRequests
      .consume({ ref: input.secretRef, projectId })
      .pipe(Effect.mapError((error) => erro("invalid", error.message)));
    yield* comContexto(guardarCredencial(input.name, valor, { user: input.user }));
    if (input.name === "email") yield* ligarEmail;
    return { saved: input.name };
  });

  // JOCA: JOCA-V2
  const naoExiste = (id: ScheduledTaskId) => erro("not-found", `Routine ${id} does not exist.`);

  /** An assistant's routine made outside this service has no file until something needs one. */
  const garantirFicheiro = Effect.fnUntraced(function* (id: ScheduledTaskId) {
    if (Option.isSome(yield* comContexto(lerRotina(id)))) return;
    const task = (yield* tarefas).tasks.find((item) => item.id === id);
    if (task?.assistantId !== undefined) yield* comContexto(gravarRotina(semFicheiro(task)));
  });

  /** Stays open for as long as the routine is off: it has the only button that turns it on. */
  const avisarParagem = Effect.fnUntraced(function* (task: ScheduledTask, motivo: string) {
    const lingua = yield* settingsService.getSettings.pipe(
      Effect.map(linguaDaPessoa),
      Effect.orElseSucceed(() => "pt" as const),
    );
    return yield* avisos.criar({
      chave: chaveDaParagem(task.id),
      kind: "needsYou",
      action: {
        type: "proposal",
        // No draft: nothing about it changes, and any scheduled task can be stopped.
        proposal: {
          operation: "update",
          routineId: task.id,
          draft: null,
          before: null,
          threadId: null,
        },
      },
      title: tituloDaParagem(lingua, task.title.slice(0, 70)),
      body: motivo,
      urgent: false,
      source: { type: "routine", routineId: task.id, routineName: task.title },
      projectId: task.projectId,
      ...(task.assistantId === undefined ? {} : { assistantId: task.assistantId }),
    });
  });

  const suspender: JocaRotinas["Service"]["suspender"] = Effect.fn("JocaRotinas.suspender")(
    function* ({ id, motivo, parar }) {
      const task = (yield* tarefas).tasks.find((item) => item.id === id);
      if (task === undefined) return yield* naoExiste(id);
      // Off already, it can still have a run made by hand to stop and to tell about.
      if (!task.enabled && parar === undefined) return;
      if (task.enabled) {
        yield* scheduledTasks
          .setEnabled({ id, enabled: false })
          .pipe(Effect.mapError(() => erro("io", "Could not turn the routine off.")));
      }
      const parado = parar === undefined ? "" : yield* parar;
      yield* Effect.gen(function* () {
        // It was turned on without answering the last notice: this one takes its place.
        const chave = chaveDaParagem(id);
        if ((yield* avisos.todos).some((item) => item.id === chave && item.status === "open")) {
          yield* avisos.atualizar(chave, (atual) => ({ ...atual, status: "seen" }));
        }
        yield* avisarParagem(task, parado === "" ? motivo : `${motivo} ${parado}`);
      }).pipe(
        // Never off without a word: it goes on again, and the next check stops it with a notice.
        Effect.tapError(() =>
          task.enabled
            ? scheduledTasks.setEnabled({ id, enabled: true }).pipe(Effect.ignore)
            : Effect.void,
        ),
      );
      const em = yield* agoraIso;
      yield* garantirFicheiro(id).pipe(
        Effect.andThen(
          comContexto(
            mudarRotina(id, (rotina) => ({
              ...rotina,
              ultimo: { em, camada: "check", resumo: limparSegredos(motivo).slice(0, 300) },
            })),
          ),
        ),
        Effect.catch((cause) =>
          Effect.logWarning("Could not write why a routine stopped", { id, cause }),
        ),
      );
    },
  );

  const pedirParaLigar: JocaRotinas["Service"]["pedirParaLigar"] = Effect.fn(
    "JocaRotinas.pedirParaLigar",
  )(function* (id) {
    const task = (yield* tarefas).tasks.find((item) => item.id === id);
    if (task === undefined) return yield* naoExiste(id);
    if (task.enabled) return null;
    const paragem = yield* paragemPorResponder(sql, id).pipe(
      Effect.mapError(() => erro("io", "Could not read why the routine stopped.")),
    );
    if (paragem === null) return null;
    const lingua = yield* settingsService.getSettings.pipe(
      Effect.map(linguaDaPessoa),
      Effect.orElseSucceed(() => "pt" as const),
    );
    const aviso = yield* avisarParagem(task, motivoDaParagem(lingua, paragem));
    return { noticeId: aviso.id };
  });

  const avisarParagensEmFalta: JocaRotinas["Service"]["avisarParagensEmFalta"] = Effect.gen(
    function* () {
      // A notice closed before this has left the list, so not finding it would say nothing.
      const desde = DateTime.formatIso(
        DateTime.subtractDuration(yield* DateTime.now, `${DIAS_DOS_FECHADOS} days`),
      );
      const feitos = yield* avisos.todos;
      for (const task of (yield* tarefas).tasks) {
        if (task.enabled) continue;
        const paragem = yield* paragemPorResponder(sql, task.id).pipe(
          Effect.mapError(() => erro("io", "Could not read why the routine stopped.")),
        );
        if (paragem === null || paragem.suspendedAt < desde) continue;
        const chave = chaveDaParagem(task.id);
        if (feitos.some((a) => a.id === chave && a.createdAt >= paragem.suspendedAt)) continue;
        yield* pedirParaLigar(task.id);
      }
    },
  ).pipe(Effect.withSpan("JocaRotinas.avisarParagensEmFalta"));

  // JOCA: JOCA-V2
  const mudarEntrega: JocaRotinas["Service"]["mudarEntrega"] = Effect.fn(
    "JocaRotinas.mudarEntrega",
  )(function* (id, delivery) {
    yield* garantirFicheiro(id);
    const mudada = yield* comContexto(mudarRotina(id, (rotina) => ({ ...rotina, delivery })));
    if (Option.isNone(mudada)) return yield* naoExiste(id);
    return yield* listar;
  });

  // JOCA: JOCA-V2 — only JOCA's routines, never another scheduled task.
  const ligar: JocaRotinas["Service"]["ligar"] = Effect.fn("JocaRotinas.ligar")(
    function* (id, enabled) {
      const task = (yield* tarefas).tasks.find((item) => item.id === id);
      if (task?.assistantId === undefined && Option.isNone(yield* comContexto(lerRotina(id)))) {
        return yield* naoExiste(id);
      }
      yield* scheduledTasks
        .setEnabled({ id, enabled })
        .pipe(Effect.mapError(() => erro("io", "Could not save the change.")));
      return yield* listar;
    },
  );

  // JOCA: ROT-TAREFAS
  const mudarRelatorio: JocaRotinas["Service"]["mudarRelatorioAoJoca"] = Effect.fn(
    "JocaRotinas.mudarRelatorioAoJoca",
  )(function* (id, on) {
    const ids = new Set((yield* tarefas).tasks.map((task) => task.id));
    if (!ids.has(id)) return yield* erro("not-found", `Scheduled task ${id} does not exist.`);
    yield* comContexto(mudarRelatorioAoJoca(id, on, ids));
    return yield* listar;
  });

  // JOCA: ROT-TAREFAS
  const mudarVerificacao: JocaRotinas["Service"]["mudarVerificacao"] = Effect.fn(
    "JocaRotinas.mudarVerificacao",
  )(function* (id, config) {
    const task = (yield* tarefas).tasks.find((item) => item.id === id);
    if (task === undefined) return yield* erro("not-found", `Scheduled task ${id} does not exist.`);
    if (task.schedule.type === "webhook") {
      return yield* erro("invalid", "A webhook task runs on each delivery; it can't have a check.");
    }
    const projeto = yield* idDoJoca;
    const doJoca =
      task.assistantId !== undefined ||
      (Option.isSome(projeto) && task.projectId === projeto.value);
    const anterior = Option.getOrUndefined(yield* comContexto(lerRotina(id)));
    // JOCA: TAREFAS — a check this version cannot show is only replaced by another, never by none.
    const porLigar = anterior?.check.kind === "unconnected" ? anterior.check : undefined;
    if (config === null && !doJoca) {
      if (porLigar === undefined) yield* comContexto(apagarRotina(id));
      return yield* listar;
    }
    const novo: JocaRoutineConfig = config ?? { check: { kind: "always" } };
    const pedida = novaRotina(id, novo, anterior?.preset ?? null, yield* agoraIso);
    const base =
      porLigar !== undefined && novo.check.kind === "always"
        ? { ...pedida, check: porLigar }
        : pedida;
    yield* comContexto(
      gravarRotina(
        anterior === undefined
          ? base
          : {
              ...base,
              // The same check keeps what it already saw, so nothing comes twice.
              ...(mesmaVerificacao(anterior.check, base.check)
                ? {
                    estado: anterior.estado,
                    entregues: anterior.entregues,
                    bloqueio: anterior.bloqueio,
                    ultimo: anterior.ultimo,
                    // JOCA: TAREFAS
                    avisoSemLigacao: anterior.avisoSemLigacao,
                  }
                : {}),
              disparos: anterior.disparos,
              totalDisparos: anterior.totalDisparos,
              // A new end condition lets a stopped routine run again.
              parada: anterior.parada && mesmaParagem(anterior.stopWhen, base.stopWhen),
            },
      ),
    );
    return yield* listar;
  });

  return JocaRotinas.of({
    // JOCA: ROT-TAREFAS
    mudarVerificacao,
    // JOCA: ROT-TAREFAS
    mudarRelatorioAoJoca: mudarRelatorio,
    // JOCA: JOCA-V2
    mudarEntrega,
    // JOCA: JOCA-V2
    ligar,
    listar,
    rascunhoAtual,
    propor,
    aplicar,
    criarAlarme,
    suspender,
    pedirParaLigar,
    avisarParagensEmFalta,
    retomar,
    decidirAviso,
    votar,
    guardarCredencialDeRef,
    apagarCredencial: Effect.fn("JocaRotinas.apagarCredencial")(function* (name) {
      yield* comContexto(apagarCredencial(name));
      return yield* listar;
    }),
  });
});

export const layer = Layer.effect(JocaRotinas, make);
