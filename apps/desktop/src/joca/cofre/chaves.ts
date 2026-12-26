// oxlint-disable effecttsgo/node-builtin-import -- A chave do aprovador assina ES256 com node:crypto.
// Joca Studio — COFRE-SRV: as chaves desta app de computador, em `<stateDir>/joca-cofre-chave.bin`
// cifrado com o safeStorage (a `Cifra` de cofre.ts): a chave do cofre do servidor (32 bytes,
// entregue no arranque do backend pelo fd 3) e a chave P-256 com que este computador aprova
// pagamentos, só usada depois da biometria (biometria.ts). Criadas uma vez; um ficheiro que não
// se lê nunca é reescrito.
import * as NodeCrypto from "node:crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import { type Cifra, cifraElectron, JocaCofreError } from "./cofre.ts";

const FILE_NAME = "joca-cofre-chave.bin";

const ChavesGuardadas = Schema.Struct({
  versao: Schema.Literal(1),
  chave: Schema.String,
  aprovador: Schema.Struct({
    id: Schema.String,
    privateJwk: Schema.Struct({
      kty: Schema.Literal("EC"),
      crv: Schema.Literal("P-256"),
      x: Schema.String,
      y: Schema.String,
      d: Schema.String,
    }),
  }),
});
type ChavesGuardadas = typeof ChavesGuardadas.Type;
const ChavesJson = Schema.fromJsonString(ChavesGuardadas);
const decodeChaves = Schema.decodeEffect(ChavesJson);
const encodeChaves = Schema.encodeEffect(ChavesJson);

const lock = Semaphore.makeUnsafe(1);
let carregadas: { readonly ficheiro: string; readonly chaves: ChavesGuardadas } | undefined;

const novasChaves = (): ChavesGuardadas => {
  const { privateKey } = NodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = privateKey.export({ format: "jwk" });
  return {
    versao: 1,
    chave: NodeCrypto.randomBytes(32).toString("base64"),
    aprovador: {
      id: NodeCrypto.randomUUID(),
      privateJwk: { kty: "EC", crv: "P-256", x: jwk.x!, y: jwk.y!, d: jwk.d! },
    },
  };
};

const disponivel = (cifra: Cifra) =>
  Effect.tryPromise({
    try: () => cifra.indisponivel(),
    catch: () => new JocaCofreError({ motivo: "indisponivel" }),
  }).pipe(
    Effect.flatMap((porque) =>
      porque === undefined
        ? Effect.void
        : Effect.fail(new JocaCofreError({ motivo: "indisponivel", detalhe: porque })),
    ),
  );

/** Lê as chaves (ou cria-as, só se o ficheiro não existe). Sem `cause` nos erros: levam a chave. */
export const chavesDoCofre = (cifra: Cifra, ficheiro: string) =>
  lock.withPermit(
    Effect.gen(function* () {
      if (carregadas?.ficheiro === ficheiro) return carregadas.chaves;
      const fileSystem = yield* FileSystem.FileSystem;
      yield* disponivel(cifra);
      const dados = yield* fileSystem.readFile(ficheiro).pipe(
        Effect.asSome,
        Effect.catchTags({
          PlatformError: (cause) =>
            cause.reason._tag === "NotFound"
              ? Effect.succeedNone
              : Effect.fail(new JocaCofreError({ motivo: "ilegivel" })),
        }),
      );
      let chaves: ChavesGuardadas;
      if (Option.isSome(dados)) {
        const texto = yield* Effect.tryPromise({
          try: () => cifra.decifrar(dados.value),
          catch: () => new JocaCofreError({ motivo: "ilegivel" }),
        });
        chaves = yield* decodeChaves(texto).pipe(
          // oxlint-disable-next-line t3code/require-error-cause -- JOCA: the cause can hold vault contents; the motive is enough
          Effect.mapError(() => new JocaCofreError({ motivo: "corrompido" })),
        );
      } else {
        chaves = novasChaves();
        const texto = yield* encodeChaves(chaves).pipe(
          // oxlint-disable-next-line t3code/require-error-cause -- JOCA: the cause can hold vault contents; the motive is enough
          Effect.mapError(() => new JocaCofreError({ motivo: "gravacao" })),
        );
        const cifrado = yield* Effect.tryPromise({
          try: () => cifra.cifrar(texto),
          catch: () => new JocaCofreError({ motivo: "gravacao" }),
        });
        const temporario = `${ficheiro}.${NodeCrypto.randomUUID()}.tmp`;
        // A pasta de estado já existe: a app cria-a antes de arrancar o backend.
        yield* fileSystem.writeFile(temporario, cifrado, { mode: 0o600 }).pipe(
          Effect.andThen(fileSystem.rename(temporario, ficheiro)),
          Effect.tapError(() => fileSystem.remove(temporario).pipe(Effect.ignore)),
          Effect.mapError(() => new JocaCofreError({ motivo: "gravacao" })),
        );
      }
      carregadas = { ficheiro, chaves };
      return chaves;
    }),
  );

const chavesDestaApp = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  return yield* chavesDoCofre(
    cifraElectron(environment.platform),
    environment.path.join(environment.stateDir, FILE_NAME),
  );
});

export const publicaDe = (chaves: ChavesGuardadas) => {
  const { kty, crv, x, y } = chaves.aprovador.privateJwk;
  return { kty, crv, x, y };
};

/**
 * Para o bootstrap do backend: a chave do cofre e a pública do aprovador. Sem safeStorage (ou com
 * o ficheiro ilegível) fica `undefined` e o servidor arranca com o cofre `sem-chave`.
 */
export const chavesParaArranque = chavesDestaApp.pipe(
  Effect.map((chaves) => ({
    chave: chaves.chave,
    aprovador: { id: chaves.aprovador.id, publicKeyJwk: publicaDe(chaves) },
  })),
  Effect.catchTags({
    JocaCofreError: (error) =>
      Effect.logWarning("joca.cofre: o servidor arranca sem a chave do cofre.", {
        motivo: error.motivo,
      }).pipe(Effect.as(undefined)),
  }),
);

/** ES256 (P-256 + SHA-256) com a assinatura em r‖s (64 bytes), em base64url. */
export const assinarCom = (chaves: ChavesGuardadas, desafio: string) => ({
  deviceId: chaves.aprovador.id,
  signature: NodeCrypto.sign("sha256", Buffer.from(desafio, "utf8"), {
    key: NodeCrypto.createPrivateKey({ key: chaves.aprovador.privateJwk, format: "jwk" }),
    dsaEncoding: "ieee-p1363",
  }).toString("base64url"),
});

/** Só depois da biometria (biometria.ts). */
export const assinar = (desafio: string) =>
  chavesDestaApp.pipe(Effect.map((chaves) => assinarCom(chaves, desafio)));

/** Só para testes. */
export const esquecerChaves = (): void => {
  carregadas = undefined;
};
