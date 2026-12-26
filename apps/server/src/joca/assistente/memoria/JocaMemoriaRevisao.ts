// JOCA: MEM — revisão em segundo plano, fora do turno: quando um chat fica parado depois de um trabalho, ou a
// cada N mensagens da pessoa, um modelo barato procura factos. Só acrescenta; o resto, e tudo o que vem de bots e rotinas, espera pela pessoa.
// Também marca as compactações, para a memória voltar a ir depois delas.
import {
  CommandId,
  isCompactionCommandMessage,
  type JocaMemoryChange,
  type JocaMemoryReview,
  type JocaMemoryScope,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { jocaRequestWords } from "@t3tools/shared/jocaTradutor";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { isSlashCommandMessage } from "../../../orchestration-v2/ContextHandoffDelivery.ts";
import * as EventSink from "../../../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../../../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../../../serverActivation.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as TextGeneration from "../../../textGeneration/TextGeneration.ts";
import { definirAoRetomar, tudoParado } from "../../copias/espera.ts";
import { TarefaDeTexto } from "../../gasto/tarefa.ts";
import * as JocaMemoria from "./JocaMemoria.ts";
import type { Proposta } from "./pendentes.ts";
import {
  lerRespostaDaRevisao,
  linhaDasMudancas,
  podeRever,
  type MensagemParaRever,
  montarPedidoDeRevisao,
} from "./revisao.ts";

const TEMPO_LIMITE = "90 seconds";
/** A chat quiet for this long has finished what it was doing. */
const PARADO_MS = 10 * 60_000;
/** For what waited while the app was closed: the start has other work to do first. */
const DEPOIS_DE_ABRIR_MS = 60_000;

class RevisaoFalhou extends Schema.TaggedError<RevisaoFalhou>()("RevisaoFalhou", {
  detail: Schema.String,
}) {}

const doDono = (message: {
  readonly role: string;
  readonly createdBy: string;
  readonly text: string;
}) =>
  message.role === "user" &&
  message.createdBy === "user" &&
  !isSlashCommandMessage(message) &&
  !isCompactionCommandMessage({ role: "user", text: message.text });

/** Chats waiting to be quiet for long enough before `rever`; each new run starts the wait again. */
export const fazerEsperas = Effect.fnUntraced(function* (
  rever: (threadId: ThreadId) => Effect.Effect<void>,
) {
  const paradas = yield* FiberMap.make<ThreadId>();
  const esperar = (threadId: ThreadId, ms: number, onlyIfMissing: boolean) =>
    FiberMap.run(paradas, threadId, Effect.sleep(ms).pipe(Effect.andThen(rever(threadId))), {
      onlyIfMissing,
    });
  return {
    recomecar: (threadId: ThreadId) => esperar(threadId, PARADO_MS, false),
    parar: (threadId: ThreadId) => FiberMap.remove(paradas, threadId),
    /** After the app opens: one that ran since then already started its own wait. */
    retomar: Effect.fnUntraced(function* (chat: {
      readonly threadId: ThreadId;
      readonly tocadoEm: number;
    }) {
      const falta = chat.tocadoEm + PARADO_MS - (yield* Clock.currentTimeMillis);
      yield* esperar(chat.threadId, Math.max(falta, DEPOIS_DE_ABRIR_MS), true);
    }),
  };
});

export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const fileSystem = yield* FileSystem.FileSystem;
  const memoria = yield* JocaMemoria.JocaMemoria;
  const eventSink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);

  const falhou = (detail: string) => new RevisaoFalhou({ detail });
  const registar = (
    review: Omit<JocaMemoryReview, "at">,
    ambitos: ReadonlyArray<JocaMemoryScope>,
  ) =>
    DateTime.now.pipe(
      Effect.flatMap((now) =>
        memoria.registarRevisao({ ...review, at: DateTime.formatIso(now) }, ambitos),
      ),
    );

  /** One line in the chat, after the run whose messages were reviewed last. */
  const mostrarNoChat = Effect.fn("JocaMemoriaRevisao.mostrarNoChat")(
    function* (
      threadId: ThreadId,
      runId: RunId,
      signal: "joca-memory-review" | "joca-memory-saved",
      message: string,
      changes: ReadonlyArray<JocaMemoryChange>,
      waiting: ReadonlyArray<JocaMemoryScope> = [],
    ) {
      const { runs } = yield* projections.getThreadRecords(threadId, ["runs"]);
      const run = runs.find((candidate) => candidate.id === runId);
      if (run === undefined) return;
      const now = yield* DateTime.now;
      const commandId = CommandId.make(`command:${signal}:${runId}`);
      yield* eventSink.write({
        events: [
          {
            id: yield* ids.allocate.event({ threadId, commandId }),
            type: "turn-item.updated",
            threadId,
            runId,
            ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }),
            providerInstanceId: run.providerInstanceId,
            occurredAt: now,
            payload: {
              id: ids.derive.runSignalTurnItem({ runId, signal }),
              threadId,
              runId,
              nodeId: run.rootNodeId,
              providerThreadId: run.providerThreadId,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              // EventSink allocates the real position.
              ordinal: 0,
              status: "completed",
              title: "Memória",
              startedAt: now,
              completedAt: now,
              updatedAt: now,
              type: "system_notice",
              level: "info",
              message,
              ...(changes.length + waiting.length === 0
                ? {}
                : { jocaMemory: { changes, undone: false, waiting } }),
            },
          },
        ],
      });
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("The memory line was not shown in the chat", { threadId, cause }),
        ),
      ),
  );

  const rever = Effect.fn("JocaMemoriaRevisao.rever")(
    function* (
      threadId: ThreadId,
      runIds: ReadonlyArray<RunId>,
      { ambitos, soPropoe }: JocaMemoria.AmbitosDoFio,
    ) {
      const settings = yield* settingsService.getSettings.pipe(
        Effect.mapError(() => falhou("could not read the settings")),
      );
      const { messages } = yield* projections
        .getThreadRecords(threadId, ["messages"], { messageRunIds: runIds })
        .pipe(Effect.mapError(() => falhou("could not read the conversation")));
      const ordenadas = messages
        .filter(
          (message) => doDono(message) || (message.role === "assistant" && !message.streaming),
        )
        .toSorted(
          (a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt),
        );
      const mensagens: ReadonlyArray<MensagemParaRever> = ordenadas.map((message) => ({
        autor: message.role === "user" ? "owner" : "assistant",
        texto: jocaRequestWords(message.text),
      }));
      const memorias = yield* Effect.forEach(ambitos, (scope) =>
        memoria.lerAmbito(scope).pipe(
          Effect.map(({ files }) => ({
            tipo: scope.type,
            entradas: files.flatMap((file) => file.entries),
          })),
          Effect.mapError((error) => falhou(error.message)),
        ),
      );
      // Providers run in a working directory; the review must not read a checkout.
      const cwd = yield* fileSystem
        .makeTempDirectoryScoped({ prefix: "joca-memoria-" })
        .pipe(Effect.mapError(() => falhou("could not create a working directory")));
      const generated = yield* textGeneration
        .generateTranscriptionPostProcessing({
          cwd,
          prompt: montarPedidoDeRevisao({ mensagens, memorias }),
          modelSelection: settings.textGenerationModelSelection,
        })
        .pipe(
          Effect.provideService(TarefaDeTexto, { feature: "memory", threadId }),
          Effect.mapError((error) => falhou(error.detail)),
        );
      const resposta = lerRespostaDaRevisao(
        generated.transcription,
        mensagens
          .filter((mensagem) => mensagem.autor === "owner")
          .map((mensagem) => mensagem.texto),
        ambitos,
      );
      if (resposta._tag === "Invalid") return yield* falhou(resposta.detail);
      const propostas: Array<Proposta> = [...resposta.propor];
      for (const { scope, operacao, evidence } of resposta.adicionar) {
        if (soPropoe) {
          propostas.push({ ...operacao, scope, evidence, oldText: "", action: "add" });
          continue;
        }
        yield* memoria.aplicar({ scope, operations: [operacao], origem: "review", threadId }).pipe(
          Effect.catch((error) =>
            Effect.logWarning("JOCA memory review dropped a fact", {
              threadId,
              reason: error.reason,
            }),
          ),
        );
      }
      // The memory's page says which file is damaged; here there is nobody to tell.
      const queued = yield* memoria.proporPendentes(propostas).pipe(Effect.orElseSucceed(() => 0));
      const mudancas = yield* memoria.tirarGuardado(threadId);
      const linha = linhaDasMudancas(mudancas, queued);
      const aEspera =
        queued === 0
          ? []
          : ambitos.filter((ambito) =>
              propostas.some(({ scope }) => JSON.stringify(scope) === JSON.stringify(ambito)),
            );
      const ultimo = runIds.at(-1);
      if (linha !== "" && ultimo !== undefined) {
        yield* mostrarNoChat(threadId, ultimo, "joca-memory-review", linha, mudancas, aEspera);
      }
      const added = mudancas.reduce(
        (total, mudanca) => total + mudanca.added.length + (mudanca.edited?.length ?? 0),
        0,
      );
      yield* registar({ outcome: linha === "" ? "nothing" : "saved", added, queued }, ambitos);
    },
    Effect.timeoutOrElse({
      duration: TEMPO_LIMITE,
      orElse: () => Effect.fail(new RevisaoFalhou({ detail: "the model took too long" })),
    }),
    Effect.scoped,
    (effect, threadId, _runIds, { ambitos }) =>
      effect.pipe(
        Effect.catch((error) =>
          Effect.logWarning("JOCA memory review failed", { threadId, detail: error.detail }).pipe(
            Effect.andThen(
              registar({ outcome: "failed", added: 0, queued: 0, detail: error.detail }, ambitos),
            ),
          ),
        ),
      ),
  );

  const start = Effect.fn("JocaMemoriaRevisao.start")(function* () {
    // One review per chat at a time; the owner's runs keep counting until the next one.
    const revisoes = yield* FiberMap.make<ThreadId>();
    /** Null when this chat is not reviewed, also when the settings cannot be read. */
    const ondeRever = Effect.fnUntraced(
      function* (threadId: ThreadId) {
        const onde = yield* memoria.ambitosDoFio(threadId);
        if (onde === null) return null;
        return podeRever(onde.ambitos, yield* settingsService.getSettings) ? onde : null;
      },
      Effect.catch((cause) =>
        Effect.logWarning("JOCA memory review could not read the settings", { cause }).pipe(
          Effect.as(null),
        ),
      ),
    );
    const comecar = Effect.fnUntraced(function* (threadId: ThreadId) {
      if (yield* FiberMap.has(revisoes, threadId)) return;
      // After a restore the old machine may be reviewing the same chat: the runs stay counted.
      if (yield* tudoParado(sql)) return;
      const onde = yield* ondeRever(threadId);
      if (onde === null) return;
      const runIds = yield* memoria.tirarPorRever(threadId);
      if (runIds.length === 0) return;
      yield* FiberMap.run(revisoes, threadId, rever(threadId, runIds, onde), {
        onlyIfMissing: true,
      });
    });
    const esperas = yield* fazerEsperas((threadId) =>
      settingsService.getSettings.pipe(
        Effect.flatMap(({ jocaMemoryReviewEvery }) =>
          jocaMemoryReviewEvery > 0 ? comecar(threadId) : Effect.void,
        ),
        Effect.catch((cause) =>
          Effect.logWarning("JOCA memory review could not read the settings", { cause }),
        ),
      ),
    );
    const aoAcabarRun = Effect.fn("JocaMemoriaRevisao.count")(
      function* (threadId: ThreadId, runId: RunId) {
        yield* memoria.acertarSkills(threadId);
        // What the agent saved with its tool during this run.
        const mudancas = yield* memoria.tirarGuardado(threadId);
        if (mudancas.length > 0) {
          const linha = linhaDasMudancas(mudancas, 0);
          yield* mostrarNoChat(threadId, runId, "joca-memory-saved", linha, mudancas);
        }
        const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
          messageRunIds: [runId],
        });
        if (!messages.some(doDono) || (yield* ondeRever(threadId)) === null) return;
        const porRever = yield* memoria.contarMensagemDoDono(threadId, runId);
        const every = (yield* settingsService.getSettings).jocaMemoryReviewEvery;
        if (every <= 0) return;
        if (porRever.length < every) {
          yield* esperas.recomecar(threadId);
          return;
        }
        yield* esperas.parar(threadId);
        yield* comecar(threadId);
      },
      (effect, threadId) =>
        effect.pipe(
          Effect.catch((cause) =>
            Effect.logWarning("JOCA memory review was not counted", { threadId, cause }),
          ),
        ),
    );
    const retomarEsperas = memoria.chatsPorRever.pipe(
      Effect.flatMap(Effect.forEach(esperas.retomar, { discard: true })),
    );
    yield* definirAoRetomar(retomarEsperas);
    yield* forkParked(retomarEsperas);
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        event.type === "run.updated" && event.payload.status === "completed"
          ? aoAcabarRun(event.threadId, event.payload.id)
          : event.type === "turn-item.updated" && event.payload.type === "compaction"
            ? memoria.marcarCompactacao(event.threadId)
            : Effect.void,
      ),
    );
  });
  return { start };
});
