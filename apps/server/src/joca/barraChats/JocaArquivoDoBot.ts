// JOCA: BARRA-CHATS — o arquivo automático dos chats do bot. De 5 em 5 minutos (Lei 2), em cada
// máquina e só para os fios dela, arquiva com o `thread.archive` normal os chats do bot que acabaram
// bem há 24 h. Guarda em <stateDir>/joca-barra-chats/arquivo.json o que arquivou (fio, run e
// `archivedAt`): não repete a mesma execução e, ao mandar, só desarquiva o que foi ele a arquivar.
import {
  CommandId,
  eChatDoBot,
  isListedThreadLineage,
  type OrchestrationV2ThreadShell,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../../config.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../../serverActivation.ts";
import { deveArquivarSozinho } from "./arquivo.ts";
import {
  JOCA_BARRA_ARQUIVO,
  JOCA_BARRA_ARQUIVO_MAX,
  JOCA_BARRA_ARQUIVO_VARREDURA,
  JOCA_BARRA_DIR,
  JOCA_BARRA_PREFIXO,
} from "./tipos.ts";

const EntradaDoArquivo = Schema.Struct({
  threadId: Schema.String,
  runId: Schema.String,
  archivedAt: Schema.String,
  em: Schema.String,
});
type EntradaDoArquivo = typeof EntradaDoArquivo.Type;

const FicheiroDoArquivo = Schema.Struct({
  versao: Schema.Literal(1),
  arquivados: Schema.Array(EntradaDoArquivo),
});
type FicheiroDoArquivo = typeof FicheiroDoArquivo.Type;

const FicheiroJson = Schema.fromJsonString(FicheiroDoArquivo);
const decodeFicheiro = Schema.decodeEffect(FicheiroJson);
const encodeFicheiro = Schema.encodeEffect(FicheiroJson);
const VAZIO: FicheiroDoArquivo = { versao: 1, arquivados: [] };

export class JocaArquivoDoBot extends Context.Service<
  JocaArquivoDoBot,
  {
    /** One sweep. Never fails: each failure is logged with its thread. */
    readonly varrer: Effect.Effect<void>;
    /** Unarchives a thread we archived that is still archived since then. Never fails. */
    readonly desarquivarSeFoiSozinho: (threadId: ThreadId) => Effect.Effect<boolean>;
  }
>()("t3/joca/barraChats/JocaArquivoDoBot") {}

export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const threads = yield* ThreadManagementService;
  const pasta = path.join(config.stateDir, JOCA_BARRA_DIR);
  const caminho = path.join(pasta, JOCA_BARRA_ARQUIVO);
  // A thread's author never changes and an owner's message is never undone: once not a bot chat,
  // always not. Only ids the active index still lists are kept.
  const naoSaoDoBot = new Set<ThreadId>();
  const cadeado = yield* Semaphore.make(1);
  // Read once, then kept in step with each write: sends never touch the disk.
  const emMemoria = yield* Ref.make<FicheiroDoArquivo | null>(null);

  const lerDoDisco = fileSystem.readFileString(caminho).pipe(
    Effect.flatMap(decodeFicheiro),
    Effect.catchIf(
      (error) => error._tag === "PlatformError" && error.reason._tag === "NotFound",
      () => Effect.succeed(VAZIO),
    ),
    Effect.catch((cause) =>
      Effect.logWarning("JOCA's bot-chat archive list was unreadable; starting empty", {
        cause,
      }).pipe(Effect.as(VAZIO)),
    ),
  );

  const lerFicheiro = Effect.gen(function* () {
    const atual = yield* Ref.get(emMemoria);
    if (atual !== null) return atual;
    const lido = yield* lerDoDisco;
    yield* Ref.set(emMemoria, lido);
    return lido;
  });

  const gravar = (ficheiro: FicheiroDoArquivo) =>
    Ref.set(emMemoria, ficheiro).pipe(
      Effect.andThen(encodeFicheiro(ficheiro)),
      Effect.flatMap((texto) =>
        fileSystem
          .makeDirectory(pasta, { recursive: true, mode: 0o700 })
          .pipe(
            Effect.andThen(fileSystem.writeFileString(`${caminho}.tmp`, texto, { mode: 0o600 })),
            Effect.andThen(fileSystem.rename(`${caminho}.tmp`, caminho)),
          ),
      ),
      Effect.catch((cause) =>
        Effect.logWarning("JOCA could not save its bot-chat archive list", { cause }),
      ),
    );

  const lerShell = (threadId: ThreadId) =>
    threads
      .getThreadShell(threadId)
      .pipe(
        Effect.catch((cause) =>
          Effect.logWarning("JOCA could not read a bot chat", { threadId, cause }).pipe(
            Effect.as<OrchestrationV2ThreadShell | null>(null),
          ),
        ),
      );

  const arquivar = Effect.fn("JocaArquivoDoBot.arquivar")(function* (
    shell: OrchestrationV2ThreadShell,
    runId: string,
  ) {
    const arquivou = yield* threads
      .dispatch({
        type: "thread.archive",
        commandId: CommandId.make(`${JOCA_BARRA_PREFIXO}arquivo:${shell.id}:${runId}`),
        threadId: shell.id,
      })
      .pipe(
        Effect.as(true),
        Effect.catch((cause) =>
          Effect.logWarning("JOCA could not archive a finished bot chat", {
            threadId: shell.id,
            cause,
          }).pipe(Effect.as(false)),
        ),
      );
    if (!arquivou) return;
    const depois = yield* lerShell(shell.id);
    if (depois?.archivedAt == null) {
      yield* Effect.logWarning("JOCA archived a bot chat but could not read when", {
        threadId: shell.id,
      });
      return;
    }
    const entrada: EntradaDoArquivo = {
      threadId: shell.id,
      runId,
      archivedAt: DateTime.formatIso(depois.archivedAt),
      em: DateTime.formatIso(yield* DateTime.now),
    };
    const atual = yield* lerFicheiro;
    yield* gravar({
      versao: 1,
      arquivados: [entrada, ...atual.arquivados].slice(0, JOCA_BARRA_ARQUIVO_MAX),
    });
  });

  const varrerAgora = Effect.fn("JocaArquivoDoBot.varrer")(function* () {
    const agoraMs = DateTime.toEpochMillis(yield* DateTime.now);
    const indice = yield* threads.listActiveShellIndex();
    const ativos = new Set(indice.map((entrada) => entrada.id));
    for (const id of naoSaoDoBot) if (!ativos.has(id)) naoSaoDoBot.delete(id);
    const candidatos = indice.filter(
      (entrada) =>
        isListedThreadLineage(entrada.lineage) &&
        entrada.pinnedAt == null &&
        !entrada.mayBeLive &&
        !naoSaoDoBot.has(entrada.id),
    );
    for (const candidato of candidatos) {
      const shell = yield* lerShell(candidato.id);
      if (shell === null) continue;
      if (!eChatDoBot(shell)) {
        naoSaoDoBot.add(shell.id);
        continue;
      }
      const { arquivados } = yield* lerFicheiro;
      if (shell.latestRunId === null) continue;
      if (!deveArquivarSozinho(shell, { agoraMs, jaArquivados: arquivados })) continue;
      yield* arquivar(shell, shell.latestRunId);
    }
  });

  const varrer: JocaArquivoDoBot["Service"]["varrer"] = cadeado
    .withPermits(1)(varrerAgora())
    .pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("JOCA's bot-chat archive sweep failed", { cause }),
      ),
    );

  const desarquivarSeFoiSozinho: JocaArquivoDoBot["Service"]["desarquivarSeFoiSozinho"] = Effect.fn(
    "JocaArquivoDoBot.desarquivarSeFoiSozinho",
  )(
    function* (threadId) {
      const nossas = (yield* lerFicheiro).arquivados.filter(
        (entrada) => entrada.threadId === threadId,
      );
      if (nossas.length === 0) return false;
      const shell = yield* threads.getThreadShell(threadId);
      if (shell?.archivedAt == null) return false;
      const archivedAt = DateTime.formatIso(shell.archivedAt);
      if (!nossas.some((entrada) => entrada.archivedAt === archivedAt)) return false;
      // One id per archiving: a retry of the same send repeats the receipt, never a second unarchive.
      yield* threads.dispatch({
        type: "thread.unarchive",
        commandId: CommandId.make(`${JOCA_BARRA_PREFIXO}desarquivar:${threadId}:${archivedAt}`),
        threadId,
      });
      return true;
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("JOCA could not unarchive a bot chat before a send", {
            threadId,
            cause,
          }).pipe(Effect.as(false)),
        ),
      ),
  );

  return JocaArquivoDoBot.of({ varrer, desarquivarSeFoiSozinho });
});

export const layer = Layer.effect(
  JocaArquivoDoBot,
  Effect.gen(function* () {
    const servico = yield* make;
    yield* forkParked(
      servico.varrer.pipe(Effect.repeat(Schedule.spaced(JOCA_BARRA_ARQUIVO_VARREDURA))),
    );
    return servico;
  }),
);
