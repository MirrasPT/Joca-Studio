// JOCA: BARRA-CHATS — encurta, uma vez por máquina, os títulos gerados com mais de 3 palavras: pede ao
// T3 a mesma regeneração do «Regenerar título», 1 chat a cada 20 s. O estado fica em
// <stateDir>/joca-barra-chats/titulos.json (os já tentados e a data do fim).
import { CommandId, type ProjectId, type ThreadId } from "@t3tools/contracts";
import { MAX_THREAD_TITLE_WORDS } from "@t3tools/provider-core/server/textGenerationUtils";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../config.ts";
import * as EventStore from "../../orchestration-v2/EventStore.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../../serverActivation.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { idDoProjetoDoJoca } from "../assistente/rotinas/projeto.ts";
import { emEsperaDaReposicao } from "../copias/espera.ts";
import {
  JOCA_BARRA_DIR,
  JOCA_BARRA_PREFIXO,
  JOCA_BARRA_TITULOS,
  JOCA_BARRA_TITULOS_ARRANQUE,
  JOCA_BARRA_TITULOS_MAX,
  JOCA_BARRA_TITULOS_RITMO,
  JOCA_BARRA_TITULOS_TENTADOS_MAX,
} from "./tipos.ts";
import { contarPalavras, origemDoTitulo, podeEncurtar } from "./titulos.ts";

export const FicheiroDosTitulos = Schema.Struct({
  versao: Schema.Literal(1),
  feitoEm: Schema.NullOr(Schema.String),
  motivo: Schema.NullOr(Schema.Literals(["feito", "instrucoes"])),
  tentados: Schema.Array(Schema.String),
});
export type FicheiroDosTitulos = typeof FicheiroDosTitulos.Type;

const VAZIO: FicheiroDosTitulos = { versao: 1, feitoEm: null, motivo: null, tentados: [] };
const FicheiroJson = Schema.fromJsonString(FicheiroDosTitulos);
const decodeFicheiro = Schema.decodeEffect(FicheiroJson);
const encodeFicheiro = Schema.encodeEffect(FicheiroJson);

export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const threads = yield* ThreadManagementService;
  const eventStore = yield* EventStore.EventStoreV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const idDoJoca = yield* idDoProjetoDoJoca;
  const sql = yield* SqlClient.SqlClient;
  const pasta = path.join(config.stateDir, JOCA_BARRA_DIR);
  const caminho = path.join(pasta, JOCA_BARRA_TITULOS);
  const agoraIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const ler = fileSystem.readFileString(caminho).pipe(
    Effect.flatMap(decodeFicheiro),
    Effect.catchIf(
      (error) => error._tag === "PlatformError" && error.reason._tag === "NotFound",
      () => Effect.succeed(VAZIO),
    ),
    Effect.catch((cause) =>
      Effect.logWarning("JOCA's title shortening state was unreadable; starting over", {
        cause,
      }).pipe(Effect.as(VAZIO)),
    ),
  );

  const gravar = (ficheiro: FicheiroDosTitulos) =>
    encodeFicheiro(ficheiro).pipe(
      Effect.flatMap((texto) =>
        fileSystem
          .makeDirectory(pasta, { recursive: true, mode: 0o700 })
          .pipe(
            Effect.andThen(fileSystem.writeFileString(`${caminho}.tmp`, texto, { mode: 0o600 })),
            Effect.andThen(fileSystem.rename(`${caminho}.tmp`, caminho)),
          ),
      ),
      Effect.catch((cause) =>
        Effect.logWarning("JOCA could not save its title shortening state", { cause }),
      ),
    );

  // Threads from before 2026-11-19 lack `titleRenamed`; their history says who set the title.
  const origem = (threadId: ThreadId, tituloAtual: string) =>
    eventStore.read({ threadId, eventType: "thread.metadata-updated" }).pipe(
      Stream.runCollect,
      Effect.map((eventos) =>
        origemDoTitulo(
          Array.from(eventos).flatMap((stored) =>
            stored.event.type === "thread.metadata-updated"
              ? [{ commandId: stored.commandId, title: stored.event.payload.title }]
              : [],
          ),
          tituloAtual,
        ),
      ),
    );

  const encurtar = Effect.fn("JocaEncurtarTitulos.encurtar")(function* (
    threadId: ThreadId,
    temInstrucoes: (projectId: ProjectId) => boolean,
  ) {
    const { thread } = yield* threads.getThreadRecords(threadId, []);
    if (temInstrucoes(thread.projectId)) return;
    const deOndeVeio =
      thread.titleRenamed === undefined && podeEncurtar({ ...thread, titleRenamed: false }, null)
        ? yield* origem(threadId, thread.title)
        : null;
    if (!podeEncurtar(thread, deOndeVeio)) return;
    yield* threads.dispatch({
      type: "thread.metadata.update",
      commandId: CommandId.make(`${JOCA_BARRA_PREFIXO}titulo:${threadId}`),
      threadId,
      regenerateTitle: true,
    });
  });

  const correr = Effect.gen(function* () {
    const ficheiro = yield* ler;
    if (ficheiro.feitoEm !== null) return;
    // After a restore nothing runs by itself: this waits for the next start.
    if (yield* emEsperaDaReposicao(Option.some(sql))) return;
    const settings = yield* serverSettings.getSettings;
    // The user's title instructions decide the length; the title prompt says so too.
    if (settings.threadTitleInstructions.trim().length > 0) {
      yield* gravar({ ...ficheiro, feitoEm: yield* agoraIso, motivo: "instrucoes" });
      return;
    }
    const temInstrucoes = (projectId: ProjectId) =>
      (resolveProjectSettings(settings, projectId).settings.threadTitleInstructions ?? "").trim()
        .length > 0;
    const doJoca = Option.getOrNull(yield* idDoJoca);
    const tentados = new Set(ficheiro.tentados);
    const fila = (yield* threads.listProjectThreads({ includeSubagents: false }))
      .filter(
        (entrada) =>
          entrada.projectId !== doJoca &&
          !tentados.has(entrada.id) &&
          contarPalavras(entrada.title) > MAX_THREAD_TITLE_WORDS,
      )
      .slice(0, JOCA_BARRA_TITULOS_MAX);
    const feitos = [...ficheiro.tentados];
    const comTentados = () => ({
      ...ficheiro,
      tentados: feitos.slice(-JOCA_BARRA_TITULOS_TENTADOS_MAX),
    });
    for (const entrada of fila) {
      yield* Effect.sleep(JOCA_BARRA_TITULOS_RITMO);
      yield* encurtar(entrada.id, temInstrucoes).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("JOCA could not shorten a thread title", {
            threadId: entrada.id,
            cause,
          }),
        ),
      );
      feitos.push(entrada.id);
      yield* gravar(comTentados());
    }
    yield* gravar({ ...comTentados(), feitoEm: yield* agoraIso, motivo: "feito" });
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("JOCA stopped shortening thread titles; it retries on the next start", {
        cause,
      }),
    ),
    Effect.withSpan("JocaEncurtarTitulos.correr"),
  );

  const start = Effect.fn("JocaEncurtarTitulos.start")(function* () {
    yield* forkParked(Effect.sleep(JOCA_BARRA_TITULOS_ARRANQUE).pipe(Effect.andThen(correr)));
  });

  return { start, correr };
});

export const layer = Layer.effectDiscard(make.pipe(Effect.flatMap((s) => s.start())));
