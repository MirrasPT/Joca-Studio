// Joca Studio — U3: perfil único «Pessoal» do browser interno, igual em todos os ambientes.
// Migra uma vez os cookies das partições antigas por ambiente (nunca as apaga) e guarda ao fechar
// os cookies de sessão, que o Electron não mantém entre arranques, cifrados com o safeStorage:
// no fecho, antes de instalar uma atualização e de 5 em 5 minutos se algum mudou (U3-d).
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Electron from "electron";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";

/** Scope que o IPC do preview pede para o perfil por omissão, seja qual for o ambiente. */
export const JOCA_PESSOAL_SCOPE = "joca:pessoal";
/** Mantém o prefixo do T3 para o portão das webviews (`BrowserSession.isPartition`) a reconhecer. */
export const JOCA_PESSOAL_PARTITION = "persist:t3code-preview-joca-pessoal";

// Partições antigas do perfil por omissão: prefixo do T3 + 20 hex (BrowserSession.getPartition).
const PARTICAO_ANTIGA = /^t3code-preview-[0-9a-f]{20}$/;
const INTERVALO_GUARDAR = Duration.minutes(5);

type SessaoCookies = {
  readonly cookies: Pick<Electron.Cookies, "get" | "set" | "flushStore">;
};

export interface Cofre {
  readonly disponivel: () => Promise<boolean>;
  readonly cifrar: (texto: string) => Promise<Uint8Array>;
  readonly decifrar: (dados: Uint8Array) => Promise<string>;
}

export class SessaoPessoalError extends Schema.TaggedError<SessaoPessoalError>()(
  "SessaoPessoalError",
  {
    passo: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Joca U3: falhou «${this.passo}».`;
  }
}

const tentar = <A>(passo: string, promessa: () => Promise<A>) =>
  Effect.tryPromise({
    try: promessa,
    catch: (cause) => new SessaoPessoalError({ passo, cause }),
  });

const CookieGuardado = Schema.Struct({
  url: Schema.String,
  name: Schema.String,
  value: Schema.String,
  domain: Schema.optionalKey(Schema.String),
  path: Schema.String,
  secure: Schema.Boolean,
  httpOnly: Schema.Boolean,
  sameSite: Schema.Literals(["unspecified", "no_restriction", "lax", "strict"]),
  expirationDate: Schema.optionalKey(Schema.Number),
});
type CookieGuardado = typeof CookieGuardado.Type;
const FicheiroCookies = Schema.fromJsonString(Schema.Array(CookieGuardado));
const encodeFicheiroCookies = Schema.encodeEffect(FicheiroCookies);
const decodeFicheiroCookies = Schema.decodeEffect(FicheiroCookies);

const MarcadorMigracao = Schema.fromJsonString(
  Schema.Struct({
    feitoEm: Schema.String,
    particoes: Schema.Array(
      Schema.Struct({
        particao: Schema.String,
        lidos: Schema.Number,
        escritos: Schema.Number,
        falhas: Schema.Number,
        erro: Schema.optionalKey(Schema.String),
      }),
    ),
  }),
);
type ResultadoParticao = (typeof MarcadorMigracao.Type)["particoes"][number];
const encodeMarcadorMigracao = Schema.encodeEffect(MarcadorMigracao);

/** Converte um cookie lido de uma sessão nos detalhes que `cookies.set` aceita. */
const detalhesDoCookie = (cookie: Electron.Cookie): CookieGuardado => {
  const host = (cookie.domain ?? "").replace(/^\./, "");
  const path = cookie.path ?? "/";
  return {
    url: `${cookie.secure ? "https" : "http"}://${host}${path}`,
    name: cookie.name,
    value: cookie.value,
    // O Electron alarga qualquer `domain` dado; os cookies host-only vão sem ele.
    ...(cookie.hostOnly || cookie.domain === undefined ? {} : { domain: cookie.domain }),
    path,
    secure: cookie.secure ?? false,
    httpOnly: cookie.httpOnly ?? false,
    sameSite: cookie.sameSite,
    ...(cookie.session || cookie.expirationDate === undefined
      ? {}
      : { expirationDate: cookie.expirationDate }),
  };
};

/** Escreve cada cookie; cada falha fica no log com o nome e o URL (nunca o valor). */
const escreverCookies = Effect.fn("SessaoPessoal.escreverCookies")(function* (
  destino: SessaoCookies,
  cookies: ReadonlyArray<CookieGuardado>,
  origem: string,
) {
  let escritos = 0;
  let falhas = 0;
  for (const cookie of cookies) {
    const escrito = yield* tentar("escrever cookie", () => destino.cookies.set(cookie)).pipe(
      Effect.as(true),
      Effect.catch((error) =>
        Effect.logWarning("Joca U3: cookie não escrito.", {
          origem,
          cookie: cookie.name,
          url: cookie.url,
          cause: error.cause,
        }).pipe(Effect.as(false)),
      ),
    );
    if (escrito) escritos += 1;
    else falhas += 1;
  }
  return { escritos, falhas };
});

const flush = (sessao: SessaoCookies, quando: string) =>
  tentar("flushStore", () => sessao.cookies.flushStore()).pipe(
    Effect.catch((error) =>
      Effect.logWarning("Joca U3: flushStore falhou.", { quando, cause: error.cause }),
    ),
  );

/**
 * Copia uma vez os cookies das partições antigas por ambiente para a «Pessoal».
 * As antigas ficam intactas (o `--voltar` do atualizador volta a usá-las).
 */
export const migrarParaPessoal = Effect.fn("SessaoPessoal.migrarParaPessoal")(function* (input: {
  readonly pessoal: SessaoCookies & { readonly storagePath: string | null };
  readonly abrir: (partition: string) => SessaoCookies;
  readonly marcador: string;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (yield* fileSystem.exists(input.marcador)) return;
  if (input.pessoal.storagePath === null) {
    return yield* Effect.logWarning("Joca U3: a partição Pessoal não tem pasta; migração adiada.");
  }
  // Sem pasta de partições não há nada a migrar; outro erro sobe e a migração repete no arranque seguinte.
  const nomes = yield* fileSystem.readDirectory(path.dirname(input.pessoal.storagePath)).pipe(
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound" ? Effect.succeed([]) : Effect.fail(error),
    }),
  );
  const particoes: Array<ResultadoParticao> = [];
  for (const nome of nomes.filter((candidato) => PARTICAO_ANTIGA.test(candidato)).toSorted()) {
    const particao = `persist:${nome}`;
    const lidos = yield* Effect.try({
      try: () => input.abrir(particao),
      catch: (cause) => new SessaoPessoalError({ passo: "abrir partição antiga", cause }),
    }).pipe(
      Effect.flatMap((antiga) => tentar("ler cookies antigos", () => antiga.cookies.get({}))),
      Effect.result,
    );
    if (Result.isFailure(lidos)) {
      yield* Effect.logWarning("Joca U3: partição antiga não lida.", {
        particao,
        cause: lidos.failure.cause,
      });
      particoes.push({
        particao,
        lidos: 0,
        escritos: 0,
        falhas: 0,
        erro: String(lidos.failure.cause),
      });
      continue;
    }
    const resultado = yield* escreverCookies(
      input.pessoal,
      lidos.success.map(detalhesDoCookie),
      particao,
    );
    particoes.push({ particao, lidos: lidos.success.length, ...resultado });
  }
  yield* flush(input.pessoal, "migração");
  const feitoEm = DateTime.formatIso(yield* DateTime.now);
  yield* fileSystem.makeDirectory(path.dirname(input.marcador), { recursive: true });
  yield* fileSystem.writeFileString(
    input.marcador,
    yield* encodeMarcadorMigracao({ feitoEm, particoes }),
  );
  yield* Effect.logInfo("Joca U3: cookies migrados para a partição Pessoal.", { particoes });
});

/** Guarda os cookies de sessão cifrados; sem safeStorage não grava nada (nunca em claro). */
export const guardarCookiesSessao = Effect.fn("SessaoPessoal.guardarCookiesSessao")(
  function* (input: {
    readonly sessao: SessaoCookies;
    readonly ficheiro: string;
    readonly cofre: Cofre;
  }) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* flush(input.sessao, "fecho");
    if (!(yield* tentar("safeStorage disponível", () => input.cofre.disponivel()))) {
      return yield* Effect.logWarning(
        "Joca U3: safeStorage indisponível; os cookies de sessão não foram guardados.",
      );
    }
    const cookies = (yield* tentar("ler cookies de sessão", () =>
      input.sessao.cookies.get({ session: true }),
    )).map(detalhesDoCookie);
    // Sem cookies de sessão, um ficheiro antigo reporia logins que já terminaram.
    if (cookies.length === 0) return yield* fileSystem.remove(input.ficheiro, { force: true });
    const texto = yield* encodeFicheiroCookies(cookies);
    const cifrado = yield* tentar("cifrar", () => input.cofre.cifrar(texto));
    yield* fileSystem.makeDirectory(path.dirname(input.ficheiro), { recursive: true });
    const temporario = `${input.ficheiro}.tmp`;
    yield* fileSystem.writeFile(temporario, cifrado, { mode: 0o600 });
    yield* fileSystem.rename(temporario, input.ficheiro);
  },
);

/** Repõe os cookies de sessão guardados no fecho anterior. */
export const reporCookiesSessao = Effect.fn("SessaoPessoal.reporCookiesSessao")(function* (input: {
  readonly sessao: SessaoCookies;
  readonly ficheiro: string;
  readonly cofre: Cofre;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const cifrado = yield* fileSystem.readFile(input.ficheiro).pipe(
    Effect.asSome,
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound" ? Effect.succeedNone : Effect.fail(error),
    }),
  );
  if (Option.isNone(cifrado)) return;
  if (!(yield* tentar("safeStorage disponível", () => input.cofre.disponivel()))) {
    return yield* Effect.logWarning(
      "Joca U3: safeStorage indisponível; os cookies de sessão guardados não foram repostos.",
    );
  }
  const texto = yield* tentar("decifrar", () => input.cofre.decifrar(cifrado.value));
  const cookies = yield* decodeFicheiroCookies(texto);
  const resultado = yield* escreverCookies(input.sessao, cookies, "cookies de sessão guardados");
  yield* Effect.logInfo("Joca U3: cookies de sessão repostos.", resultado);
});

/** Marca `sujo` quando muda um cookie de sessão; os persistentes o Chromium já grava sozinho. */
export const marcarSujoQuandoMudar = (
  cookies: Pick<Electron.Cookies, "on">,
  sujo: { valor: boolean },
): void => {
  cookies.on("changed", (_event, cookie) => {
    if (cookie.session !== false) sujo.valor = true;
  });
};

/**
 * De `intervalo` em `intervalo` guarda, mas só se algo mudou desde a última gravação. Se `guardar`
 * devolver falso (falha já registada por quem guarda), fica sujo e tenta no intervalo seguinte.
 */
export const guardarQuandoSujo = Effect.fn("SessaoPessoal.guardarQuandoSujo")(function* (input: {
  readonly sujo: { valor: boolean };
  readonly guardar: Effect.Effect<boolean>;
  readonly intervalo: Duration.Input;
}) {
  const vez = Effect.gen(function* () {
    if (!input.sujo.valor) return;
    input.sujo.valor = false;
    if (!(yield* input.guardar)) input.sujo.valor = true;
  });
  return yield* vez.pipe(Effect.delay(input.intervalo), Effect.forever);
});

// O `shouldReEncrypt` ignora-se: o fecho seguinte volta a cifrar com a chave atual.
const cofreElectron: Cofre = {
  disponivel: () => Electron.safeStorage.isAsyncEncryptionAvailable(),
  cifrar: (texto) => Electron.safeStorage.encryptStringAsync(texto),
  decifrar: async (dados) =>
    (await Electron.safeStorage.decryptStringAsync(Buffer.from(dados))).result,
};

export class SessaoPessoal extends Context.Service<
  SessaoPessoal,
  {
    /** Migra (uma vez) e repõe os cookies de sessão; corre antes de a partição chegar a um separador. */
    readonly preparar: (sessao: Electron.Session) => Effect.Effect<void>;
    /** No fecho da app e antes de instalar uma atualização: flush + cookies de sessão cifrados. */
    readonly guardar: Effect.Effect<void>;
    /** Limpar os cookies da Pessoal também apaga os de sessão guardados. */
    readonly esquecer: Effect.Effect<void>;
  }
>()("@t3tools/desktop/joca/sessao/SessaoPessoal") {}

export const layer = Layer.effect(
  SessaoPessoal,
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const pasta = path.join(environment.stateDir, "joca-sessao");
    const ficheiro = path.join(pasta, "cookies-sessao.bin");
    const marcador = path.join(pasta, "migracao-pessoal.json");
    const aberta = yield* Ref.make<Electron.Session | undefined>(undefined);
    const sujo = { valor: false };
    // A gravação periódica e a do fecho escrevem o mesmo `.tmp`: uma de cada vez.
    const umaDeCadaVez = Semaphore.makeUnsafe(1);

    // Lei 1: cada passo tem prazo e cada falha fica no log com nome; nada disto bloqueia o separador.
    // Devolve se o passo acabou bem.
    const comPrazo = <E>(
      passo: string,
      segundos: number,
      efeito: Effect.Effect<void, E, FileSystem.FileSystem | Path.Path>,
    ) =>
      efeito.pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
        Effect.timeoutOption(`${segundos} seconds`),
        Effect.flatMap((terminou) =>
          Option.isSome(terminou)
            ? Effect.succeed(true)
            : Effect.logWarning("Joca U3: passo passou do prazo.", { passo, segundos }).pipe(
                Effect.as(false),
              ),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("Joca U3: passo falhou.", { passo, cause }).pipe(Effect.as(false)),
        ),
      );

    const guardar = Ref.get(aberta).pipe(
      Effect.flatMap((sessao) =>
        sessao === undefined
          ? Effect.succeed(true)
          : umaDeCadaVez.withPermit(
              comPrazo(
                "guardar cookies de sessão",
                5,
                guardarCookiesSessao({ sessao, ficheiro, cofre: cofreElectron }),
              ),
            ),
      ),
    );
    yield* guardarQuandoSujo({ sujo, guardar, intervalo: INTERVALO_GUARDAR }).pipe(
      Effect.forkScoped,
    );

    return SessaoPessoal.of({
      preparar: Effect.fn("SessaoPessoal.preparar")(function* (sessao) {
        const anterior = yield* Ref.getAndSet(aberta, sessao);
        yield* comPrazo(
          "migração",
          10,
          migrarParaPessoal({
            pessoal: sessao,
            abrir: (particao) => Electron.session.fromPartition(particao),
            marcador,
          }),
        );
        yield* comPrazo(
          "repor cookies de sessão",
          5,
          reporCookiesSessao({ sessao, ficheiro, cofre: cofreElectron }),
        );
        // Depois de repor, para os cookies repostos não contarem como mudança.
        if (anterior !== sessao) marcarSujoQuandoMudar(sessao.cookies, sujo);
      }),
      guardar: Effect.asVoid(guardar),
      esquecer: comPrazo(
        "apagar cookies de sessão guardados",
        5,
        fileSystem.remove(ficheiro, { force: true }),
      ),
    });
  }),
);
