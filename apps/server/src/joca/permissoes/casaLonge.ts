/**
 * An assistant's permissions live on its own machine. When one of its bots runs on another, that
 * machine asks there. Registered in a module, like `politica.ts`: the links to other machines are
 * built after the permissions. Without it nobody answers, and the action does not run.
 */
import {
  EnvironmentId,
  type JocaPermissionPeerInput,
  type JocaPermissionPeerResult,
  ThreadId,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../../config.ts";
import { JOCA_REG_DIR } from "../assistente/reg/tipos.ts";
import { MOTIVO_LONGE } from "./frases.ts";

/** Why the assistant's machine gave no answer, in the words the agent reads. */
export class SemCasa extends Schema.TaggedError<SemCasa>()("SemCasa", {
  motivo: Schema.String,
}) {}

type SemAmbiente<A> = A extends unknown ? Omit<A, "environmentId"> : never;
/** Without the machine that asks: whoever carries it says which this one is. */
export type PerguntaACasa = SemAmbiente<JocaPermissionPeerInput>;
type RespostaA<Op extends PerguntaACasa["op"]> = Extract<
  JocaPermissionPeerResult,
  { readonly op: Op }
>;

export type PerguntarACasa = (
  casa: EnvironmentId,
  pergunta: PerguntaACasa,
) => Effect.Effect<JocaPermissionPeerResult, SemCasa>;

let perguntar: PerguntarACasa | undefined;

export const definirPerguntarACasa = (novo: PerguntarACasa | undefined): void => {
  perguntar = novo;
};

export const perguntarACasaAtual = (): PerguntarACasa | undefined => perguntar;

const semResposta = new SemCasa({ motivo: MOTIVO_LONGE });

export const perguntarACasa = Effect.fn("JocaPermissoes.perguntarACasa")(function* <
  const P extends PerguntaACasa,
>(casa: EnvironmentId, pergunta: P): Effect.fn.Return<RespostaA<P["op"]>, SemCasa> {
  if (perguntar === undefined) return yield* semResposta;
  const resposta = yield* perguntar(casa, pergunta);
  if (resposta.op !== pergunta.op) return yield* semResposta;
  return resposta as RespostaA<P["op"]>;
});

/** A request shown on the assistant's machine, whose answer a chat here waits for. */
const Espera = Schema.Struct({
  casa: EnvironmentId,
  requestId: Schema.String,
  threadId: ThreadId,
  descricao: Schema.String,
  pedidoEm: Schema.Finite,
  ate: Schema.Finite,
});
export type Espera = typeof Espera.Type;
const Ficheiro = Schema.fromJsonString(Schema.Array(Espera));
const lerTexto = Schema.decodeUnknownEffect(Ficheiro);
const escreverTexto = Schema.encodeSync(Ficheiro);

// One per process: several layer graphs may build the service, and all write one file.
const cadeado = Semaphore.makeUnsafe(1);

/** Kept in a file, so that a restart does not leave a chat waiting for ever. */
export const abrirEsperas = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const pasta = path.join(stateDir, JOCA_REG_DIR);
  const ficheiro = path.join(pasta, "pedidos-noutra-maquina.json");
  const nada: ReadonlyArray<Espera> = [];
  let todas = yield* fileSystem.exists(ficheiro).pipe(
    Effect.flatMap((ha) =>
      ha
        ? fileSystem.readFileString(ficheiro).pipe(Effect.flatMap(lerTexto))
        : Effect.succeed(nada),
    ),
    Effect.catch(() =>
      Effect.logWarning("Could not read which requests wait on another machine").pipe(
        Effect.as(nada),
      ),
    ),
  );
  const mudar = (como: (antes: ReadonlyArray<Espera>) => ReadonlyArray<Espera>) =>
    cadeado.withPermits(1)(
      Effect.gen(function* () {
        todas = como(todas);
        // Whole or not at all: cut in the middle, every chat in it would wait for ever.
        yield* writeFileStringAtomically({ filePath: ficheiro, contents: escreverTexto(todas) });
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
        Effect.catchCause((cause) =>
          // It still counts until this server stops.
          Effect.logWarning("Could not keep which requests wait on another machine", { cause }),
        ),
      ),
    );
  return {
    todas: Effect.sync(() => todas),
    juntar: (nova: Espera) =>
      mudar((antes) => [...antes.filter(({ requestId }) => requestId !== nova.requestId), nova]),
    tirar: (requestId: string) =>
      mudar((antes) => antes.filter((espera) => espera.requestId !== requestId)),
  };
});
