// JOCA: JOCA-CHEFE — os trabalhadores que o JOCA lançou, em <stateDir>/joca-chefe/trabalhadores.json
// (pasta 0700, ficheiro 0600). Gravação com temporário + rename sob um cadeado do módulo. O chat do
// JOCA e os fios do projeto dele nunca são trabalhadores (sem ciclos).
import {
  CommandId,
  eChatDoBot,
  // JOCA: PROATIVIDADE
  type EnvironmentId,
  type JocaWorker,
  type JocaWorkerState,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../../config.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { botsVivos } from "../../bots/consulta.ts";
import { arquivarNoPar } from "../../bots/noPar.ts";
import { JocaBotsRemotos, mesmoBot } from "../../bots/remotos.ts";
import { fimDoBot } from "../../bots/resultado.ts";
import {
  chaveDoTrabalhador,
  FicheiroDoChefe,
  ficheiroVazio,
  JOCA_CHEFE_DIR,
  JOCA_CHEFE_FICHEIRO,
  JOCA_CHEFE_MAX,
  type Trabalhador,
  type TrabalhadorNovo,
  validadeDoTrabalhador,
  VIGIA_VAZIA,
} from "./tipos.ts";

const ATIVIDADE_MAX = 20;
const DIA_MS = 24 * 3_600_000;

// One per process: several layer graphs may each build the service, and all write one file.
const cadeado = Semaphore.makeUnsafe(1);

const FicheiroJson = Schema.fromJsonString(FicheiroDoChefe);
const decodeFicheiro = Schema.decodeEffect(FicheiroJson);
const encodeFicheiro = Schema.encodeEffect(FicheiroJson);

const ESTADOS: Record<string, JocaWorkerState> = {
  trabalhar: "working",
  espera: "waiting",
  acabou: "done",
  erro: "failed",
  parado: "stalled",
};

/** The watch's state per key, read loosely: the watch's module imports this one. */
const estadosDaVigia = (vigia: unknown) => {
  const lida = vigia as { readonly fios?: unknown; readonly semLigacao?: unknown } | null;
  const fios =
    typeof lida?.fios === "object" && lida.fios !== null
      ? (lida.fios as Readonly<Record<string, { readonly estado?: unknown }>>)
      : {};
  const semLigacao: ReadonlyArray<unknown> = Array.isArray(lida?.semLigacao) ? lida.semLigacao : [];
  return { fios, semLigacao };
};

const cortar = (texto: string, max: number) =>
  texto.length <= max ? texto : `${texto.slice(0, max - 1)}…`;

// JOCA: JOCA-V2 — 24 h once the watch saw it done, 72 h otherwise.
const valido = (t: Trabalhador, agoraMs: number, vigia: unknown) =>
  agoraMs - Date.parse(t.atualizadoEm) <
  validadeDoTrabalhador(estadosDaVigia(vigia).fios[t.chave]?.estado);

/** Expired out, the newest `JOCA_CHEFE_MAX` kept, summaries of the last 24 h only. */
const podarTrabalhadores = (
  trabalhadores: ReadonlyArray<Trabalhador>,
  agoraMs: number,
  vigia: unknown,
): ReadonlyArray<Trabalhador> =>
  trabalhadores
    .filter((t) => valido(t, agoraMs, vigia))
    .toSorted((a, b) => Date.parse(b.atualizadoEm) - Date.parse(a.atualizadoEm))
    .slice(0, JOCA_CHEFE_MAX)
    .map((t) => ({ ...t, resumos: t.resumos.filter((em) => agoraMs - Date.parse(em) < DIA_MS) }));

export class JocaChefe extends Context.Service<
  JocaChefe,
  {
    /** Never fails. Refuses JOCA's own threads on this machine. */
    readonly registar: (novo: TrabalhadorNovo) => Effect.Effect<void>;
    /** Missing or unreadable → empty. */
    readonly lerFicheiro: Effect.Effect<FicheiroDoChefe>;
    /** The keys of the workers still valid (24 h once done, 72 h otherwise). */
    readonly chaves: Effect.Effect<ReadonlySet<string>>;
    /** At most 20, newest first, with the state of the last sweep. */
    readonly paraAtividade: Effect.Effect<ReadonlyArray<JocaWorker>>;
    /** Reads, changes and writes under one lock. Never fails: a write failure is logged. */
    readonly mudar: (
      f: (atual: FicheiroDoChefe, agoraMs: number) => FicheiroDoChefe,
    ) => Effect.Effect<FicheiroDoChefe>;
    // JOCA: PROATIVIDADE — the owner (pill, MCP tool) takes a worker off the list.
    /** Takes a worker off the list and archives a bot. Its title, or null when it was neither. */
    readonly dispensar: (alvo: {
      readonly environmentId: EnvironmentId | null;
      readonly threadId: ThreadId;
    }) => Effect.Effect<string | null>;
  }
>()("t3/joca/assistente/chefe/JocaChefe") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const threads = yield* ThreadManagementService;
  const pasta = path.join(config.stateDir, JOCA_CHEFE_DIR);
  const caminho = path.join(pasta, JOCA_CHEFE_FICHEIRO);
  const agoraMs = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);
  const remotos = yield* Effect.serviceOption(JocaBotsRemotos);
  const botsRemotos = Option.isNone(remotos) ? Effect.succeed([]) : remotos.value.listar;

  const lerFicheiro: JocaChefe["Service"]["lerFicheiro"] = fileSystem.readFileString(caminho).pipe(
    Effect.flatMap(decodeFicheiro),
    Effect.catchIf(
      (error) => error._tag === "PlatformError" && error.reason._tag === "NotFound",
      () => Effect.succeed(ficheiroVazio()),
    ),
    Effect.catch((cause) =>
      Effect.logWarning("JOCA's worker list was unreadable; starting empty", { cause }).pipe(
        Effect.as(ficheiroVazio()),
      ),
    ),
    Effect.withSpan("JocaChefe.lerFicheiro"),
  );

  const gravar = (ficheiro: FicheiroDoChefe) =>
    encodeFicheiro(ficheiro).pipe(
      Effect.flatMap((texto) =>
        fileSystem
          .makeDirectory(pasta, { recursive: true, mode: 0o700 })
          .pipe(
            Effect.andThen(fileSystem.writeFileString(`${caminho}.tmp`, texto, { mode: 0o600 })),
            Effect.andThen(fileSystem.rename(`${caminho}.tmp`, caminho)),
          ),
      ),
      Effect.catch((cause) => Effect.logWarning("JOCA could not save its worker list", { cause })),
    );

  const mudar: JocaChefe["Service"]["mudar"] = (f) =>
    cadeado.withPermits(1)(
      Effect.gen(function* () {
        const agora = yield* agoraMs;
        const novo = f(yield* lerFicheiro, agora);
        yield* gravar(novo);
        return novo;
      }),
    );

  const eDoJoca = Effect.fn("JocaChefe.eDoJoca")(function* (novo: TrabalhadorNovo) {
    // Only refuse JOCA's own main chat (prevents self-cycles); helper worker threads launched by
    // JOCA inside JOCA's own workspace or scratch ARE registered so they stay visible inside JOCA.
    if (novo.threadId === novo.jocaThreadId) return { doJoca: true, shell: null } as const;
    if (novo.environmentId !== null) {
      const { environmentId, threadId } = novo;
      const eBot = (yield* botsRemotos).some((bot) => mesmoBot(bot, { environmentId, threadId }));
      return { doJoca: eBot, shell: null } as const;
    }
    const shell = yield* threads
      .getThreadShell(novo.threadId)
      .pipe(
        Effect.catch((cause) =>
          Effect.logWarning("JOCA could not read a worker's thread", { cause }).pipe(
            Effect.as(null),
          ),
        ),
      );
    // JocaBotsMotor follows the bots.
    return { doJoca: shell !== null && eChatDoBot(shell), shell } as const;
  });

  const registar: JocaChefe["Service"]["registar"] = Effect.fn("JocaChefe.registar")(
    function* (novo) {
      const { doJoca, shell } = yield* eDoJoca(novo);
      if (doJoca) return;
      const completo: TrabalhadorNovo = {
        ...novo,
        projectId: novo.projectId ?? shell?.projectId ?? null,
        titulo: novo.titulo !== "" ? novo.titulo : cortar(shell?.title ?? "", 120),
      };
      const chave = chaveDoTrabalhador(completo);
      yield* mudar((atual, agora) => {
        const em = DateTime.formatIso(DateTime.makeUnsafe(agora));
        const antigo = atual.trabalhadores.find((t) => t.chave === chave);
        const trabalhador: Trabalhador =
          antigo === undefined
            ? { ...completo, chave, atualizadoEm: em, resumos: [] }
            : {
                ...antigo,
                tarefa: completo.tarefa,
                titulo: novo.titulo !== "" ? novo.titulo : antigo.titulo,
                projectId: completo.projectId ?? antigo.projectId,
                modelo: completo.modelo ?? antigo.modelo,
                jocaThreadId: completo.jocaThreadId,
                atualizadoEm: em,
              };
        return {
          ...atual,
          trabalhadores: podarTrabalhadores(
            [trabalhador, ...atual.trabalhadores.filter((t) => t.chave !== chave)],
            agora,
            atual.vigia,
          ),
          // Never null once a worker exists, else the watch swallows the first «done».
          vigia: atual.vigia ?? VIGIA_VAZIA,
        };
      });
    },
    (effect) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("JOCA could not record a worker", { cause }),
        ),
      ),
  );

  const validos = Effect.all([lerFicheiro, agoraMs]).pipe(
    Effect.map(([ficheiro, agora]) => ({
      ficheiro,
      trabalhadores: ficheiro.trabalhadores.filter((t) => valido(t, agora, ficheiro.vigia)),
    })),
  );

  const chaves: JocaChefe["Service"]["chaves"] = validos.pipe(
    Effect.map(({ trabalhadores }) => new Set(trabalhadores.map((t) => t.chave))),
  );

  /** The bots an assistant launched. They are not in the file: the chats say it themselves. */
  const bots = Effect.gen(function* () {
    if (Option.isNone(sql)) return [];
    const locais = yield* Effect.forEach(
      yield* botsVivos(sql.value, { arquivados: false }),
      (bot) => threads.getThreadShell(bot.threadId),
      { concurrency: 4 },
    );
    const daqui = locais.flatMap((shell): ReadonlyArray<JocaWorker> => {
      if (shell?.bot === undefined || shell.bot.assistantId === null) return [];
      const fim = fimDoBot(shell);
      return [
        {
          environmentId: null,
          machine: null,
          threadId: shell.id,
          projectId: shell.projectId,
          title: cortar(shell.title, 120),
          task: "",
          state:
            shell.pendingRuntimeRequest !== null
              ? "waiting"
              : fim === null
                ? "working"
                : fim.outcome === "completed"
                  ? "done"
                  : "failed",
          launchedAt: shell.bot.launchedAt,
          lastSummaryAt: null,
        },
      ];
    });
    const deFora = (yield* botsRemotos)
      .filter((bot) => bot.ofAssistant && bot.archivedWithChat !== true)
      .map((bot): JocaWorker => ({
        environmentId: bot.environmentId,
        machine: null,
        threadId: bot.threadId,
        projectId: null,
        title: cortar(bot.title, 120),
        task: "",
        state: "unknown",
        launchedAt: bot.launchedAt ?? bot.changedAt,
        lastSummaryAt: null,
      }));
    return [...daqui, ...deFora];
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("Could not read the assistant's bots", { cause }).pipe(Effect.as([])),
    ),
  );

  const paraAtividade: JocaChefe["Service"]["paraAtividade"] = Effect.all([validos, bots]).pipe(
    Effect.map(([{ ficheiro, trabalhadores }, doAssistente]) => {
      const { fios, semLigacao } = estadosDaVigia(ficheiro.vigia);
      const acompanhados = trabalhadores
        .toSorted((a, b) => Date.parse(b.atualizadoEm) - Date.parse(a.atualizadoEm))
        .map((t): JocaWorker => ({
          environmentId: t.environmentId,
          machine: t.maquina === null ? null : cortar(t.maquina, 80),
          threadId: t.threadId,
          projectId: t.projectId,
          title: cortar(t.titulo, 120),
          task: cortar(t.tarefa, 200),
          // A machine the last sweep could not read stays unknown (Lei 3).
          state:
            t.environmentId !== null && semLigacao.includes(t.environmentId)
              ? "unknown"
              : (ESTADOS[String(fios[t.chave]?.estado)] ?? "unknown"),
          launchedAt: t.lancadoEm,
          lastSummaryAt: t.resumos.at(-1) ?? null,
        }));
      return [...doAssistente, ...acompanhados]
        .toSorted((a, b) => Date.parse(b.launchedAt) - Date.parse(a.launchedAt))
        .slice(0, ATIVIDADE_MAX);
    }),
  );

  /** A bot has no list entry to take off: dismissing it archives its chat. */
  const arquivarBot = Effect.fn("JocaChefe.arquivarBot")(
    function* (alvo: {
      readonly environmentId: EnvironmentId | null;
      readonly threadId: ThreadId;
    }) {
      if (alvo.environmentId !== null) {
        const bot = (yield* botsRemotos).find(
          (item) => item.environmentId === alvo.environmentId && item.threadId === alvo.threadId,
        );
        if (bot === undefined || Option.isNone(remotos)) return null;
        yield* arquivarNoPar(bot);
        yield* remotos.value.mudar((atual) => atual.filter((outro) => !mesmoBot(outro, bot)));
        return bot.title;
      }
      const shell = yield* threads.getThreadShell(alvo.threadId);
      if (shell === null || !eChatDoBot(shell) || shell.archivedAt !== null) return null;
      yield* threads.dispatch({
        type: "thread.archive",
        commandId: CommandId.make(`joca-bot:dispensar:${shell.id}:${shell.latestRunId ?? ""}`),
        threadId: shell.id,
      });
      return shell.title;
    },
    Effect.catch((cause) =>
      Effect.logWarning("Could not archive a dismissed bot", { cause }).pipe(Effect.as(null)),
    ),
  );

  const dispensar: JocaChefe["Service"]["dispensar"] = (alvo) => {
    const chave = chaveDoTrabalhador(alvo);
    let tirado: string | null = null;
    return mudar((atual) => {
      const t = atual.trabalhadores.find((item) => item.chave === chave);
      tirado = t === undefined ? null : t.titulo || t.tarefa;
      return tirado === null
        ? atual
        : { ...atual, trabalhadores: atual.trabalhadores.filter((t) => t.chave !== chave) };
    }).pipe(Effect.flatMap(() => (tirado === null ? arquivarBot(alvo) : Effect.succeed(tirado))));
  };

  return JocaChefe.of({ registar, lerFicheiro, chaves, paraAtividade, mudar, dispensar });
});

export const layer = Layer.effect(JocaChefe, make);
