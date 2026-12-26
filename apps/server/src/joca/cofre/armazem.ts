// JOCA: COFRE-SRV — os ficheiros do cofre em <stateDir>/joca-cofre/ (pasta 0700, ficheiros 0600):
// `cofre.bin` cifrado inteiro (com `cofre.bin.anterior` de reserva), `maquina.json` e
// `pagamentos.json` em claro (sem segredos). Escrita: temporário + rename sob um cadeado do módulo.
// Um `cofre.bin` que a chave não abre nunca se reescreve (falha fechada).
import {
  EnvironmentId,
  JocaPayFields,
  JocaPersonalValues,
  JocaVaultError,
  P256PublicJwk,
  ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

// oxlint-disable-next-line effecttsgo/node-builtin-import -- A digest of the vault file.
import * as NodeCrypto from "node:crypto";

import { abrirCofre, selarCofre } from "./cifra.ts";
import { identidadeDe, novaChaveDeMaquina } from "./pedidos.ts";
import { KDF_DA_FRASE } from "./recuperacao/frase.ts";
import type { CofreGuardado, PagamentoGuardado } from "./tipos.ts";

const FICHEIRO_COFRE = "cofre.bin";
const FICHEIRO_ANTERIOR = "cofre.bin.anterior";
const FICHEIRO_MAQUINA = "maquina.json";
/** What a restore puts in the folder: the vault, and that it is kept here. */
export const FICHEIROS_DO_COFRE = [FICHEIRO_COFRE, FICHEIRO_MAQUINA] as const;
const FICHEIRO_CASA = "casa.json";
const FICHEIRO_PAGAMENTOS = "pagamentos.json";
const FICHEIRO_CHAVE = "chave-deste-servidor.bin";
const FICHEIRO_CHEGADA = "chegada.bin";
const FICHEIRO_IDENTIDADE = "identidade.bin";
/** Marks a machine key kept where there is no vault key to seal it with (a server without an app). */
const IDENTIDADE_CLARA = "JIDC1";
/** A whole earlier vault, kept when another took its place. */
const POSTO_DE_LADO = /^cofre\.bin\.antes-da-(?:mudanca|reposicao)/;
const MAX_PAGAMENTOS = 200;
const FECHADOS_MS = 90 * 24 * 60 * 60 * 1000;

// One per process: several layer graphs may each build the vault, and all write one folder.
const cadeado = Semaphore.makeUnsafe(1);

const Campo = Schema.Struct({
  selector: Schema.String,
  origin: Schema.String,
  format: Schema.optionalKey(Schema.String),
});

const Totp = Schema.Struct({
  chave: Schema.String,
  algoritmo: Schema.Literals(["sha1", "sha256", "sha512"]),
  digitos: Schema.Number,
  periodo: Schema.Number,
});

const ItemComum = {
  id: Schema.String,
  label: Schema.String,
  sites: Schema.Array(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  anteriores: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        vid: Schema.optionalKey(Schema.String),
        ate: Schema.String,
        label: Schema.String,
        sites: Schema.Array(Schema.String),
        valor: Schema.optionalKey(Schema.String),
        totp: Schema.optionalKey(Totp),
        dados: Schema.optionalKey(JocaPersonalValues),
      }),
    ),
  ),
};

const CofreSchema = Schema.Struct({
  versao: Schema.Literal(1),
  cofreId: Schema.String,
  criadoEm: Schema.String,
  par: Schema.Struct({ privadaPkcs8: Schema.String }),
  logins: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      origin: Schema.String,
      username: Schema.String,
      password: Schema.String,
      createdAt: Schema.Number,
      updatedAt: Schema.Number,
      lastUsedAt: Schema.optionalKey(Schema.Number),
      nota: Schema.optionalKey(Schema.String),
      reserva: Schema.optionalKey(Schema.Boolean),
      anteriores: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            vid: Schema.optionalKey(Schema.String),
            ate: Schema.Number,
            username: Schema.String,
            password: Schema.String,
            nota: Schema.optionalKey(Schema.String),
          }),
        ),
      ),
    }),
  ),
  nunca: Schema.Array(Schema.String),
  cartoes: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      label: Schema.String,
      brand: Schema.String,
      last4: Schema.String,
      expMonth: Schema.Number,
      expYear: Schema.Number,
      holder: Schema.String,
      number: Schema.String,
      cvc: Schema.String,
      rev: Schema.Number,
      createdAt: Schema.String,
      updatedAt: Schema.String,
    }),
  ),
  aprovadores: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      label: Schema.String,
      platform: Schema.Literals(["desktop", "android", "ios"]),
      publicKeyJwk: P256PublicJwk,
      createdAt: Schema.String,
    }),
  ),
  itens: Schema.optionalKey(
    Schema.Array(
      Schema.Union([
        Schema.Struct({
          ...ItemComum,
          kind: Schema.Literal("totp"),
          totp: Totp,
        }),
        Schema.Struct({
          ...ItemComum,
          kind: Schema.Literals(["pin", "apiKey"]),
          valor: Schema.String,
        }),
        Schema.Struct({
          ...ItemComum,
          kind: Schema.Literal("personal"),
          dados: JocaPersonalValues,
        }),
      ]),
    ),
  ),
  recuperacao: Schema.optionalKey(
    Schema.Struct({
      chaveDasCopias: Schema.String,
      embrulho: Schema.Struct({
        kdf: Schema.Literal(KDF_DA_FRASE),
        sal: Schema.String,
        chave: Schema.String,
      }),
      confirmadaEm: Schema.String,
    }),
  ),
  moradas: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ maquina: EnvironmentId, nome: Schema.String, ate: Schema.String }),
    ),
  ),
});
const CofreJson = Schema.fromJsonString(CofreSchema);
const decodeCofre = Schema.decodeSync(CofreJson);
const encodeCofre = Schema.encodeEffect(CofreJson);

/** The whole vault as text, for a sealed copy or a move. */
export const textoDoCofre = Schema.encodeSync(CofreJson);
/** Throws when it is not a vault; the caller hides why (it quotes the content). */
export const cofreDoTexto = (texto: string): CofreGuardado => decodeCofre(texto);

const Maquina = Schema.Struct({ versao: Schema.Literal(1), host: Schema.NullOr(EnvironmentId) });
const MaquinaJson = Schema.fromJsonString(Maquina);
const decodeMaquina = Schema.decodeEffect(MaquinaJson);
const encodeMaquina = Schema.encodeEffect(MaquinaJson);

const Pagamento = Schema.Struct({
  id: Schema.String,
  threadId: ThreadId,
  tabId: Schema.String,
  cardId: Schema.String,
  cardRev: Schema.Number,
  amountMinor: Schema.Number,
  currency: Schema.String,
  merchant: Schema.String,
  preparacao: Schema.NullOr(
    Schema.Struct({
      pageOrigin: Schema.String,
      documento: Schema.String,
      campos: Schema.Struct({
        number: Campo,
        expiry: Schema.optionalKey(Campo),
        expiryMonth: Schema.optionalKey(Campo),
        expiryYear: Schema.optionalKey(Campo),
        cvc: Schema.optionalKey(Campo),
        holder: Schema.optionalKey(Campo),
      }),
      submit: Schema.Struct({ ...Campo.fields, nome: Schema.String }),
    }),
  ),
  refs: Schema.Struct({ fields: JocaPayFields, submit: Schema.String }),
  nonce: Schema.String,
  estado: Schema.Literals([
    "aberto",
    "pausado",
    "aprovado",
    "a-entrar",
    "submetido",
    "incerto",
    "falhou",
    "recusado",
    "expirou",
    "recusado-limites",
  ]),
  noticeId: Schema.NullOr(Schema.String),
  criadoEm: Schema.String,
  expiraEm: Schema.String,
  decididoPor: Schema.optionalKey(Schema.String),
  detalhe: Schema.optionalKey(Schema.String),
});
const PagamentosJson = Schema.fromJsonString(
  Schema.Struct({ versao: Schema.Literal(1), pagamentos: Schema.Array(Pagamento) }),
);
const decodePagamentos = Schema.decodeEffect(PagamentosJson);
const encodePagamentos = Schema.encodeEffect(PagamentosJson);

export type LeituraDoCofre =
  | { readonly _tag: "Vazio" }
  | { readonly _tag: "Aberto"; readonly cofre: CofreGuardado }
  | { readonly _tag: "Ilegivel" };

const erroIo = (detail: string) => new JocaVaultError({ reason: "io", detail });

const caminhos = Effect.fn("JocaCofre.caminhos")(function* (pasta: string) {
  const path = yield* Path.Path;
  return {
    cofre: path.join(pasta, FICHEIRO_COFRE),
    anterior: path.join(pasta, FICHEIRO_ANTERIOR),
    maquina: path.join(pasta, FICHEIRO_MAQUINA),
    casa: path.join(pasta, FICHEIRO_CASA),
    pagamentos: path.join(pasta, FICHEIRO_PAGAMENTOS),
    chave: path.join(pasta, FICHEIRO_CHAVE),
    chegada: path.join(pasta, FICHEIRO_CHEGADA),
    identidade: path.join(pasta, FICHEIRO_IDENTIDADE),
  };
});

const lerBytes = (caminho: string) =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fileSystem) => fileSystem.readFile(caminho)),
    Effect.asSome,
    Effect.catchIf(
      (error) => error._tag === "PlatformError" && error.reason._tag === "NotFound",
      () => Effect.succeedNone,
    ),
  );

const abrir = (chave: Uint8Array, bytes: Uint8Array): LeituraDoCofre => {
  try {
    const cofre = decodeCofre(abrirCofre(chave, bytes));
    return { _tag: "Aberto", cofre };
  } catch {
    return { _tag: "Ilegivel" };
  }
};

/** Missing → the reserve copy, then empty. Unreadable (wrong key, changed bytes, I/O) → `Ilegivel`. */
export const lerCofre = Effect.fn("JocaCofre.lerCofre")(
  function* (pasta: string, chave: Uint8Array) {
    const ficheiros = yield* caminhos(pasta);
    const atual = yield* lerBytes(ficheiros.cofre);
    if (Option.isSome(atual)) return abrir(chave, atual.value);
    const anterior = yield* lerBytes(ficheiros.anterior);
    return Option.isSome(anterior) ? abrir(chave, anterior.value) : ({ _tag: "Vazio" } as const);
  },
  (effect) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("JOCA could not read the vault file", { cause }).pipe(
          Effect.as<LeituraDoCofre>({ _tag: "Ilegivel" }),
        ),
      ),
    ),
);

const escrever = Effect.fn("JocaCofre.escrever")(function* (
  pasta: string,
  caminho: string,
  bytes: Uint8Array,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const temporario = `${caminho}.${yield* random.uuidV4()}.tmp`;
  yield* fileSystem.makeDirectory(pasta, { recursive: true, mode: 0o700 });
  yield* Effect.scoped(
    Effect.gen(function* () {
      const ficheiro = yield* fileSystem.open(temporario, { flag: "wx", mode: 0o600 });
      yield* ficheiro.writeAll(bytes);
      yield* ficheiro.sync;
    }),
  ).pipe(
    Effect.andThen(mudarNome(pasta, temporario, caminho)),
    Effect.tapError(() => fileSystem.remove(temporario).pipe(Effect.ignore)),
  );
});

/** The new name also reaches the disk: without it a power cut may bring the old file back. */
const mudarNome = Effect.fn("JocaCofre.mudarNome")(function* (
  pasta: string,
  de: string,
  para: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  yield* fileSystem.rename(de, para);
  // Windows opens no folder to sync; NTFS keeps its own journal of names.
  yield* Effect.scoped(
    fileSystem.open(pasta, { flag: "r" }).pipe(Effect.flatMap((aberta) => aberta.sync)),
  ).pipe(Effect.ignore);
});

/** Refuses (and writes nothing) when the file on disk does not open with this key. */
export const gravarCofre = Effect.fn("JocaCofre.gravarCofre")(
  function* (pasta: string, chave: Uint8Array, cofre: CofreGuardado) {
    const ficheiros = yield* caminhos(pasta);
    const atual = yield* lerBytes(ficheiros.cofre);
    if (Option.isSome(atual)) {
      if (abrir(chave, atual.value)._tag !== "Aberto") {
        return yield* new JocaVaultError({
          reason: "unreadable",
          detail: "The vault file does not open with this key; nothing was written.",
        });
      }
      yield* escrever(pasta, ficheiros.anterior, atual.value).pipe(
        Effect.catchCause(() => Effect.logWarning("JOCA could not keep the previous vault file")),
      );
    }
    const json = yield* encodeCofre(cofre);
    yield* escrever(pasta, ficheiros.cofre, selarCofre(chave, json));
  },
  (effect) =>
    effect.pipe(
      Effect.catchTags({
        SchemaError: () => Effect.fail(erroIo("Could not encode the vault.")),
        PlatformError: () => Effect.fail(erroIo("Could not write the vault.")),
      }),
      cadeado.withPermits(1),
    ),
);

const comoErroIo =
  (detail: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.mapError(() => erroIo(detail)),
      cadeado.withPermits(1),
    );

/**
 * The key to use: the desktop app's, or this server's own where there is no desktop app (a VPS).
 * When both exist, the one that opens the vault here.
 */
export const escolherChave = Effect.fn("JocaCofre.escolherChave")(function* (
  pasta: string,
  doArranque: Uint8Array | undefined,
) {
  const ficheiros = yield* caminhos(pasta);
  const lida = yield* lerBytes(ficheiros.chave).pipe(Effect.orElseSucceed(() => Option.none()));
  const propria = Option.isSome(lida) && lida.value.length === 32 ? lida.value : undefined;
  if (doArranque === undefined || propria === undefined) return doArranque ?? propria;
  const leitura = yield* lerCofre(pasta, doArranque);
  if (leitura._tag !== "Ilegivel") return doArranque;
  return (yield* lerCofre(pasta, propria))._tag === "Aberto" ? propria : doArranque;
});

/**
 * This server's own key, made the first time a vault arrives where no desktop app gives one. It is
 * a 0600 file next to the vault: whoever can read this account's files can open it.
 */
export const criarChavePropria = Effect.fn("JocaCofre.criarChavePropria")(function* (
  pasta: string,
) {
  const ficheiros = yield* caminhos(pasta);
  const lida = yield* lerBytes(ficheiros.chave);
  if (Option.isSome(lida) && lida.value.length === 32) return lida.value;
  const chave = yield* (yield* SecureRandom.SecureRandom).randomBytes(32);
  yield* escrever(pasta, ficheiros.chave, chave);
  return chave;
}, comoErroIo("Could not create this server's vault key."));

/**
 * This machine's own key (`pedidos.ts`), made the first time it is needed and sealed like the vault.
 * It never goes in a backup nor along with a vault that moves. Fails without the key that sealed it;
 * one that another key sealed is kept aside and a new one starts.
 */
export const lerIdentidade = Effect.fn("JocaCofre.lerIdentidade")(function* (
  pasta: string,
  chave: Uint8Array | undefined,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const ficheiros = yield* caminhos(pasta);
  const gravar = (privada: string) =>
    escrever(
      pasta,
      ficheiros.identidade,
      chave === undefined
        ? new TextEncoder().encode(IDENTIDADE_CLARA + privada)
        : selarCofre(chave, privada),
    );
  const lida = yield* lerBytes(ficheiros.identidade);
  if (Option.isSome(lida)) {
    const texto = new TextDecoder().decode(lida.value);
    const clara = texto.startsWith(IDENTIDADE_CLARA);
    if (!clara && chave === undefined)
      return yield* erroIo("No key opens this machine's identity.");
    const guardada = yield* Effect.option(
      Effect.try({
        try: () => {
          const privada = clara
            ? texto.slice(IDENTIDADE_CLARA.length)
            : abrirCofre(chave!, lida.value);
          return { privada, identidade: identidadeDe(privada) };
        },
        catch: () => "unreadable" as const,
      }),
    );
    if (Option.isSome(guardada)) {
      if (clara && chave !== undefined) yield* gravar(guardada.value.privada);
      return guardada.value.identidade;
    }
    const random = yield* SecureRandom.SecureRandom;
    yield* fileSystem.rename(
      ficheiros.identidade,
      `${ficheiros.identidade}.nao-abre-${yield* random.uuidV4()}`,
    );
  }
  const privada = novaChaveDeMaquina();
  yield* gravar(privada);
  return identidadeDe(privada);
}, comoErroIo("Could not read this machine's identity."));

/**
 * True when a vault that arrives would push something out: one with content, or one that does not
 * open here (nobody can say what is in it).
 */
export const cofreOcupado = Effect.fn("JocaCofre.cofreOcupado")(
  function* (
    pasta: string,
    chave: Uint8Array | undefined,
    temConteudo: (cofre: CofreGuardado) => boolean,
  ) {
    if (chave !== undefined) {
      const leitura = yield* lerCofre(pasta, chave);
      return (
        leitura._tag === "Ilegivel" || (leitura._tag === "Aberto" && temConteudo(leitura.cofre))
      );
    }
    const ficheiros = yield* caminhos(pasta);
    return (
      Option.isSome(yield* lerBytes(ficheiros.cofre)) ||
      Option.isSome(yield* lerBytes(ficheiros.anterior))
    );
  },
  (effect) => effect.pipe(Effect.orElseSucceed(() => true)),
);

/** Keeps what is here under `nome`, whatever it is (even a vault that does not open). */
const porDeLado = Effect.fn("JocaCofre.porDeLado")(function* (pasta: string, nome: string) {
  const path = yield* Path.Path;
  const ficheiros = yield* caminhos(pasta);
  let atual = yield* lerBytes(ficheiros.cofre);
  if (Option.isNone(atual)) atual = yield* lerBytes(ficheiros.anterior);
  if (Option.isSome(atual)) yield* escrever(pasta, path.join(pasta, nome), atual.value);
});

const semAnterior = Effect.fn("JocaCofre.semAnterior")(function* (pasta: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  yield* fileSystem.remove((yield* caminhos(pasta)).anterior, { force: true });
});

/** A restored vault, sealed and ready to take the place of the one here at the next start. */
export const prepararCofre = Effect.fn("JocaCofre.prepararCofre")(function* (
  pasta: string,
  chave: Uint8Array,
  cofre: CofreGuardado,
) {
  const ficheiros = yield* caminhos(pasta);
  yield* escrever(pasta, ficheiros.cofre, selarCofre(chave, yield* encodeCofre(cofre)));
  const maquina = yield* encodeMaquina({ versao: 1, host: null });
  yield* escrever(pasta, ficheiros.maquina, new TextEncoder().encode(maquina));
}, comoErroIo("Could not write the vault."));

/**
 * The owner uses another machine's copy. First the one here is copied aside and the copy read back;
 * only then may the home change, and `largarCofreDaqui` comes last.
 */
export const copiarCofreParaLado = Effect.fn("JocaCofre.copiarCofreParaLado")(function* (
  pasta: string,
  guardarComo: string,
) {
  const path = yield* Path.Path;
  const ficheiros = yield* caminhos(pasta);
  yield* porDeLado(pasta, guardarComo);
  const atual = yield* lerBytes(ficheiros.cofre);
  const daqui = Option.isSome(atual) ? atual : yield* lerBytes(ficheiros.anterior);
  const copia = yield* lerBytes(path.join(pasta, guardarComo));
  if (
    Option.isNone(daqui) ||
    Option.isNone(copia) ||
    !Buffer.from(copia.value).equals(daqui.value)
  ) {
    return yield* erroIo("The copy of this machine's vault did not reach the disk.");
  }
}, comoErroIo("Could not put this machine's vault aside."));

export const largarCofreDaqui = Effect.fn("JocaCofre.largarCofreDaqui")(function* (pasta: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  yield* fileSystem.remove((yield* caminhos(pasta)).cofre, { force: true });
  yield* semAnterior(pasta);
}, comoErroIo("Could not remove this machine's vault."));

const impressaoDe = (bytes: Uint8Array) =>
  NodeCrypto.createHash("sha256").update(bytes).digest("base64url");

/** The exact file the vault is read from, or null without one. */
export const impressaoDoCofre = Effect.fn("JocaCofre.impressaoDoCofre")(function* (pasta: string) {
  const ficheiros = yield* caminhos(pasta);
  const atual = yield* lerBytes(ficheiros.cofre);
  const bytes = Option.isSome(atual) ? atual : yield* lerBytes(ficheiros.anterior);
  return Option.isNone(bytes) ? null : impressaoDe(bytes.value);
}, comoErroIo("Could not read the vault."));

/**
 * A vault that moved away: it and its previous version leave. Only the exact file that was handed
 * over (`entregue`) is ever removed, whoever asks: any other one stays in the folder, sealed, and this
 * answers `outro`. The file leaves its place before it is compared, so nothing can swap it in between.
 */
export const apagarCofre = Effect.fn("JocaCofre.apagarCofre")(function* (
  pasta: string,
  entregue: string | undefined,
) {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const ficheiros = yield* caminhos(pasta);
  const eOEntregue = (caminho: string) =>
    lerBytes(caminho).pipe(
      Effect.map((bytes) => Option.isSome(bytes) && impressaoDe(bytes.value) === entregue),
      Effect.orElseSucceed(() => false),
    );
  const tirarDoLugar = Effect.fn("JocaCofre.tirarDoLugar")(function* (caminho: string) {
    if (!(yield* fileSystem.exists(caminho))) return null;
    const deLado = `${ficheiros.cofre}.antes-da-mudanca-${yield* random.uuidV4()}`;
    yield* mudarNome(pasta, caminho, deLado);
    return deLado;
  });
  const tirado = yield* tirarDoLugar(ficheiros.cofre);
  // Also one an earlier try took from its place and did not get to remove.
  const entregues: Array<string> = [];
  for (const nome of yield* fileSystem.readDirectory(pasta)) {
    const caminho = path.join(pasta, nome);
    if (/^cofre\.bin.*\.tmp$/.test(nome)) yield* fileSystem.remove(caminho, { force: true });
    else if (nome.startsWith(`${FICHEIRO_COFRE}.antes-da-mudanca-`) && (yield* eOEntregue(caminho)))
      entregues.push(caminho);
  }
  let outro = tirado !== null && !entregues.includes(tirado);
  if (entregues.length > 0 && !outro) {
    yield* fileSystem.remove(ficheiros.anterior, { force: true });
  } else {
    const anterior = yield* tirarDoLugar(ficheiros.anterior);
    if (anterior !== null) {
      if (yield* eOEntregue(anterior)) entregues.push(anterior);
      else outro = true;
    }
  }
  for (const caminho of entregues) yield* fileSystem.remove(caminho, { force: true });
  return outro ? ("outro" as const) : ("apagado" as const);
}, comoErroIo("Could not remove the vault that moved."));

/** How many whole vaults were kept aside here with something in them, or that do not open. */
export const contarPostosDeLado = Effect.fn("JocaCofre.contarPostosDeLado")(function* (
  pasta: string,
  chave: Uint8Array | undefined,
  temConteudo: (cofre: CofreGuardado) => boolean,
) {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  let quantos = 0;
  for (const nome of yield* fileSystem.readDirectory(pasta)) {
    if (!POSTO_DE_LADO.test(nome) || nome.endsWith(".tmp")) continue;
    const bytes = yield* lerBytes(path.join(pasta, nome));
    if (Option.isNone(bytes)) continue;
    const leitura = chave === undefined ? null : abrir(chave, bytes.value);
    if (leitura?._tag !== "Aberto" || temConteudo(leitura.cofre)) quantos += 1;
  }
  return quantos;
}, comoErroIo("Could not look for the vaults kept aside."));

/**
 * A vault kept aside that opens with this machine's key; null for any other name or file. With
 * `semCasa` (this machine no longer keeps the vault) its `cofre.bin` is one too.
 */
export const lerPostoDeLado = Effect.fn("JocaCofre.lerPostoDeLado")(function* (
  pasta: string,
  chave: Uint8Array,
  nome: string,
  semCasa = false,
) {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  // Only a name read from the folder itself: never a path someone sends.
  if (!(yield* fileSystem.readDirectory(pasta)).includes(nome)) return null;
  const ficado = semCasa && nome === FICHEIRO_COFRE;
  if (!ficado && (!POSTO_DE_LADO.test(nome) || nome.endsWith(".tmp"))) return null;
  const caminho = path.join(pasta, nome);
  const bytes = yield* lerBytes(caminho);
  if (Option.isNone(bytes)) return null;
  const leitura = abrir(chave, bytes.value);
  if (leitura._tag !== "Aberto") return null;
  const { mtime } = yield* fileSystem.stat(caminho);
  const guardadoEm = Option.match(mtime, { onNone: () => 0, onSome: (data) => data.getTime() });
  return { cofre: leitura.cofre, guardadoEm };
}, comoErroIo("Could not read the vault kept aside."));

/**
 * The names of the vaults kept aside, for `lerPostoDeLado`. With `semCasa`, a `cofre.bin` that stayed
 * behind is one of them, unless a copy of that very file is already there.
 */
export const nomesPostosDeLado = Effect.fn("JocaCofre.nomesPostosDeLado")(function* (
  pasta: string,
  semCasa: boolean,
) {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  if (!(yield* fileSystem.exists(pasta))) return [];
  const nomes = (yield* fileSystem.readDirectory(pasta)).filter(
    (nome) => POSTO_DE_LADO.test(nome) && !nome.endsWith(".tmp"),
  );
  if (!semCasa) return nomes;
  const ficado = yield* lerBytes((yield* caminhos(pasta)).cofre);
  if (Option.isNone(ficado)) return nomes;
  for (const nome of nomes) {
    const copia = yield* lerBytes(path.join(pasta, nome));
    if (Option.isSome(copia) && Buffer.from(copia.value).equals(ficado.value)) return nomes;
  }
  return [...nomes, FICHEIRO_COFRE];
}, comoErroIo("Could not look for the vaults kept aside."));

/** A vault that arrived, sealed with this machine's key and read back; it is not in use yet. */
export const gravarChegada = Effect.fn("JocaCofre.gravarChegada")(function* (
  pasta: string,
  chave: Uint8Array,
  cofre: CofreGuardado,
) {
  const ficheiros = yield* caminhos(pasta);
  const json = yield* encodeCofre(cofre);
  yield* escrever(pasta, ficheiros.chegada, selarCofre(chave, json));
  const relido = yield* lerBytes(ficheiros.chegada);
  if (Option.isNone(relido) || abrirCofre(chave, relido.value) !== json) {
    return yield* erroIo("The vault that arrived was not saved whole.");
  }
}, comoErroIo("Could not save the vault that arrived."));

/** `chegada.bin` or `cofre.bin` itself. A disk that fails is an error, not an unreadable vault. */
export const lerParaConfirmar = Effect.fn("JocaCofre.lerParaConfirmar")(function* (
  pasta: string,
  chave: Uint8Array,
  qual: "chegada" | "cofre",
) {
  const bytes = yield* lerBytes((yield* caminhos(pasta))[qual]);
  return Option.isSome(bytes) ? abrir(chave, bytes.value) : ({ _tag: "Vazio" } as const);
}, comoErroIo("Could not read the vault that arrived."));

/** An arrival in use that does not open leaves its place, and stays in the folder. */
export const tirarCofreIlegivel = Effect.fn("JocaCofre.tirarCofreIlegivel")(function* (
  pasta: string,
) {
  const random = yield* SecureRandom.SecureRandom;
  const { cofre } = yield* caminhos(pasta);
  yield* mudarNome(pasta, cofre, `${cofre}.antes-da-mudanca-${yield* random.uuidV4()}`);
}, comoErroIo("Could not put aside the vault that arrived."));

/** Puts the arrival in use. Safe to run again: without `chegada.bin` it was already done. */
export const usarChegada = Effect.fn("JocaCofre.usarChegada")(function* (pasta: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const ficheiros = yield* caminhos(pasta);
  if (!(yield* fileSystem.exists(ficheiros.chegada))) return;
  const random = yield* SecureRandom.SecureRandom;
  yield* porDeLado(pasta, `cofre.bin.antes-da-mudanca-${yield* random.uuidV4()}`);
  yield* mudarNome(pasta, ficheiros.chegada, ficheiros.cofre);
  yield* semAnterior(pasta);
}, comoErroIo("Could not put the vault that arrived in use."));

export const largarChegada = Effect.fn("JocaCofre.largarChegada")(function* (pasta: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  yield* fileSystem.remove((yield* caminhos(pasta)).chegada, { force: true });
}, comoErroIo("Could not remove the vault that arrived."));

/** A small clear file next to the vault (no secrets), such as the state of a move. */
export const ficheiroClaro = <A, I>(nome: string, schema: Schema.Codec<A, I>) => {
  const json = Schema.fromJsonString(schema);
  const decode = Schema.decodeEffect(json);
  const encode = Schema.encodeEffect(json);
  const caminhoDe = (pasta: string) => Path.Path.pipe(Effect.map((path) => path.join(pasta, nome)));
  return {
    /** Fails when it is there and does not read: guessing could lose a vault. */
    ler: Effect.fn("JocaCofre.lerFicheiroClaro")(
      function* (pasta: string) {
        const bytes = yield* lerBytes(yield* caminhoDe(pasta));
        return Option.isNone(bytes) ? null : yield* decode(new TextDecoder().decode(bytes.value));
      },
      comoErroIo(`Could not read ${nome}.`),
    ),
    gravar: (pasta: string, valor: A) =>
      Effect.all([caminhoDe(pasta), encode(valor)]).pipe(
        Effect.flatMap(([caminho, texto]) =>
          escrever(pasta, caminho, new TextEncoder().encode(texto)),
        ),
        comoErroIo(`Could not write ${nome}.`),
      ),
    apagar: (pasta: string) =>
      Effect.all([caminhoDe(pasta), FileSystem.FileSystem]).pipe(
        Effect.flatMap(([caminho, fileSystem]) => fileSystem.remove(caminho, { force: true })),
        comoErroIo(`Could not remove ${nome}.`),
      ),
  };
};

/** Starts a sealed file that is in clear, as a machine key is where no vault key exists. */
const FECHADO_CLARO = "JCLR1";

/** Names from the vault, never values: sealed like it, or in clear where this machine has no key. */
export const ficheiroFechado = <A, I>(nome: string, schema: Schema.Codec<A, I>) => {
  const json = Schema.fromJsonString(schema);
  const decode = Schema.decodeSync(json);
  const encode = Schema.encodeEffect(json);
  const caminhoDe = (pasta: string) => Path.Path.pipe(Effect.map((path) => path.join(pasta, nome)));
  return {
    /** One that does not open here is kept aside, and a new one starts. */
    ler: Effect.fn("JocaCofre.lerFicheiroFechado")(
      function* (pasta: string, chave: Uint8Array | undefined) {
        const caminho = yield* caminhoDe(pasta);
        const bytes = yield* lerBytes(caminho);
        if (Option.isNone(bytes)) return null;
        const lido = yield* Effect.option(
          Effect.try({
            try: () => {
              const texto = new TextDecoder().decode(bytes.value);
              return decode(
                texto.startsWith(FECHADO_CLARO)
                  ? texto.slice(FECHADO_CLARO.length)
                  : abrirCofre(chave!, bytes.value),
              );
            },
            catch: () => "unreadable" as const,
          }),
        );
        if (Option.isSome(lido)) return lido.value;
        const random = yield* SecureRandom.SecureRandom;
        yield* mudarNome(pasta, caminho, `${caminho}.nao-abre-${yield* random.uuidV4()}`);
        return null;
      },
      comoErroIo(`Could not read ${nome}.`),
    ),
    gravar: Effect.fn("JocaCofre.gravarFicheiroFechado")(
      function* (pasta: string, chave: Uint8Array | undefined, valor: A) {
        const texto = yield* encode(valor);
        yield* escrever(
          pasta,
          yield* caminhoDe(pasta),
          chave === undefined
            ? new TextEncoder().encode(FECHADO_CLARO + texto)
            : selarCofre(chave, texto),
        );
      },
      comoErroIo(`Could not write ${nome}.`),
    ),
  };
};

// JOCA: JOCA-CHEFE — `escolhida`: the owner chose (the file exists and reads). No file (or an
// unreadable one) → this machine keeps the vault, not chosen.
export const lerEscolhaDaMaquina = Effect.fn("JocaCofre.lerEscolhaDaMaquina")(
  function* (pasta: string) {
    const ficheiros = yield* caminhos(pasta);
    const texto = yield* lerBytes(ficheiros.maquina);
    if (Option.isNone(texto)) return { host: null, escolhida: false };
    const lido = yield* decodeMaquina(new TextDecoder().decode(texto.value));
    return { host: lido.host, escolhida: true };
  },
  (effect) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("JOCA could not read the vault machine; using this one", {
          cause,
        }).pipe(Effect.as({ host: null, escolhida: false })),
      ),
    ),
);

/** No file (or an unreadable one) → this machine keeps the vault. */
export const lerMaquina = (pasta: string) =>
  lerEscolhaDaMaquina(pasta).pipe(Effect.map((escolha) => escolha.host));

export const gravarMaquina = Effect.fn("JocaCofre.gravarMaquina")(
  function* (pasta: string, host: EnvironmentId | null) {
    const ficheiros = yield* caminhos(pasta);
    const json = yield* encodeMaquina({ versao: 1, host });
    yield* escrever(pasta, ficheiros.maquina, new TextEncoder().encode(json));
  },
  (effect) =>
    effect.pipe(
      Effect.mapError(() => erroIo("Could not write the vault machine.")),
      cadeado.withPermits(1),
    ),
);

// JOCA: JOCA-CASA — JOCA's home, chosen apart from the vault (`casa.json`). Without that file
// JOCA lives with the vault, as before the split.
export const lerEscolhaDaCasa = Effect.fn("JocaCofre.lerEscolhaDaCasa")(
  function* (pasta: string) {
    const ficheiros = yield* caminhos(pasta);
    const texto = yield* lerBytes(ficheiros.casa);
    if (Option.isNone(texto)) return yield* lerEscolhaDaMaquina(pasta);
    const lido = yield* decodeMaquina(new TextDecoder().decode(texto.value));
    return { host: lido.host, escolhida: true };
  },
  (effect) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("JOCA could not read its home; using this machine", { cause }).pipe(
          Effect.as({ host: null, escolhida: false }),
        ),
      ),
    ),
);

export const gravarCasa = Effect.fn("JocaCofre.gravarCasa")(
  function* (pasta: string, host: EnvironmentId | null) {
    const ficheiros = yield* caminhos(pasta);
    const json = yield* encodeMaquina({ versao: 1, host });
    yield* escrever(pasta, ficheiros.casa, new TextEncoder().encode(json));
  },
  (effect) =>
    effect.pipe(
      Effect.mapError(() => erroIo("Could not write JOCA's home.")),
      cadeado.withPermits(1),
    ),
);

export const lerPagamentos = Effect.fn("JocaCofre.lerPagamentos")(
  function* (pasta: string) {
    const ficheiros = yield* caminhos(pasta);
    const texto = yield* lerBytes(ficheiros.pagamentos);
    if (Option.isNone(texto)) return [] as ReadonlyArray<PagamentoGuardado>;
    const lido = yield* decodePagamentos(new TextDecoder().decode(texto.value));
    return lido.pagamentos as ReadonlyArray<PagamentoGuardado>;
  },
  (effect) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("JOCA could not read its payment requests", { cause }).pipe(
          Effect.as([] as ReadonlyArray<PagamentoGuardado>),
        ),
      ),
    ),
);

const ABERTOS: ReadonlySet<PagamentoGuardado["estado"]> = new Set([
  "aberto",
  "pausado",
  "aprovado",
  "a-entrar",
]);

/** Closed requests older than 90 days leave; then the newest 200. */
export const podarPagamentos = (
  pagamentos: ReadonlyArray<PagamentoGuardado>,
  agoraMs: number,
): ReadonlyArray<PagamentoGuardado> =>
  pagamentos
    .filter(
      (pagamento) =>
        ABERTOS.has(pagamento.estado) || agoraMs - Date.parse(pagamento.criadoEm) <= FECHADOS_MS,
    )
    .slice(-MAX_PAGAMENTOS);

export const gravarPagamentos = Effect.fn("JocaCofre.gravarPagamentos")(
  function* (pasta: string, pagamentos: ReadonlyArray<PagamentoGuardado>) {
    const ficheiros = yield* caminhos(pasta);
    const json = yield* encodePagamentos({ versao: 1, pagamentos });
    yield* escrever(pasta, ficheiros.pagamentos, new TextEncoder().encode(json));
  },
  (effect) =>
    effect.pipe(
      Effect.mapError(() => erroIo("Could not write the payment requests.")),
      cadeado.withPermits(1),
    ),
);
