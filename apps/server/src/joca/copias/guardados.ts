/** What waits for «Retomar» and must survive the app closing: a small file beside the backups. */
import {
  ChatAttachment,
  CommandId,
  MessageId,
  ModelSelection,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import type * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { limparSegredos } from "../assistente/reg/segredos.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import { linguaDaPessoa } from "../gasto/frases.ts";
import { agoraOuAoRetomar, definirGuarda, guardaAtual } from "./espera.ts";
import { GUARDADOS } from "./pendente.ts";

const MensagemGuardada = Schema.Struct({
  tipo: Schema.Literal("mensagem"),
  threadId: ThreadId,
  /** Of the message and, without `comando`, of the command: sending it twice leaves one. */
  id: Schema.String,
  /** When a command with that id was already refused. */
  comando: Schema.optionalKey(Schema.String),
  texto: Schema.String,
  anexos: Schema.optionalKey(Schema.Array(ChatAttachment)),
  modelSelection: Schema.optionalKey(ModelSelection),
  de: Schema.Literals(["system", "user"]),
});

export const GuardadoParaORetomar = Schema.Union([
  MensagemGuardada,
  /** A chat whose queue «Parar tudo» held. */
  Schema.Struct({ tipo: Schema.Literal("fila"), threadId: ThreadId }),
  /** A turn cut short by a restart while everything was stopped. */
  Schema.Struct({
    tipo: Schema.Literal("continuar"),
    threadId: ThreadId,
    sourceRunId: RunId,
    processLossCount: Schema.optionalKey(Schema.Number),
    cause: Schema.optionalKey(Schema.Literal("provider_exit")),
  }),
]);
export type GuardadoParaORetomar = typeof GuardadoParaORetomar.Type;

/** A list that cannot be read goes by this name, for the person to recover. */
const ILEGIVEL = "ao-retomar-ilegivel-";
const DITO = "-avisado.json";

const Lista = Schema.fromJsonString(Schema.Array(GuardadoParaORetomar));
const decodeLista = Schema.decodeEffect(Lista);
const encodeLista = Schema.encodeEffect(Lista);

// One per process: every part of the server writes the same file.
const cadeado = Semaphore.makeUnsafe(1);

const chaveDe = (item: GuardadoParaORetomar) =>
  item.tipo === "mensagem"
    ? item.id
    : `${item.tipo}:${item.threadId}:${item.tipo === "continuar" ? item.sourceRunId : ""}`;

const ficheiro = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const pasta = path.join(stateDir, "joca-copias");
  const caminho = path.join(pasta, GUARDADOS);
  const nada: ReadonlyArray<GuardadoParaORetomar> = [];
  const ler = fileSystem.readFileString(caminho).pipe(
    Effect.flatMap(decodeLista),
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound" ? Effect.succeed(nada) : Effect.fail(error),
      // Left in place, it would hold everything kept after it. Nothing of it goes to the log.
      SchemaError: Effect.fnUntraced(function* () {
        const agora = yield* Clock.currentTimeMillis;
        yield* fileSystem.rename(caminho, path.join(pasta, `${ILEGIVEL}${agora}.json`));
        yield* Effect.logWarning("What waited for the resume could not be read; put aside");
        return nada;
      }),
    }),
  );
  /** Those put aside that the person was not told of. */
  const porDizer = fileSystem.readDirectory(pasta).pipe(
    Effect.map((nomes) =>
      nomes.filter((nome) => nome.startsWith(ILEGIVEL) && !nome.endsWith(DITO)),
    ),
    Effect.map((nomes) => nomes.map((nome) => path.join(pasta, nome))),
    Effect.orElseSucceed((): ReadonlyArray<string> => []),
  );
  const escrever = Effect.fnUntraced(function* (lista: ReadonlyArray<GuardadoParaORetomar>) {
    if (lista.length === 0) return yield* fileSystem.remove(caminho, { force: true });
    yield* fileSystem.makeDirectory(pasta, { recursive: true, mode: 0o700 });
    yield* fileSystem.writeFileString(`${caminho}.tmp`, yield* encodeLista(lista), { mode: 0o600 });
    yield* fileSystem.rename(`${caminho}.tmp`, caminho);
  });
  const dito = (posto: string) =>
    fileSystem.rename(posto, `${posto.replace(/\.json$/u, "")}${DITO}`);
  return { ler, escrever, porDizer, dito };
});

const dizerQueHaPorRecuperar = Effect.gen(function* () {
  const { porDizer, dito } = yield* ficheiro;
  const postos = yield* porDizer;
  if (postos.length === 0) return;
  const avisos = yield* JocaAvisos.JocaAvisos;
  const pt =
    linguaDaPessoa(yield* (yield* ServerSettings.ServerSettingsService).getSettings) === "pt";
  for (const posto of postos) {
    yield* avisos.criar({
      kind: "needsYou",
      title: pt ? "Há mensagens por recuperar" : "Some messages could not be delivered",
      body: pt
        ? `O ficheiro com as mensagens que esperavam por «Retomar» não se consegue ler. Os chats seguem sem elas. Ficou guardado em ${posto}.`
        : `The file with the messages that waited for “Resume” cannot be read. The chats go on without them. It was kept at ${posto}.`,
      urgent: false,
      source: { type: "system" },
    });
    yield* dito(posto);
  }
}).pipe(
  Effect.catchCause((cause) =>
    Effect.logWarning("Could not say that some messages were not delivered", { cause }),
  ),
);

/** A turn cut short goes on before the queue behind it, and the news come after both. */
const ORDEM = { continuar: 0, fila: 1, mensagem: 2 };

/** Hands over each one once; what is left if the server stops half way goes at the next start. */
export const soltarGuardados = Effect.fn("JocaCopias.soltarGuardados")(
  function* <R>(tratar: (item: GuardadoParaORetomar) => Effect.Effect<void, never, R>) {
    const { ler, escrever } = yield* ficheiro;
    const lista = yield* cadeado.withPermits(1)(ler);
    for (const item of lista.toSorted((a, b) => ORDEM[a.tipo] - ORDEM[b.tipo])) {
      yield* tratar(item);
      yield* cadeado.withPermits(1)(
        Effect.flatMap(ler, (atual) =>
          escrever(atual.filter((outro) => chaveDe(outro) !== chaveDe(item))),
        ),
      );
    }
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Could not go on with what waited for the resume", { cause }),
  ),
  Effect.andThen(dizerQueHaPorRecuperar),
);

/** Lets the parts below these services keep something for the resume. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const { ler, escrever } = yield* ficheiro;
    const guardar = Effect.fn("JocaCopias.guardar")(
      function* (item: GuardadoParaORetomar) {
        const limpo =
          item.tipo === "mensagem" ? { ...item, texto: limparSegredos(item.texto) } : item;
        const atual = yield* ler;
        if (!atual.some((outro) => chaveDe(outro) === chaveDe(limpo))) {
          yield* escrever([...atual, limpo]);
        }
        return true;
      },
      cadeado.withPermits(1),
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not keep on disk what waits for the resume", { cause }).pipe(
          Effect.as(false),
        ),
      ),
    );
    yield* Effect.acquireRelease(
      Effect.sync(() => definirGuarda(guardar)),
      () =>
        Effect.sync(() => {
          if (guardaAtual() === guardar) definirGuarda(undefined);
        }),
    );
  }),
);

type Mensagem = Omit<typeof MensagemGuardada.Type, "tipo">;

export const enviarMensagem = Effect.fn("JocaCopias.enviarMensagem")(
  function* (threads: ThreadManagement.ThreadManagementService["Service"], mensagem: Mensagem) {
    const { threadId, id, comando = id, texto, anexos = [], modelSelection, de } = mensagem;
    const shell = yield* threads.getThreadShell(threadId);
    if (shell === null) return;
    yield* threads.sendToThread({
      projectId: shell.projectId,
      commandId: CommandId.make(comando),
      threadId,
      messageId: MessageId.make(id),
      text: texto,
      attachments: [...anexos],
      mode: "queue",
      ...(modelSelection === undefined ? {} : { modelSelection }),
      createdBy: de,
      creationSource: "server",
    });
  },
  (effect, _threads, { threadId }) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not tell a chat what happened", { threadId, cause }),
      ),
    ),
);

/** Tells a chat what the person decided: now, or on resume when that chat waits. */
export const dizerAoFio = (
  sql: Option.Option<SqlClient.SqlClient>,
  threads: ThreadManagement.ThreadManagementService["Service"],
  mensagem: Omit<Mensagem, "de">,
) => {
  const dita = { ...mensagem, de: "system" as const };
  return agoraOuAoRetomar(sql, enviarMensagem(threads, dita), { tipo: "mensagem", ...dita });
};
