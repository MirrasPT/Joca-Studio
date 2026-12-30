import { AssistantId, EnvironmentId, RunId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../../config.ts";

const DIR = "joca-bots";
const FICHEIRO = "remotos.json";
const MAX = 200;

/** A bot running on a linked machine. That machine may have no link back, so this one follows it. */
export const BotRemoto = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  launcherThreadId: ThreadId,
  title: Schema.String,
  /** What its machine is called here, for when it is no longer linked. */
  machine: Schema.optional(Schema.String),
  ofAssistant: Schema.Boolean,
  /** The run its launch started: all that a machine from before bots can tell apart. */
  launchRunId: Schema.optional(RunId),
  /** When it was launched, or when its last new result came back. */
  changedAt: Schema.String,
  launchedAt: Schema.optional(Schema.String),
  /** The last time its machine answered about it. */
  answeredAt: Schema.optional(Schema.String),
  /** False once it has nothing left to do or to hand over. Absent: not known yet. */
  working: Schema.optional(Schema.Boolean),
  /** The last run whose result was dealt with here. */
  lastRunId: Schema.optional(RunId),
  /** Its machine stopped answering and the person was told. What it did still comes if it is back. */
  gaveUp: Schema.optional(Schema.Literal(true)),
  /** Archived there along with its chat here, so it comes back with it. */
  archivedWithChat: Schema.optional(Schema.Literal(true)),
});
export type BotRemoto = typeof BotRemoto.Type;

const PorConfirmar = Schema.Struct({
  environmentId: EnvironmentId,
  em: Schema.String,
  launcherThreadId: Schema.optional(ThreadId),
  title: Schema.optional(Schema.String),
});
export type PorConfirmar = typeof PorConfirmar.Type;

/** A chat on a linked machine that an assistant of this one opened, or wrote to. */
const Conversa = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  assistantId: AssistantId,
});
export type Conversa = typeof Conversa.Type;

const Ficheiro = Schema.Struct({
  versao: Schema.Literal(1),
  bots: Schema.Array(BotRemoto),
  /** Launches sent to a machine that has not confirmed them: it may hold a bot nobody follows. */
  porConfirmar: Schema.optional(Schema.Array(PorConfirmar)),
  /** Newest first. */
  conversas: Schema.optional(Schema.Array(Conversa)),
  /** How deep the bots here that another machine's bot launched already are. */
  niveis: Schema.optional(
    Schema.Array(Schema.Struct({ threadId: ThreadId, nivel: Schema.Number })),
  ),
});
type Ficheiro = typeof Ficheiro.Type;
const VAZIO: Ficheiro = { versao: 1, bots: [] };
const FicheiroJson = Schema.fromJsonString(Ficheiro);
const decodeFicheiro = Schema.decodeEffect(FicheiroJson);
const encodeFicheiro = Schema.encodeEffect(FicheiroJson);

// One per process: several layer graphs may each build the service, and all write one file.
const cadeado = Semaphore.makeUnsafe(1);

export const mesmoBot = (
  a: Pick<BotRemoto, "environmentId" | "threadId">,
  b: Pick<BotRemoto, "environmentId" | "threadId">,
) => a.environmentId === b.environmentId && a.threadId === b.threadId;

const mesmaConversa = (a: Conversa, b: Conversa) =>
  mesmoBot(a, b) && a.assistantId === b.assistantId;

/** Whether its launcher still waits for it. */
export const porAcabarFora = (bot: BotRemoto) => bot.working === true && bot.gaveUp !== true;

/** Over the limit, the ones with nothing left to say go first, oldest first. */
const caber = (bots: ReadonlyArray<BotRemoto>) => {
  if (bots.length <= MAX) return { ficam: bots, saem: [] };
  const peso = (bot: BotRemoto) =>
    bot.archivedWithChat === true ? 0 : bot.working === false ? 1 : 2;
  const saem = new Set(
    bots
      .toSorted((a, b) => peso(a) - peso(b) || Date.parse(a.changedAt) - Date.parse(b.changedAt))
      .slice(0, bots.length - MAX),
  );
  return { ficam: bots.filter((bot) => !saem.has(bot)), saem: [...saem] };
};

export class JocaBotsRemotos extends Context.Service<
  JocaBotsRemotos,
  {
    /** Missing or unreadable: empty. */
    readonly listar: Effect.Effect<ReadonlyArray<BotRemoto>>;
    /** Never fails: a write failure is logged. */
    readonly registar: (bot: Omit<BotRemoto, "changedAt">) => Effect.Effect<void>;
    readonly mudar: (
      f: (atual: ReadonlyArray<BotRemoto>) => ReadonlyArray<BotRemoto>,
    ) => Effect.Effect<void>;
    readonly porConfirmar: Effect.Effect<ReadonlyArray<PorConfirmar>>;
    /** Before the launch leaves, so losing its reply, or this server, does not lose the bot. */
    readonly vaiLancar: (pedido: PorConfirmar) => Effect.Effect<void>;
    /** That launch got its answer: a bot, or a refusal. */
    readonly respondido: (
      pedido: Pick<PorConfirmar, "environmentId" | "launcherThreadId" | "title">,
    ) => Effect.Effect<void>;
    /** The machine said which bots it holds, so launches sent to it up to `ate` are accounted for. */
    readonly confirmados: (ate: PorConfirmar) => Effect.Effect<void>;
    /** Never fails: without it that chat is not taken at its word, and asks. */
    readonly falouCom: (conversa: Conversa) => Effect.Effect<void>;
    readonly falou: (conversa: Conversa) => Effect.Effect<boolean>;
    readonly guardarNivel: (threadId: ThreadId, nivel: number) => Effect.Effect<void>;
    /** 1 unless its launcher on the other machine was a bot already. */
    readonly nivelDe: (threadId: ThreadId) => Effect.Effect<number>;
  }
>()("t3/joca/bots/remotos/JocaBotsRemotos") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const pasta = path.join(config.stateDir, DIR);
  const caminho = path.join(pasta, FICHEIRO);

  const ler: Effect.Effect<Ficheiro> = fileSystem.readFileString(caminho).pipe(
    Effect.flatMap(decodeFicheiro),
    Effect.catchIf(
      (error) => error._tag === "PlatformError" && error.reason._tag === "NotFound",
      () => Effect.succeed(VAZIO),
    ),
    Effect.catch((cause) =>
      Effect.logWarning("The list of bots on linked machines was unreadable; starting empty", {
        cause,
      }).pipe(Effect.as(VAZIO)),
    ),
  );

  const mudarFicheiro = (f: (atual: Ficheiro) => Ficheiro) =>
    cadeado.withPermits(1)(
      ler.pipe(
        Effect.flatMap((atual) => {
          const novo = f(atual);
          return novo === atual
            ? Effect.void
            : encodeFicheiro(novo).pipe(
                Effect.flatMap((texto) =>
                  fileSystem
                    .makeDirectory(pasta, { recursive: true, mode: 0o700 })
                    .pipe(
                      Effect.andThen(
                        fileSystem.writeFileString(`${caminho}.tmp`, texto, { mode: 0o600 }),
                      ),
                      Effect.andThen(fileSystem.rename(`${caminho}.tmp`, caminho)),
                    ),
                ),
              );
        }),
        Effect.catch((cause) =>
          Effect.logWarning("Could not save the list of bots on linked machines", { cause }),
        ),
      ),
    );

  const mudar: JocaBotsRemotos["Service"]["mudar"] = Effect.fnUntraced(function* (f) {
    let cortados: ReadonlyArray<BotRemoto> = [];
    yield* mudarFicheiro((atual) => {
      const { ficam, saem } = caber(f(atual.bots));
      cortados = saem;
      return { ...atual, bots: ficam };
    });
    if (cortados.length > 0) {
      yield* Effect.logWarning("Too many bots on linked machines; no longer following some", {
        limit: MAX,
        bots: cortados.map(({ environmentId, threadId, working }) => ({
          environmentId,
          threadId,
          working,
        })),
      });
    }
  });

  const respondido: JocaBotsRemotos["Service"]["respondido"] = Effect.fn(
    "JocaBotsRemotos.respondido",
  )(({ environmentId, launcherThreadId, title }) =>
    mudarFicheiro((atual) => {
      const pedidos = atual.porConfirmar ?? [];
      // Newest first. One only: another with the same title may have lost its reply.
      const este = pedidos.find(
        (pedido) =>
          pedido.environmentId === environmentId &&
          pedido.launcherThreadId === launcherThreadId &&
          pedido.title === title,
      );
      return este === undefined
        ? atual
        : { ...atual, porConfirmar: pedidos.filter((pedido) => pedido !== este) };
    }),
  );

  const registar: JocaBotsRemotos["Service"]["registar"] = Effect.fn("JocaBotsRemotos.registar")(
    function* (bot) {
      const changedAt = DateTime.formatIso(yield* DateTime.now);
      yield* mudar((atual) => [
        { ...bot, changedAt, launchedAt: bot.launchedAt ?? changedAt, working: true },
        ...atual.filter((outro) => !mesmoBot(outro, bot)),
      ]);
      yield* respondido(bot);
    },
  );

  return JocaBotsRemotos.of({
    listar: ler.pipe(Effect.map((ficheiro) => ficheiro.bots)),
    registar,
    mudar,
    porConfirmar: ler.pipe(Effect.map((ficheiro) => ficheiro.porConfirmar ?? [])),
    vaiLancar: Effect.fn("JocaBotsRemotos.vaiLancar")((pedido) =>
      mudarFicheiro((atual) => ({
        ...atual,
        porConfirmar: [pedido, ...(atual.porConfirmar ?? [])].slice(0, MAX),
      })),
    ),
    respondido,
    confirmados: Effect.fn("JocaBotsRemotos.confirmados")(({ environmentId, em }) =>
      mudarFicheiro((atual) => ({
        ...atual,
        porConfirmar: (atual.porConfirmar ?? []).filter(
          (pedido) =>
            pedido.environmentId !== environmentId || Date.parse(pedido.em) > Date.parse(em),
        ),
      })),
    ),
    falouCom: Effect.fn("JocaBotsRemotos.falouCom")((conversa) =>
      mudarFicheiro((atual) => {
        const conversas = atual.conversas ?? [];
        return conversas[0] !== undefined && mesmaConversa(conversas[0], conversa)
          ? atual
          : {
              ...atual,
              conversas: [
                conversa,
                ...conversas.filter((outra) => !mesmaConversa(outra, conversa)),
              ].slice(0, MAX),
            };
      }),
    ),
    falou: Effect.fn("JocaBotsRemotos.falou")((conversa) =>
      ler.pipe(
        Effect.map(({ conversas = [] }) =>
          conversas.some((outra) => mesmaConversa(outra, conversa)),
        ),
      ),
    ),
    guardarNivel: Effect.fn("JocaBotsRemotos.guardarNivel")((threadId, nivel) =>
      mudarFicheiro((atual) => ({
        ...atual,
        niveis: [
          { threadId, nivel },
          ...(atual.niveis ?? []).filter((outro) => outro.threadId !== threadId),
        ].slice(0, MAX),
      })),
    ),
    nivelDe: Effect.fn("JocaBotsRemotos.nivelDe")((threadId) =>
      ler.pipe(
        Effect.map(
          (ficheiro) => ficheiro.niveis?.find((item) => item.threadId === threadId)?.nivel ?? 1,
        ),
      ),
    ),
  });
});

export const layer = Layer.effect(JocaBotsRemotos, make);
