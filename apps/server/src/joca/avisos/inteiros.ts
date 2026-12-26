// Joca Studio: all of a request whose card hides or cuts something, for whoever is about to answer it. Kept in a
// file of its own only while it waits: never in the log, in the notices or in the database. Whoever reads it gets
// a proof, good for that request and that device; without it the server takes no «sim».
import { type JocaRequestHidden, JocaRequestHidden as Hidden } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../../config.ts";
import { JOCA_REG_DIR } from "../assistente/reg/tipos.ts";
import { cabeNoCartao } from "./pedido.ts";

/** What waits for an answer, and its `.tmp`: never copied anywhere. */
export const FICHEIRO_DOS_INTEIROS = "permissoes-inteiras.json";
// Another program may hold the file for a moment, on Windows above all.
const DE_NOVO = { schedule: Schedule.exponential("100 millis"), times: 3 };
const Pedido = Schema.Struct({
  text: Schema.String,
  hidden: Hidden,
  /** The request's own time limit. Without one it is kept until its notice closes. */
  expiresAt: Schema.optional(Schema.String),
});
type Pedido = typeof Pedido.Type;
const Ficheiro = Schema.fromJsonString(Schema.Record(Schema.String, Pedido));
const lerTexto = Schema.decodeUnknownEffect(Ficheiro);
const escreverTexto = Schema.encodeSync(Ficheiro);

// One per process: several layer graphs open the same file. A restart forgets the proofs, and the
// person shows the request again.
const cadeado = Semaphore.makeUnsafe(1);
const provas = new Map<
  string,
  { readonly ficheiro: string; readonly requestId: string; readonly proof: string }
>();
// By file: answered, and still on the disk because it could not be written. Nobody is given these, and
// the next write that goes through leaves them out.
const porEsquecer = new Map<string, ReadonlySet<string>>();

export interface Inteiros {
  /** False when it could not be kept: then the request can only be declined. */
  readonly guardar: (
    requestId: string,
    pedido: {
      readonly text: string;
      readonly hidden: JocaRequestHidden;
      readonly expiresAt?: string | undefined;
    },
  ) => Effect.Effect<boolean>;
  /** Why each open request is not all on its card. */
  readonly escondidos: Effect.Effect<ReadonlyMap<string, JocaRequestHidden>>;
  /** `aparelho` is the session that asks. Null: nothing kept under that name. */
  readonly mostrar: (
    requestId: string,
    aparelho: string,
  ) => Effect.Effect<{ readonly text: string; readonly proof: string } | null>;
  readonly provado: (
    requestId: string,
    aparelho: string | undefined,
    proof: string | undefined,
  ) => Effect.Effect<boolean>;
  /** Answered or closed. What expired goes with them. */
  readonly esquecer: (requestIds: ReadonlyArray<string>) => Effect.Effect<void>;
}

export const abrirInteiros = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const pasta = path.join(stateDir, JOCA_REG_DIR);
  const ficheiro = path.join(pasta, FICHEIRO_DOS_INTEIROS);
  const nomeDaProva = (requestId: string, aparelho: string) =>
    [ficheiro, requestId, aparelho].join("\n");

  // No cause in the logs here: it may quote what the file holds.
  const ler = Effect.gen(function* () {
    if (!(yield* fileSystem.exists(ficheiro))) return {};
    return yield* lerTexto(yield* fileSystem.readFileString(ficheiro));
  }).pipe(
    Effect.catch(() =>
      Effect.logWarning("Could not read the whole requests; they can only be declined").pipe(
        Effect.as<Readonly<Record<string, Pedido>>>({}),
      ),
    ),
    Effect.zipWith(
      Clock.currentTimeMillis,
      (pedidos, agora) =>
        new Map(
          Object.entries(pedidos).filter(
            ([id, { text, expiresAt }]) =>
              !porEsquecer.get(ficheiro)?.has(id) &&
              (expiresAt === undefined || Date.parse(expiresAt) > agora) &&
              cabeNoCartao(text),
          ),
        ),
    ),
  );
  const gravar = (pedidos: ReadonlyMap<string, Pedido>) =>
    fileSystem.makeDirectory(pasta, { recursive: true, mode: 0o700 }).pipe(
      Effect.andThen(
        fileSystem.writeFileString(`${ficheiro}.tmp`, escreverTexto(Object.fromEntries(pedidos)), {
          mode: 0o600,
        }),
      ),
      Effect.andThen(fileSystem.rename(`${ficheiro}.tmp`, ficheiro)),
      Effect.andThen(Effect.sync(() => porEsquecer.delete(ficheiro))),
      // The text is never left aside.
      Effect.tapError(() =>
        fileSystem.remove(`${ficheiro}.tmp`, { force: true }).pipe(Effect.ignore),
      ),
    );

  const guardar: Inteiros["guardar"] = Effect.fn("JocaInteiros.guardar")(
    function* (requestId, pedido) {
      if (!cabeNoCartao(pedido.text)) return false;
      const pedidos = yield* ler;
      yield* gravar(pedidos.set(requestId, pedido));
      return true;
    },
    cadeado.withPermits(1),
    Effect.catch(() =>
      Effect.logWarning("Could not keep a whole request; it can only be declined").pipe(
        Effect.as(false),
      ),
    ),
  );

  const esquecer: Inteiros["esquecer"] = Effect.fn("JocaInteiros.esquecer")(
    function* (requestIds) {
      if (!(yield* fileSystem.exists(ficheiro))) return;
      // Before the write, which can fail: from here on `ler` leaves them out.
      porEsquecer.set(ficheiro, new Set([...(porEsquecer.get(ficheiro) ?? []), ...requestIds]));
      const pedidos = yield* ler;
      yield* gravar(pedidos).pipe(Effect.retry(DE_NOVO));
      for (const [nome, prova] of provas) {
        if (prova.ficheiro === ficheiro && !pedidos.has(prova.requestId)) provas.delete(nome);
      }
    },
    cadeado.withPermits(1),
    Effect.catch(() => Effect.logWarning("Could not forget an answered request")),
  );

  const mostrar: Inteiros["mostrar"] = Effect.fn("JocaInteiros.mostrar")(function* (
    requestId,
    aparelho,
  ) {
    const pedido = (yield* ler).get(requestId);
    if (pedido === undefined) return null;
    const nome = nomeDaProva(requestId, aparelho);
    const proof = provas.get(nome)?.proof ?? (yield* random.uuidV4().pipe(Effect.orDie));
    provas.set(nome, { ficheiro, requestId, proof });
    return { text: pedido.text, proof };
  }, cadeado.withPermits(1));

  return {
    guardar,
    escondidos: Effect.map(
      ler,
      (pedidos) => new Map([...pedidos].map(([id, { hidden }]) => [id, hidden] as const)),
    ),
    mostrar,
    provado: (requestId, aparelho, proof) =>
      Effect.map(
        ler,
        (pedidos) =>
          pedidos.has(requestId) &&
          aparelho !== undefined &&
          proof !== undefined &&
          provas.get(nomeDaProva(requestId, aparelho))?.proof === proof,
      ),
    esquecer,
  } satisfies Inteiros;
});
