// JOCA: REG — o trabalhador do registo. Ouve o domínio fora do caminho da resposta e regista o que
// acaba nos fios do projeto do JOCA (comandos, ferramentas, ficheiros, pesquisas, segredos pedidos)
// e os turnos das rotinas. Cada fio é classificado uma vez; o pedido do dono lê-se uma vez por run.
// De hora a hora poda o registo e expira pedidos e pausas. Serve o painel e o «Parar».
import {
  type AssistantId,
  CommandId,
  type JocaActivitySnapshot,
  type JocaActivityStopInput,
  // JOCA: PROATIVIDADE
  type JocaWorkerDismissInput,
  type JocaLogOrigin,
  JocaRegError,
  type JocaRoutineSpendSnapshot,
  type JocaWorker,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ScheduledTaskService from "../../../scheduledTasks/ScheduledTaskService.ts";
import { forkParked } from "../../../serverActivation.ts";
import * as JocaAssistentes from "../../assistentes/JocaAssistentes.ts";
import { layer as layerJocaBotsRemotos } from "../../bots/remotos.ts";
import { tudoParado } from "../../copias/espera.ts";
import * as JocaPermissoes from "../../permissoes/JocaPermissoes.ts";
import * as JocaPermissoesMotor from "../../permissoes/JocaPermissoesMotor.ts";
import { JocaChefe, layer as layerJocaChefe } from "../chefe/JocaChefe.ts";
import * as JocaAvisos from "../rotinas/avisos/JocaAvisos.ts";
import * as JocaRotinas from "../rotinas/JocaRotinas.ts";
import { eFioRestritoDoJoca, idDoProjetoDoJoca } from "../rotinas/projeto.ts";
import * as JocaLimitesLayer from "./limites/JocaLimites.ts";
import { layer as layerJocaRegras } from "./regras/JocaRegras.ts";
import { hashDaAtividade, montarAtividade, origemDoFio } from "./registo/atividade.ts";
import { eTerminal, entradaDoItem, entradaDoTurno } from "./registo/captura.ts";
import { diaMenos } from "./registo/ficheiros.ts";
import { gastoPorRotina } from "./registo/gasto.ts";
import * as JocaRegistoLayer from "./registo/JocaRegisto.ts";
import { JocaLimites, JocaRegisto, JocaRegras } from "./tipos.ts";

const VARREDURA = Duration.hours(1);
const FOLGA_DO_PAINEL = Duration.seconds(1);
const RELOGIO_DO_PAINEL = Duration.seconds(15);
const MAX_FIOS = 2000;
const MAX_RUNS = 500;
const MAX_VISTOS = 5000;
const CAPTURADOS: ReadonlySet<string> = new Set([
  "command_execution",
  "dynamic_tool",
  "file_change",
  "web_search",
  "secret_request",
]);

/** The REG services, built once: the log, the rules (front 2) and the spending limits. */
export const layerServicos = JocaLimitesLayer.layer.pipe(
  Layer.provideMerge(layerJocaRegras),
  Layer.provideMerge(JocaPermissoes.layer),
  Layer.provideMerge(JocaRegistoLayer.layer),
  // JOCA: JOCA-CHEFE — JOCA's workers, for the panel, the watch and the chief's worker.
  Layer.provideMerge(layerJocaChefe.pipe(Layer.provide(layerJocaBotsRemotos))),
  Layer.provide(JocaAvisos.layer),
  Layer.provideMerge(JocaAssistentes.layer),
);

/**
 * The server's REG services for a WebSocket connection, so every connection shares one log writer
 * and one copy of the rules. Without them (a test server), the connection builds its own.
 */
export const servicosDaLigacao = Effect.gen(function* () {
  const registo = yield* Effect.serviceOption(JocaRegisto);
  const regras = yield* Effect.serviceOption(JocaRegras);
  const limites = yield* Effect.serviceOption(JocaLimites);
  const chefe = yield* Effect.serviceOption(JocaChefe);
  const permissoes = yield* Effect.serviceOption(JocaPermissoes.JocaPermissoes);
  const assistentes = yield* Effect.serviceOption(JocaAssistentes.JocaAssistentes);
  if (
    Option.isNone(registo) ||
    Option.isNone(regras) ||
    Option.isNone(limites) ||
    Option.isNone(chefe) ||
    Option.isNone(permissoes) ||
    Option.isNone(assistentes)
  ) {
    return layerServicos;
  }
  const partilhados: typeof layerServicos = Layer.mergeAll(
    Layer.succeed(JocaRegisto, registo.value),
    Layer.succeed(JocaRegras, regras.value),
    Layer.succeed(JocaLimites, limites.value),
    Layer.succeed(JocaChefe, chefe.value),
    Layer.succeed(JocaPermissoes.JocaPermissoes, permissoes.value),
    Layer.succeed(JocaAssistentes.JocaAssistentes, assistentes.value),
  );
  return partilhados;
});

interface OrigemNoRegisto {
  readonly origem: JocaLogOrigin;
  readonly assistantId?: AssistantId;
}

/** Remembers at most `maximo` keys; starts over when full (cheap and bounded). */
const limitado = <K, V>(maximo: number) => {
  const mapa = new Map<K, V>();
  return {
    get: (chave: K) => mapa.get(chave),
    has: (chave: K) => mapa.has(chave),
    set: (chave: K, valor: V) => {
      if (mapa.size >= maximo) mapa.clear();
      mapa.set(chave, valor);
    },
  };
};

const primeiraLinha = (texto: string) =>
  texto
    .split("\n")
    .map((linha) => linha.trim())
    .find((linha) => linha !== "")
    ?.slice(0, 120);

export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);
  const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;
  const registo = yield* JocaRegisto;
  const regras = yield* JocaRegras;
  const limites = yield* JocaLimites;
  const random = yield* SecureRandom.SecureRandom;
  const idDoJoca = yield* idDoProjetoDoJoca;
  const permissoes = yield* JocaPermissoes.JocaPermissoes;
  const assistentes = yield* JocaAssistentes.JocaAssistentes;
  const motorDasPermissoes = yield* JocaPermissoesMotor.make;
  const chefe = yield* Effect.serviceOption(JocaChefe);
  const trabalhadores = Option.isSome(chefe)
    ? chefe.value.paraAtividade
    : Effect.succeed<ReadonlyArray<JocaWorker>>([]);

  const origens = limitado<ThreadId, OrigemNoRegisto | null>(MAX_FIOS);
  const pedidos = limitado<RunId, string | null>(MAX_RUNS);
  const vistos = limitado<string, true>(MAX_VISTOS);

  const rotinasDoJoca = (projeto: ProjectId) =>
    scheduledTasks.list().pipe(
      Effect.map(({ tasks }) =>
        tasks
          .filter((task) => task.projectId === projeto)
          .map((task) => ({
            id: task.id,
            name: task.title,
            enabled: task.enabled,
            nextRunAt: task.nextRunAt,
            threadId: task.threadId,
          })),
      ),
    );

  /** Classified once per thread; a chat no assistant answers for is remembered as null. */
  const origemDe = Effect.fn("JocaRegMotor.origemDe")(
    function* (threadId: ThreadId) {
      if (origens.has(threadId)) return origens.get(threadId) ?? null;
      const autoridade = yield* assistentes.autoridadeDoFio(threadId);
      const shell = yield* threads.getThreadShell(threadId);
      if (shell === null) return null;
      const assistantId = autoridade.tipo === "assistente" ? autoridade.assistantId : null;
      const projeto = yield* idDoJoca;
      const doProjetoDoJoca = Option.isSome(projeto) && shell.projectId === projeto.value;
      if (!doProjetoDoJoca && assistantId === null) {
        origens.set(threadId, null);
        return null;
      }
      const eRotina = doProjetoDoJoca
        ? eFioRestritoDoJoca(shell, projeto.value)
        : autoridade.tipo === "assistente" && autoridade.papel === "routine";
      const rotinas = eRotina ? yield* rotinasDoJoca(shell.projectId) : [];
      const origem: JocaLogOrigin = doProjetoDoJoca
        ? origemDoFio(shell, projeto.value, rotinas)
        : eRotina
          ? {
              type: "routine",
              routineId: rotinas.find((rotina) => rotina.threadId === threadId)?.id ?? null,
              name: shell.title.slice(0, 80),
              threadId,
            }
          : { type: "chat", threadId, title: shell.title.slice(0, 120) };
      const doJoca: OrigemNoRegisto = {
        origem,
        ...(assistantId === null ? {} : { assistantId }),
      };
      origens.set(threadId, doJoca);
      return doJoca;
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("JOCA could not classify a thread for its log", {
            threadId,
            cause,
          }).pipe(Effect.as(null)),
        ),
      ),
  );

  /** The first line of the owner's message that started the run, read once per run. */
  const pedidoDoDono = Effect.fn("JocaRegMotor.pedidoDoDono")(
    function* (threadId: ThreadId, runId: RunId) {
      if (pedidos.has(runId)) return pedidos.get(runId) ?? null;
      const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
        messageRunIds: [runId],
        messageRoles: ["user"],
      });
      const primeira = messages
        .filter((message) => message.role === "user")
        .toSorted(
          (a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt),
        )
        .at(0);
      const pedido = primeira === undefined ? null : (primeiraLinha(primeira.text) ?? null);
      pedidos.set(runId, pedido);
      return pedido;
    },
    (effect) => effect.pipe(Effect.orElseSucceed(() => null)),
  );

  const comPedido = (origem: JocaLogOrigin, runId: RunId | null) =>
    origem.type !== "chat" || runId === null
      ? Effect.succeed(origem)
      : pedidoDoDono(origem.threadId, runId).pipe(
          Effect.map((pedido) => (pedido === null ? origem : { ...origem, request: pedido })),
        );

  const aoEvento = (event: OrchestrationV2DomainEvent): Effect.Effect<void> => {
    if (event.type === "turn-item.updated") {
      const item = event.payload;
      // Most events are streaming updates: they leave here, before any read.
      if (!CAPTURADOS.has(item.type) || !eTerminal(item.status) || vistos.has(item.id)) {
        return Effect.void;
      }
      return Effect.gen(function* () {
        const lida = yield* origemDe(item.threadId);
        if (lida === null) return;
        vistos.set(item.id, true);
        const { origem, ...assistente } = lida;
        const entrada = entradaDoItem(item, yield* comPedido(origem, item.runId));
        if (entrada !== null) yield* registo.registar({ ...entrada, ...assistente });
      });
    }
    if (event.type === "provider-turn.updated") {
      const turn = event.payload;
      if (turn.status !== "completed" || vistos.has(turn.id)) return Effect.void;
      return Effect.gen(function* () {
        const lida = yield* origemDe(event.threadId);
        if (lida?.origem.type !== "routine") return;
        vistos.set(turn.id, true);
        const { origem, ...assistente } = lida;
        const entrada = entradaDoTurno(turn, origem);
        if (entrada !== null) yield* registo.registar({ ...entrada, ...assistente });
      });
    }
    return Effect.void;
  };

  const varrer = Effect.gen(function* () {
    yield* registo.podar;
    yield* regras.varrer;
    yield* permissoes.varrer;
    yield* limites.varrer;
  }).pipe(Effect.catchCause((cause) => Effect.logWarning("JOCA log sweep failed", { cause })));

  const montar = Effect.gen(function* () {
    const recentes = yield* registo.recentes(30);
    const projeto = yield* idDoJoca;
    if (Option.isNone(projeto)) {
      return montarAtividade({
        recentes,
        shells: [],
        idDoJoca: null,
        rotinas: [],
        agora: DateTime.toDateUtc(yield* DateTime.now),
        parado: false,
        workers: yield* trabalhadores,
      });
    }
    const snapshot = yield* threads.getShellSnapshot({ projectId: projeto.value }).pipe(
      Effect.orElseSucceed(() => ({
        threads: [] as ReadonlyArray<OrchestrationV2ThreadShell>,
      })),
    );
    const rotinas = yield* rotinasDoJoca(projeto.value).pipe(Effect.orElseSucceed(() => []));
    return montarAtividade({
      recentes,
      shells: snapshot.threads,
      idDoJoca: projeto.value,
      rotinas,
      agora: DateTime.toDateUtc(yield* DateTime.now),
      parado: yield* tudoParado(sql),
      workers: yield* trabalhadores,
    });
  });

  /** The current panel first; then on log changes (1 s slack) and every 15 s, only when it changed. */
  const atividade = (): Stream.Stream<JocaActivitySnapshot> =>
    Stream.callback<JocaActivitySnapshot>(
      (caixa) =>
        Effect.gen(function* () {
          let ultimo = "";
          const emitir = montar.pipe(
            Effect.flatMap((snapshot) => {
              const hash = hashDaAtividade(snapshot);
              if (hash === ultimo) return Effect.void;
              ultimo = hash;
              return Queue.offer(caixa, snapshot).pipe(Effect.asVoid);
            }),
            Effect.catchCause((cause) =>
              Effect.logWarning("JOCA could not build the activity panel", { cause }),
            ),
          );
          yield* emitir;
          yield* Stream.merge(
            registo.mudancas.pipe(Stream.debounce(FOLGA_DO_PAINEL)),
            Stream.tick(RELOGIO_DO_PAINEL),
          ).pipe(
            Stream.runForEach(() => emitir),
            Effect.forkScoped,
          );
        }),
      { bufferSize: 1, strategy: "sliding" },
    );

  const naoEncontrado = (detail: string) => new JocaRegError({ reason: "not-found", detail });

  const parar = Effect.fn("JocaRegMotor.parar")(function* (input: JocaActivityStopInput) {
    const id = yield* random.uuidV4().pipe(Effect.orDie);
    if (input.type === "thread") {
      const projeto = yield* idDoJoca;
      const shell = yield* threads
        .getThreadShell(input.threadId)
        .pipe(Effect.mapError(() => naoEncontrado("Could not read the thread.")));
      if (shell === null || Option.isNone(projeto) || shell.projectId !== projeto.value) {
        return yield* naoEncontrado("This is not one of JOCA's threads.");
      }
      if (shell.activeRunId === null) return yield* naoEncontrado("Nothing is running here.");
      yield* threads
        .dispatch({
          type: "run.interrupt",
          commandId: CommandId.make(`joca-reg:parar:${id}`),
          threadId: input.threadId,
          runId: shell.activeRunId,
          holdQueue: true,
        })
        .pipe(
          Effect.mapError(
            // oxlint-disable-next-line t3code/require-error-cause -- JOCA: wire error with no cause field; the detail says what failed
            () => new JocaRegError({ reason: "io", detail: "Could not stop the thread." }),
          ),
        );
      yield* registo.registar({
        origin: { type: "owner" },
        kind: "stop",
        action: `parou «${shell.title}»`,
        actionKind: null,
        result: "ok",
        threadId: input.threadId,
      });
      return;
    }
    const { task } = yield* scheduledTasks
      .setEnabled({ id: input.routineId, enabled: false })
      .pipe(Effect.mapError(() => naoEncontrado("Could not stop the routine.")));
    yield* registo.registar({
      origin: { type: "owner" },
      kind: "stop",
      action: `desligou a rotina «${task.title}»`,
      actionKind: null,
      result: "ok",
    });
  });

  const start = Effect.fn("JocaRegMotor.start")(function* () {
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        aoEvento(event).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("JOCA could not log an event", { type: event.type, cause }),
          ),
        ),
      ),
    );
    yield* motorDasPermissoes.start();
    yield* forkParked(varrer.pipe(Effect.repeat(Schedule.spaced(VARREDURA))));
  });

  // JOCA: PROATIVIDADE — the owner dismisses a worker; the log entry refreshes the panel and pill.
  const dispensar = Effect.fn("JocaRegMotor.dispensar")(function* (input: JocaWorkerDismissInput) {
    if (Option.isNone(chefe)) return yield* naoEncontrado("JOCA's workers are unavailable.");
    const tirado = yield* chefe.value.dispensar(input);
    if (tirado === null) return yield* naoEncontrado("That worker is not on JOCA's list.");
    yield* registo.registar({
      origin: { type: "owner" },
      kind: "watch",
      action: `dispensou o trabalhador «${tirado.slice(0, 120)}»`,
      actionKind: null,
      result: "ok",
      threadId: input.threadId,
    });
  });

  return { start, aoEvento, varrer, atividade, parar, dispensar };
});

/** `joca.routineSpendRead`: the last 30 days of the log, per routine. */
export const lerGastoDasRotinas = Effect.fn("JocaRegMotor.lerGastoDasRotinas")(function* (
  registo: JocaRegisto["Service"],
  rotinas: JocaRotinas.JocaRotinas["Service"],
): Effect.fn.Return<JocaRoutineSpendSnapshot, JocaRegError> {
  const sinceDay = diaMenos(DateTime.formatIso(yield* DateTime.now).slice(0, 10), 30);
  const { routines } = yield* rotinas.listar.pipe(
    Effect.mapError(
      (error) =>
        new JocaRegError({
          reason: error.reason === "provider" ? "io" : error.reason,
          detail: error.detail,
        }),
    ),
  );
  return { sinceDay, routines: gastoPorRotina(yield* registo.desde(sinceDay), routines) };
});
