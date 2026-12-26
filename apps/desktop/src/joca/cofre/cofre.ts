// Joca Studio — U3/COFRE-SRV: as palavras-passe do browser interno vivem no cofre do servidor e a
// app pede-lhas pelo canal privado (servidor.ts). O `<stateDir>/joca-cofre.bin` antigo só se lê,
// para a migração. Uma palavra-passe só sai para o frame principal da sua origem ou para a app num
// «mostrar» que o dono confirma; nunca para logs nem para o agente.
import {
  DesktopFillLoginResult,
  type JocaCofreDesktopPedido,
  type JocaCofreDesktopResposta,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Electron from "electron";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- A random id for a picked file.
import * as NodeCrypto from "node:crypto";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import { makeIpcMethod } from "../../ipc/DesktopIpc.ts";
import {
  JOCA_COFRE_APAGAR_CHANNEL,
  JOCA_COFRE_APAGAR_FICHEIRO_CHANNEL,
  JOCA_COFRE_EDITAR_CHANNEL,
  JOCA_COFRE_ESCOLHER_FICHEIRO_CHANNEL,
  JOCA_COFRE_ESQUECER_NUNCA_CHANNEL,
  JOCA_COFRE_FOCO_CHANNEL,
  JOCA_COFRE_LISTAR_CHANNEL,
  JOCA_COFRE_MOSTRAR_CHANNEL,
  JOCA_COFRE_OFERTA_CHANNEL,
  JOCA_COFRE_PREENCHER_CHANNEL,
  JOCA_COFRE_PREENCHER_PEDIDO_CHANNEL,
  JOCA_COFRE_PREENCHIDO_CHANNEL,
  JOCA_COFRE_RESPONDER_OFERTA_CHANNEL,
  JOCA_COFRE_SUBMETIDO_CHANNEL,
  JOCA_COFRE_SUGESTAO_CHANNEL,
} from "./cofreChannel.ts";
import {
  type Alteracao,
  COFRE_VAZIO,
  type Cofre,
  CofreSchema,
  EntradaVisivelSchema,
  type Escolha,
  type CredencialImportada,
  juntarImportadas,
  origemDoRemetente,
  origemPreenchivel,
} from "./regras.ts";
import { pedirAoServidor } from "./servidor.ts";

const FILE_NAME = "joca-cofre.bin";
const MARCADOR = "joca-cofre.migrado.json";
const OFERTA_MS = 3 * 60_000;
const OFERTAS_MAX = 10;
const RESPOSTA_PAGINA = "5 seconds";
const MAX_CAMPO = 4096;
// O servidor recusa pedidos `importar` com mais (contrato `JocaCofreDesktopPedido`).
const IMPORTAR_MAX = 5000;

export class JocaCofreError extends Schema.TaggedError<JocaCofreError>()("JocaCofreError", {
  motivo: Schema.Literals([
    "indisponivel",
    "ilegivel",
    "corrompido",
    "gravacao",
    "nao-encontrada",
    "duplicada",
    "expirada",
    "cancelado",
    "invalida",
  ]),
  /** Porquê, em texto para o dono (nunca com valores do cofre). */
  detalhe: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Defect()),
}) {
  // A app lê o motivo da mensagem: o `invoke` do Electron só passa o texto do erro.
  override get message(): string {
    return `joca-cofre:${this.motivo}${this.detalhe === undefined ? "" : ` ${this.detalhe}`}`;
  }
}

/** A cifra do sistema; os testes passam uma falsa. */
export interface Cifra {
  /** `undefined` quando se pode cifrar; senão, o porquê. */
  readonly indisponivel: () => Promise<string | undefined>;
  readonly cifrar: (texto: string) => Promise<Uint8Array>;
  readonly decifrar: (dados: Uint8Array) => Promise<string>;
}

export const cifraElectron = (platform: NodeJS.Platform): Cifra => ({
  indisponivel: async () => {
    // `basic_text` cifra com uma chave fixa conhecida: na prática, em claro.
    if (platform === "linux" && Electron.safeStorage.getSelectedStorageBackend() === "basic_text") {
      return "The system has no keyring (basic_text), so passwords would be stored in the clear.";
    }
    return (await Electron.safeStorage.isAsyncEncryptionAvailable())
      ? undefined
      : "The system keychain (safeStorage) is unavailable.";
  },
  cifrar: (texto) => Electron.safeStorage.encryptStringAsync(texto),
  // `shouldReEncrypt` ignora-se: cada gravação volta a cifrar com a chave atual.
  decifrar: async (dados) =>
    (await Electron.safeStorage.decryptStringAsync(Buffer.from(dados))).result,
});

const CofreJson = Schema.fromJsonString(CofreSchema);
const decodeCofre = Schema.decodeEffect(CofreJson);
const encodeCofre = Schema.encodeEffect(CofreJson);
const writeLock = Semaphore.makeUnsafe(1);

const indisponivel = (cifra: Cifra) =>
  Effect.tryPromise({
    try: () => cifra.indisponivel(),
    catch: (cause) => new JocaCofreError({ motivo: "indisponivel", cause }),
  }).pipe(
    Effect.flatMap((porque) =>
      porque === undefined
        ? Effect.void
        : Effect.fail(new JocaCofreError({ motivo: "indisponivel", detalhe: porque })),
    ),
  );

/** Lê e decifra um cofre antigo. Sem ficheiro → vazio. Um ficheiro que não se lê nunca é reescrito: o erro sobe. */
export const lerCofre = Effect.fn("joca.cofre.ler")(function* (ficheiro: string, cifra: Cifra) {
  const fileSystem = yield* FileSystem.FileSystem;
  const dados = yield* fileSystem.readFile(ficheiro).pipe(
    Effect.asSome,
    Effect.catchTags({
      PlatformError: (cause) =>
        cause.reason._tag === "NotFound"
          ? Effect.succeedNone
          : Effect.fail(new JocaCofreError({ motivo: "ilegivel", cause })),
    }),
  );
  if (Option.isNone(dados)) return COFRE_VAZIO;
  yield* indisponivel(cifra);
  const texto = yield* Effect.tryPromise({
    try: () => cifra.decifrar(dados.value),
    catch: (cause) => new JocaCofreError({ motivo: "ilegivel", cause }),
  });
  // Sem `cause`: o erro do esquema cita o texto decifrado, e o Electron regista os erros dos handlers.
  return yield* decodeCofre(texto).pipe(
    // oxlint-disable-next-line t3code/require-error-cause -- JOCA: the cause can hold vault contents; the motive is enough
    Effect.mapError(() => new JocaCofreError({ motivo: "corrompido" })),
  );
});

/** Cifra e grava (temporário + rename, 0600). Sem cifra disponível recusa antes de tocar no disco. */
export const gravarCofre = Effect.fn("joca.cofre.gravar")(function* (
  ficheiro: string,
  cofre: Cofre,
  cifra: Cifra,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* indisponivel(cifra);
  const texto = yield* encodeCofre(cofre).pipe(
    // oxlint-disable-next-line t3code/require-error-cause -- JOCA: the cause can hold vault contents; the motive is enough
    Effect.mapError(() => new JocaCofreError({ motivo: "gravacao" })),
  );
  const cifrado = yield* Effect.tryPromise({
    try: () => cifra.cifrar(texto),
    catch: (cause) => new JocaCofreError({ motivo: "gravacao", cause }),
  });
  const temporario = `${ficheiro}.${SecureRandom.uuidV4Unsafe()}.tmp`;
  yield* fileSystem.makeDirectory(path.dirname(ficheiro), { recursive: true }).pipe(
    Effect.andThen(fileSystem.writeFile(temporario, cifrado, { mode: 0o600 })),
    Effect.andThen(fileSystem.rename(temporario, ficheiro)),
    Effect.tapError(() => fileSystem.remove(temporario).pipe(Effect.ignore)),
    Effect.mapError((cause) => new JocaCofreError({ motivo: "gravacao", cause })),
  );
});

const alterar = (ficheiro: string, cifra: Cifra, mudar: (cofre: Cofre) => Alteracao) =>
  writeLock.withPermit(
    Effect.gen(function* () {
      const resultado = mudar(yield* lerCofre(ficheiro, cifra));
      if (!resultado.ok) return yield* new JocaCofreError({ motivo: resultado.motivo });
      yield* gravarCofre(ficheiro, resultado.cofre, cifra);
      return resultado.cofre;
    }),
  );

/** Junta logins num ficheiro de cofre local (ficou para os testes do «Import from» do Chromium). */
export const importarNoCofre = Effect.fn("joca.cofre.importar")(function* (
  ficheiro: string,
  cifra: Cifra,
  credenciais: ReadonlyArray<CredencialImportada>,
) {
  const agora = yield* Clock.currentTimeMillis;
  let contagem = { imported: 0, updated: 0, kept: 0 };
  yield* alterar(ficheiro, cifra, (atual) => {
    const junta = juntarImportadas(atual, credenciais, agora, () => SecureRandom.uuidV4Unsafe());
    contagem = junta.contagem;
    return { ok: true, cofre: junta.cofre };
  });
  return contagem;
});

type Falha = Extract<JocaCofreDesktopResposta, { readonly ok: false }>;

const DETALHE_DO_SERVIDOR: Partial<Record<Falha["motivo"], string>> = {
  "sem-chave": "No vault key: open the desktop app on this machine.",
  ilegivel: "Unreadable: the key doesn't match. Nothing was overwritten.",
  remoto: "The vault machine is not reachable.",
  indisponivel: "The vault server is not answering.",
};

const erroDe = (falha: Falha) =>
  new JocaCofreError({
    motivo:
      falha.motivo === "sem-chave" || falha.motivo === "remoto" ? "indisponivel" : falha.motivo,
    ...(falha.detalhe !== undefined || DETALHE_DO_SERVIDOR[falha.motivo] !== undefined
      ? { detalhe: falha.detalhe ?? DETALHE_DO_SERVIDOR[falha.motivo] }
      : {}),
  });

/** Pede ao servidor e lê o `valor` com o esquema da operação. Sem `cause`: leva palavras-passe. */
const pedir = <A, I>(pedido: JocaCofreDesktopPedido, valor: Schema.Codec<A, I>) =>
  Effect.promise(() => pedirAoServidor(pedido)).pipe(
    Effect.flatMap((resposta) =>
      resposta.ok
        ? Schema.decodeUnknownEffect(valor)(resposta.valor).pipe(
            // oxlint-disable-next-line t3code/require-error-cause -- JOCA: the cause can hold vault contents; the motive is enough
            Effect.mapError(() => new JocaCofreError({ motivo: "indisponivel" })),
          )
        : Effect.fail(erroDe(resposta)),
    ),
  );

const ListaDoServidor = Schema.Struct({
  entradas: Schema.Array(EntradaVisivelSchema),
  nunca: Schema.Array(Schema.String),
});
const Vazio = Schema.Struct({});
const EstadoDoServidor = Schema.Struct({
  estado: Schema.Literals(["aberto", "sem-chave", "ilegivel", "remoto", "remoto-indisponivel"]),
  cofreId: Schema.NullOr(Schema.String),
});
const LoginParaPreencher = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    entrada: Schema.Struct({
      origin: Schema.String,
      username: Schema.String,
      password: Schema.String,
    }),
  }),
  Schema.Struct({
    ok: Schema.Literal(false),
    reason: Schema.Literals(["unavailable", "noLogin", "ambiguous"]),
    usernames: Schema.optional(Schema.Array(Schema.String)),
  }),
]);
const Contagem = Schema.Struct({
  imported: Schema.Number,
  updated: Schema.Number,
  kept: Schema.Number,
});

/** Junta logins no cofre do servidor (a migração e o «Import from»); devolve só contagens. */
const importarNoServidor = Effect.fn("joca.cofre.importarNoServidor")(function* (
  entradas: ReadonlyArray<{
    readonly origin: string;
    readonly username: string;
    readonly password: string;
    readonly createdAt?: number;
    readonly updatedAt?: number;
    readonly lastUsedAt?: number;
  }>,
  nunca: ReadonlyArray<string>,
) {
  const total = { imported: 0, updated: 0, kept: 0 };
  for (let inicio = 0; inicio === 0 || inicio < entradas.length; inicio += IMPORTAR_MAX) {
    const parte = yield* pedir(
      {
        op: "importar",
        entradas: entradas.slice(inicio, inicio + IMPORTAR_MAX),
        nunca: inicio === 0 ? nunca.slice(0, IMPORTAR_MAX) : [],
      },
      Contagem,
    );
    total.imported += parte.imported;
    total.updated += parte.updated;
    total.kept += parte.kept;
  }
  return total;
});

const Marcador = Schema.fromJsonString(
  Schema.Struct({ cofreId: Schema.String, em: Schema.String, entradas: Schema.Number }),
);
const decodeMarcador = Schema.decodeUnknownOption(Marcador);
const encodeMarcador = Schema.encodeSync(Marcador);
const migracaoLock = Semaphore.makeUnsafe(1);

/**
 * Manda o cofre antigo para o cofre do servidor quando o `cofreId` deste não é o do marcador
 * (primeira vez, ou outra máquina do cofre). Juntar é idempotente no servidor. O ficheiro antigo
 * só se lê.
 */
export const migrarSePreciso = (input: {
  readonly ficheiro: string;
  readonly marcador: string;
  readonly cifra: Cifra;
}) =>
  migracaoLock.withPermit(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      if (!(yield* fileSystem.exists(input.ficheiro))) return "sem-antigo" as const;
      const estado = yield* pedir({ op: "estado" }, EstadoDoServidor);
      if (estado.estado !== "aberto" && estado.estado !== "remoto") return "fechado" as const;
      const feito = yield* fileSystem.readFileString(input.marcador).pipe(
        Effect.map((texto) => Option.getOrUndefined(decodeMarcador(texto))?.cofreId),
        Effect.orElseSucceed(() => undefined),
      );
      if (estado.cofreId !== null && feito === estado.cofreId) return "feito" as const;
      const antigo = yield* lerCofre(input.ficheiro, input.cifra);
      yield* importarNoServidor(
        antigo.entradas.map(({ origin, username, password, createdAt, updatedAt, lastUsedAt }) => ({
          origin,
          username,
          password,
          createdAt,
          updatedAt,
          ...(lastUsedAt === undefined ? {} : { lastUsedAt }),
        })),
        antigo.nunca,
      );
      // Um cofre ainda por criar só ganha `cofreId` com a primeira escrita (esta).
      const cofreId = estado.cofreId ?? (yield* pedir({ op: "estado" }, EstadoDoServidor)).cofreId;
      if (cofreId === null) return "migrado" as const;
      yield* fileSystem.writeFileString(
        input.marcador,
        encodeMarcador({
          cofreId,
          em: DateTime.formatIso(yield* DateTime.now),
          entradas: antigo.entradas.length,
        }),
        { mode: 0o600 },
      );
      return "migrado" as const;
    }),
  );

export interface FrameAlvo {
  readonly origin: string;
  readonly detached: boolean;
  isDestroyed(): boolean;
  send(channel: string, ...args: Array<unknown>): void;
}

export interface ConvidadoAlvo {
  readonly mainFrame: FrameAlvo | null;
  isDestroyed(): boolean;
}

interface RespostaPagina {
  readonly ok: boolean;
}

// minimo: estado de módulo (como `historico.ts`): pedidos à espera da página e ofertas por responder.
const pedidos = new Map<
  string,
  { readonly frame: FrameAlvo; readonly resposta: Deferred.Deferred<RespostaPagina> }
>();

/** Resposta do preload do convidado; só conta se vier do mesmo frame a quem se pediu. */
export const receberResposta = (pedido: unknown, frame: unknown, ok: unknown): void => {
  if (typeof pedido !== "string") return;
  const espera = pedidos.get(pedido);
  if (!espera || espera.frame !== frame) return;
  Deferred.doneUnsafe(espera.resposta, Effect.succeed({ ok: ok === true }));
};

/**
 * Preenche o frame principal do convidado com uma entrada da origem dele. A origem lê-se do frame
 * agora (não da página nem de um pedido antigo) e volta a ser verificada pelo preload antes de
 * escrever; a entrada tem de ser exatamente dessa origem.
 */
export const preencher = Effect.fn("joca.cofre.preencher")(function* (input: {
  readonly convidado: ConvidadoAlvo;
  readonly escolha: Escolha;
}) {
  const frame = input.convidado.isDestroyed() ? null : input.convidado.mainFrame;
  if (!frame || frame.isDestroyed() || frame.detached || !origemPreenchivel(frame.origin)) {
    return { ok: false, reason: "noPage" } satisfies DesktopFillLoginResult;
  }
  const origin = frame.origin;
  const escolhida = yield* pedir(
    {
      op: "paraPreencher",
      origin,
      ...("id" in input.escolha
        ? { id: input.escolha.id }
        : input.escolha.username === undefined
          ? {}
          : { username: input.escolha.username }),
    },
    LoginParaPreencher,
  ).pipe(Effect.option);
  if (Option.isNone(escolhida))
    return { ok: false, reason: "unavailable" } satisfies DesktopFillLoginResult;
  if (!escolhida.value.ok) {
    return {
      ok: false,
      reason: escolhida.value.reason,
      ...(escolhida.value.usernames ? { usernames: [...escolhida.value.usernames] } : {}),
    } satisfies DesktopFillLoginResult;
  }
  const { entrada } = escolhida.value;
  if (entrada.origin !== origin)
    return { ok: false, reason: "noLogin" } satisfies DesktopFillLoginResult;
  const pedido = SecureRandom.uuidV4Unsafe();
  const resposta = yield* Deferred.make<RespostaPagina>();
  pedidos.set(pedido, { frame, resposta });
  // O pedido ao servidor é assíncrono: a página pode ter navegado entretanto. A origem volta a ser
  // confirmada no mesmo passo síncrono do envio, para a palavra-passe nunca seguir para outra origem.
  const enviado = yield* Effect.sync(() => {
    if (
      input.convidado.isDestroyed() ||
      input.convidado.mainFrame !== frame ||
      frame.isDestroyed() ||
      frame.detached ||
      frame.origin !== origin
    )
      return false;
    frame.send(JOCA_COFRE_PREENCHER_CHANNEL, {
      pedido,
      origin,
      username: entrada.username,
      password: entrada.password,
    });
    return true;
  });
  if (!enviado) {
    pedidos.delete(pedido);
    return { ok: false, reason: "noPage" } satisfies DesktopFillLoginResult;
  }
  const respondeu = yield* Deferred.await(resposta).pipe(
    Effect.timeoutOption(RESPOSTA_PAGINA),
    Effect.ensuring(Effect.sync(() => pedidos.delete(pedido))),
  );
  if (Option.isNone(respondeu))
    return { ok: false, reason: "timeout" } satisfies DesktopFillLoginResult;
  if (!respondeu.value.ok) return { ok: false, reason: "noField" } satisfies DesktopFillLoginResult;
  return { ok: true, username: entrada.username } satisfies DesktopFillLoginResult;
});

interface Oferta {
  readonly origin: string;
  readonly username: string;
  readonly password: string;
  readonly convidado: number;
}

const ofertas = new Map<string, Oferta>();

const largarOferta = (id: string) => {
  const oferta = ofertas.get(id);
  ofertas.delete(id);
  return oferta;
};

let ativo:
  | {
      readonly runPromise: <A, E>(
        effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
      ) => Promise<A>;
    }
  | undefined;

const CredencialSubmetida = Schema.Struct({
  username: Schema.String.check(Schema.isMaxLength(MAX_CAMPO)),
  password: Schema.String.check(Schema.isNonEmpty()).check(Schema.isMaxLength(MAX_CAMPO)),
});
const decodeCredencial = Schema.decodeUnknownOption(CredencialSubmetida);

type EventoConvidado = Pick<Electron.IpcMainEvent, "sender" | "senderFrame">;

const anfitriao = (convidado: Electron.WebContents) =>
  convidado.hostWebContents && !convidado.hostWebContents.isDestroyed()
    ? convidado.hostWebContents
    : undefined;

const aoSubmeter = (event: EventoConvidado, raw: unknown) => {
  const origin = origemDoRemetente(event);
  const credencial = decodeCredencial(raw);
  const app = anfitriao(event.sender);
  if (!origin || Option.isNone(credencial) || !ativo || !app) return;
  const convidado = event.sender.id;
  void ativo.runPromise(
    Effect.gen(function* () {
      // Sem cofre que responda oferece-se na mesma: o «Guardar» diz ao dono porque não deu.
      const tipo = yield* pedir(
        { op: "oferta", origin, ...credencial.value },
        Schema.Struct({ tipo: Schema.NullOr(Schema.Literals(["nova", "atualizar"])) }),
      ).pipe(
        Effect.map((resposta) => resposta.tipo),
        Effect.orElseSucceed(() => "nova" as const),
      );
      if (tipo === null) return;
      for (const [id, oferta] of ofertas) if (oferta.convidado === convidado) largarOferta(id);
      while (ofertas.size >= OFERTAS_MAX) largarOferta(ofertas.keys().next().value!);
      const id = SecureRandom.uuidV4Unsafe();
      ofertas.set(id, { origin, ...credencial.value, convidado });
      // Lei 1: uma oferta sem resposta caduca e a palavra-passe sai da memória.
      yield* Effect.sleep(OFERTA_MS).pipe(
        Effect.andThen(Effect.sync(() => largarOferta(id))),
        Effect.forkDetach,
      );
      app.send(JOCA_COFRE_OFERTA_CHANNEL, {
        ofertaId: id,
        origin,
        username: credencial.value.username,
        atualizar: tipo === "atualizar",
        expiraEmMs: OFERTA_MS,
      });
    }).pipe(
      // Nunca a causa inteira: só o tipo, para nada do pedido chegar ao log.
      Effect.catchCause(() =>
        Effect.logWarning("joca.cofre: a pergunta «Guardar?» não chegou à app."),
      ),
    ),
  );
};

const aoFocar = (event: EventoConvidado) => {
  const origin = origemDoRemetente(event);
  const app = anfitriao(event.sender);
  if (!origin || !ativo || !app) return;
  const convidado = event.sender.id;
  void ativo.runPromise(
    pedir(
      { op: "sugerir", origin },
      Schema.Struct({
        contas: Schema.Array(Schema.Struct({ id: Schema.String, username: Schema.String })),
      }),
    ).pipe(
      Effect.flatMap(({ contas }) =>
        contas.length === 0
          ? Effect.void
          : Effect.sync(() =>
              app.send(JOCA_COFRE_SUGESTAO_CHANNEL, {
                guestId: convidado,
                origin,
                contas: contas.map(({ id, username }) => ({ id, username })),
              }),
            ),
      ),
      Effect.catch((error) =>
        Effect.logWarning("joca.cofre: sugestão sem cofre legível.", { motivo: error.motivo }),
      ),
      Effect.catchCause(() => Effect.logWarning("joca.cofre: a sugestão não chegou à app.")),
    ),
  );
};

const aoResponder = (event: EventoConvidado, raw: unknown) => {
  if (typeof raw !== "object" || raw === null) return;
  const { pedido, ok } = raw as { readonly pedido?: unknown; readonly ok?: unknown };
  receberResposta(pedido, event.senderFrame, ok);
};

const doCofre = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  return {
    ficheiro: environment.path.join(environment.stateDir, FILE_NAME),
    marcador: environment.path.join(environment.stateDir, MARCADOR),
    cifra: cifraElectron(environment.platform),
    platform: environment.platform,
  };
});

/** A migração nunca impede a lista: falhar fica no log (só o motivo) e tenta-se na próxima. */
const migrar = doCofre.pipe(
  Effect.flatMap(migrarSePreciso),
  Effect.catchTags({
    JocaCofreError: (error) =>
      Effect.logWarning("joca.cofre: o cofre antigo não passou para o servidor.", {
        motivo: error.motivo,
      }),
    PlatformError: () => Effect.logWarning("joca.cofre: o marcador da migração não foi gravado."),
  }),
  Effect.asVoid,
);

/** Liga as mensagens do convidado; corre no arranque, ao lado dos handlers IPC. */
export const startCofre = Effect.fn("joca.cofre.start")(function* () {
  const runPromise = Effect.runPromiseWith(
    yield* Effect.context<FileSystem.FileSystem | Path.Path>(),
  );
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      ativo = { runPromise };
      Electron.ipcMain.on(JOCA_COFRE_SUBMETIDO_CHANNEL, aoSubmeter);
      Electron.ipcMain.on(JOCA_COFRE_FOCO_CHANNEL, aoFocar);
      Electron.ipcMain.on(JOCA_COFRE_PREENCHIDO_CHANNEL, aoResponder);
    }),
    () =>
      Effect.sync(() => {
        Electron.ipcMain.off(JOCA_COFRE_SUBMETIDO_CHANNEL, aoSubmeter);
        Electron.ipcMain.off(JOCA_COFRE_FOCO_CHANNEL, aoFocar);
        Electron.ipcMain.off(JOCA_COFRE_PREENCHIDO_CHANNEL, aoResponder);
        ofertas.clear();
        ativo = undefined;
      }),
  );
  // Sem servidor ainda ligado o pedido expira em 10 s; a lista volta a tentar.
  yield* migrar.pipe(Effect.forkScoped);
});

/** Para um pedido `fillLogin` antigo do canal: devolve só o utilizador preenchido ou o motivo. */
export const preencherParaAgente = (
  convidado: Electron.WebContents,
  username: string | undefined,
): Promise<DesktopFillLoginResult> => {
  if (!ativo) return Promise.resolve({ ok: false, reason: "unavailable" });
  return ativo
    .runPromise(preencher({ convidado, escolha: { username } }))
    .catch((): DesktopFillLoginResult => ({ ok: false, reason: "unavailable" }));
};

/** «Import from»: os logins de outro browser vão para o cofre do servidor; devolve só contagens. */
export const importarCredenciais = (credenciais: ReadonlyArray<CredencialImportada>) =>
  importarNoServidor(
    credenciais.map(({ origin, username, password, alteradaEm }) => ({
      origin,
      username,
      password,
      updatedAt: alteradaEm,
    })),
    [],
  );

const Lista = Schema.Struct({
  estado: Schema.Literals(["pronto", "indisponivel", "ilegivel", "corrompido"]),
  detalhe: Schema.optional(Schema.String),
  entradas: Schema.Array(EntradaVisivelSchema),
  nunca: Schema.Array(Schema.String),
});

const listaDe = (lista: typeof ListaDoServidor.Type): typeof Lista.Type => ({
  estado: "pronto",
  entradas: lista.entradas,
  nunca: lista.nunca,
});

export const listarCofre = makeIpcMethod({
  channel: JOCA_COFRE_LISTAR_CHANNEL,
  payload: Schema.Void,
  result: Lista,
  handler: Effect.fn("joca.cofre.listar")(function* () {
    yield* migrar;
    // Lei 1: um cofre que não responde mostra-se como tal, com o porquê, em vez de uma lista vazia.
    return yield* pedir({ op: "listar" }, ListaDoServidor).pipe(
      Effect.map(listaDe),
      Effect.catchTags({
        JocaCofreError: (error) =>
          Effect.succeed({
            estado:
              error.motivo === "ilegivel" || error.motivo === "corrompido"
                ? error.motivo
                : ("indisponivel" as const),
            ...(error.detalhe === undefined ? {} : { detalhe: error.detalhe }),
            entradas: [],
            nunca: [],
          }),
      }),
    );
  }),
});

const confirmarDono = (platform: NodeJS.Platform) =>
  Effect.tryPromise({
    try: async () => {
      if (platform !== "darwin" || !Electron.systemPreferences.canPromptTouchID()) return;
      await Electron.systemPreferences.promptTouchID("mostrar uma palavra-passe guardada");
    },
    catch: () => new JocaCofreError({ motivo: "cancelado" }),
  });

/** O único caminho de uma palavra-passe para a app: pedido explícito do dono, com Touch ID se houver. */
export const mostrarPassword = makeIpcMethod({
  channel: JOCA_COFRE_MOSTRAR_CHANNEL,
  payload: Schema.Struct({ id: Schema.String }),
  result: Schema.Struct({ password: Schema.String }),
  handler: Effect.fn("joca.cofre.mostrar")(function* (input) {
    const { platform } = yield* doCofre;
    // Primeiro o dono confirma; só depois a palavra-passe sai do servidor.
    yield* confirmarDono(platform);
    return yield* pedir(
      { op: "mostrar", id: input.id },
      Schema.Struct({ password: Schema.String }),
    );
  }),
});

export const editarPassword = makeIpcMethod({
  channel: JOCA_COFRE_EDITAR_CHANNEL,
  // Limites verificados à mão: a mensagem de um esquema que falha citaria a palavra-passe.
  payload: Schema.Struct({
    id: Schema.String,
    username: Schema.optional(Schema.String),
    password: Schema.optional(Schema.String),
  }),
  result: Lista,
  handler: Effect.fn("joca.cofre.editar")(function* (input) {
    if (
      (input.username ?? "").length > MAX_CAMPO ||
      (input.password !== undefined &&
        (input.password.length === 0 || input.password.length > MAX_CAMPO))
    ) {
      return yield* new JocaCofreError({ motivo: "invalida" });
    }
    return listaDe(
      yield* pedir(
        {
          op: "editar",
          id: input.id,
          ...(input.username === undefined ? {} : { username: input.username }),
          ...(input.password === undefined ? {} : { password: input.password }),
        },
        ListaDoServidor,
      ),
    );
  }),
});

export const apagarPassword = makeIpcMethod({
  channel: JOCA_COFRE_APAGAR_CHANNEL,
  payload: Schema.Struct({ id: Schema.String }),
  result: Lista,
  handler: Effect.fn("joca.cofre.apagar")(function* (input) {
    return listaDe(yield* pedir({ op: "apagar", id: input.id }, ListaDoServidor));
  }),
});

export const esquecerNuncaGuardar = makeIpcMethod({
  channel: JOCA_COFRE_ESQUECER_NUNCA_CHANNEL,
  payload: Schema.Struct({ origin: Schema.String }),
  result: Lista,
  handler: Effect.fn("joca.cofre.esquecerNunca")(function* (input) {
    return listaDe(yield* pedir({ op: "esquecerNunca", origin: input.origin }, ListaDoServidor));
  }),
});

export const responderOferta = makeIpcMethod({
  channel: JOCA_COFRE_RESPONDER_OFERTA_CHANNEL,
  payload: Schema.Struct({
    ofertaId: Schema.String,
    escolha: Schema.Literals(["guardar", "agora-nao", "nunca"]),
  }),
  result: Schema.Void,
  handler: Effect.fn("joca.cofre.responderOferta")(function* (input) {
    const oferta = largarOferta(input.ofertaId);
    if (!oferta) return yield* new JocaCofreError({ motivo: "expirada" });
    if (input.escolha === "agora-nao") return;
    yield* pedir(
      input.escolha === "nunca"
        ? { op: "nunca", origin: oferta.origin }
        : {
            op: "guardar",
            origin: oferta.origin,
            username: oferta.username,
            password: oferta.password,
          },
      Vazio,
    );
  }),
});

/** Clique do dono na sugestão: preenche o convidado indicado, com as mesmas guardas do agente. */
export const preencherPorPedido = makeIpcMethod({
  channel: JOCA_COFRE_PREENCHER_PEDIDO_CHANNEL,
  payload: Schema.Struct({ guestId: Schema.Number, id: Schema.String }),
  result: DesktopFillLoginResult,
  handler: Effect.fn("joca.cofre.preencherPorPedido")(function* (input) {
    const convidado = Electron.webContents.fromId(input.guestId);
    if (!convidado || convidado.isDestroyed() || convidado.getType() !== "webview") {
      return { ok: false, reason: "noTab" } satisfies DesktopFillLoginResult;
    }
    return yield* preencher({ convidado, escolha: { id: input.id } });
  }),
});

/** As the server's reader allows (`importar/ficheiro.ts`). */
const MAX_FICHEIRO = 4_000_000;
/** The files picked in this run, by the id the app got: only these can be deleted from it. */
const escolhidos = new Map<string, string>();

/**
 * «Importar de um ficheiro»: o dono escolhe o CSV exportado noutro gestor ou browser. O conteúdo segue
 * para o servidor do cofre, que o lê, mostra o que vai entrar e grava; aqui não se guarda nada dele.
 */
export const escolherFicheiroPasswords = makeIpcMethod({
  channel: JOCA_COFRE_ESCOLHER_FICHEIRO_CHANNEL,
  payload: Schema.Void,
  result: Schema.Union([
    Schema.Struct({ estado: Schema.Literal("cancelado") }),
    Schema.Struct({ estado: Schema.Literal("grande") }),
    Schema.Struct({
      estado: Schema.Literal("escolhido"),
      ficheiro: Schema.String,
      nome: Schema.String,
      content: Schema.String,
    }),
  ]),
  handler: Effect.fn("joca.cofre.escolherFicheiro")(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const janela = Electron.BrowserWindow.getFocusedWindow();
    const opcoes: Electron.OpenDialogOptions = {
      properties: ["openFile"],
      filters: [{ name: "CSV", extensions: ["csv"] }],
    };
    const escolha = yield* Effect.promise(() =>
      janela
        ? Electron.dialog.showOpenDialog(janela, opcoes)
        : Electron.dialog.showOpenDialog(opcoes),
    );
    const caminho = escolha.filePaths[0];
    if (escolha.canceled || caminho === undefined) return { estado: "cancelado" as const };
    const falhou = () => new JocaCofreError({ motivo: "invalida" });
    const { size } = yield* fs.stat(caminho).pipe(Effect.mapError(falhou));
    if (size > BigInt(MAX_FICHEIRO)) return { estado: "grande" as const };
    const bytes = yield* fs.readFile(caminho).pipe(Effect.mapError(falhou));
    const ficheiro = NodeCrypto.randomUUID();
    escolhidos.set(ficheiro, caminho);
    return {
      estado: "escolhido" as const,
      ficheiro,
      nome: path.basename(caminho),
      content: Buffer.from(bytes).toString("base64"),
    };
  }),
});

/** «Apagar o ficheiro», depois de o dono confirmar na app. */
export const apagarFicheiroPasswords = makeIpcMethod({
  channel: JOCA_COFRE_APAGAR_FICHEIRO_CHANNEL,
  payload: Schema.Struct({ ficheiro: Schema.String }),
  result: Schema.Struct({ apagado: Schema.Boolean }),
  handler: Effect.fn("joca.cofre.apagarFicheiro")(function* ({ ficheiro }) {
    const fs = yield* FileSystem.FileSystem;
    const caminho = escolhidos.get(ficheiro);
    if (caminho === undefined) return { apagado: false };
    const apagado = yield* fs.remove(caminho).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    if (apagado) escolhidos.delete(ficheiro);
    return { apagado };
  }),
});
