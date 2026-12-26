// JOCA: TAREFAS — the task service the owner connected, one per install: name, address and token in one
// secret. The address never changes: another one is another service, after disconnecting.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- sha256 síncrono de um endereço.
import * as NodeCrypto from "node:crypto";

import { JocaConnectionId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import { ServerSecretStore } from "../../auth/ServerSecretStore.ts";

export const SEGREDO_DAS_TAREFAS = "joca-tarefas";
/** The programs of a service disconnected, for the day the same address is connected again. */
const SEGREDO_DOS_PROGRAMAS = "joca-tarefas-programas";
/** The permission asked while nothing is connected, followed by the name given: every time. */
export const ALVO_DE_LIGAR = "connection:new-tasks:";
/** Changing and deleting in the service, apart from reading it (`connection:<id>`). */
export const ALVO_DE_MUDAR = "tasks-write:";

/** Kinds of routine and accounts of the app: none of them was the task service. */
export const DA_APP =
  "always|page|email|workers|morning|gmail|tasks|webhook|unconnected|orders|imap|calendar|agenda|google|github|firebase|jev|openai|gemini|t3_feedback";

const Programas = Schema.fromJsonString(
  Schema.Struct({ endereco: Schema.String, comandos: Schema.Array(Schema.String) }),
);
const descodificarProgramas = Schema.decodeOption(Programas);
const codificarProgramas = Schema.encodeEffect(Programas);
/** The address itself is deleted with the connection: only its hash stays. */
const resumoDoEndereco = (endereco: string) =>
  NodeCrypto.createHash("sha256").update(endereco).digest("hex");

const Ligacao = Schema.Struct({
  versao: Schema.Literal(1),
  /** Its permissions are `connection:<id>`. */
  id: JocaConnectionId,
  nome: Schema.String,
  endereco: Schema.String,
  ficha: Schema.String,
  /** A credential the seed took over, removed together with this one. */
  segredoAntigo: Schema.optionalKey(Schema.String),
  /** The service's own command-line programs, which the legacy assistant may run. */
  comandos: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type Ligacao = typeof Ligacao.Type;
const LigacaoJson = Schema.fromJsonString(Ligacao);
const descodificarLigacao = Schema.decodeEffect(LigacaoJson);
const codificarLigacao = Schema.encodeEffect(LigacaoJson);

const falha = (message: string) => new Error(message);
/** One connect or disconnect at a time: each reads what is saved before writing it. */
const cadeado = Semaphore.makeUnsafe(1);

/** At least 8: a shorter one would be taken out of ordinary words (`semFicha`). */
export const fichaValida = (valor: string) => /^[\x21-\x7e]{8,2048}$/.test(valor);

const nomeValido = (nome: string) => nome.length > 0 && nome.length <= 60 && !/\p{Cc}/u.test(nome);

/** The API root: https, with no user, query or fragment, and no trailing slash. */
export const lerEndereco = (texto: string): string | undefined => {
  const url = URL.parse(texto.trim());
  if (
    url === null ||
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== "" ||
    texto.length > 500
  ) {
    return undefined;
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
};

const CAMINHO = /^\/[A-Za-z0-9._~\-/%?=&,:+]*$/;

/** The address for a path under the service's address, or undefined for anything that would leave it. */
export const enderecoDoPedido = (raiz: string, caminho: string): string | undefined => {
  if (!CAMINHO.test(caminho) || caminho.includes("..") || caminho.includes("//")) return undefined;
  // A service that decodes them would read a path other than the one checked here.
  if (/%(?:2e|2f|5c)/i.test(caminho.split("?")[0]!)) return undefined;
  const base = new URL(raiz);
  const url = new URL(`${raiz}${caminho}`);
  return url.origin === base.origin &&
    url.pathname.startsWith(`${base.pathname.replace(/\/+$/, "")}/`)
    ? url.href
    : undefined;
};

const semAcentos = (texto: string) => texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const slugDe = (nome: string) =>
  semAcentos(nome)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** Holds part of the address's hash, so nothing allowed for one address covers another. */
export const idDaLigacao = (nome: string, endereco: string): string => {
  const slug = slugDe(nome);
  const base = slug === "" ? "tasks" : `tasks-${slug}`.slice(0, 31).replace(/-+$/, "");
  return `${base}-${resumoDoEndereco(endereco).slice(0, 8)}`;
};

export const lerLigacao = Effect.gen(function* () {
  const cofre = yield* ServerSecretStore;
  const guardada = yield* cofre
    .get(SEGREDO_DAS_TAREFAS)
    .pipe(Effect.mapError(() => falha("Could not read the task service connection.")));
  if (Option.isNone(guardada)) return Option.none<Ligacao>();
  return yield* descodificarLigacao(new TextDecoder().decode(guardada.value)).pipe(
    Effect.asSome,
    Effect.mapError(() => falha("The saved task service connection cannot be read.")),
  );
});

/** The domain of a saved address, which is what the person recognises. */
export const dominioDe = (endereco: string) => new URL(endereco).host;

/** What the tools and screens may show: never the whole address or the token. */
export interface LigacaoVisivel {
  readonly id: string;
  readonly nome: string;
  readonly dominio: string;
  readonly comandos: ReadonlyArray<string>;
}

// One install, one connection: kept in memory for what is built without services (tool lists).
let visivel: LigacaoVisivel | undefined;
const ouvintes = new Set<Effect.Effect<void>>();

export const ligacaoVisivel = (): LigacaoVisivel | undefined => visivel;

const publicar = (ligacao: Option.Option<Ligacao>) =>
  Effect.suspend(() => {
    visivel = Option.getOrUndefined(
      Option.map(ligacao, ({ id, nome, endereco, comandos = [] }) => ({
        id,
        nome,
        dominio: dominioDe(endereco),
        comandos,
      })),
    );
    return Effect.forEach(ouvintes, (ouvinte) => ouvinte, { discard: true });
  });

/** Runs `aoMudar` every time the connection changes, until the scope closes. */
export const ouvirLigacao = (aoMudar: Effect.Effect<void>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      ouvintes.add(aoMudar);
    }),
    () =>
      Effect.sync(() => {
        ouvintes.delete(aoMudar);
      }),
  );

/** At start: what the tools and screens show. */
export const carregarLigacao = lerLigacao.pipe(
  Effect.flatMap(publicar),
  Effect.catch((cause) =>
    Effect.logWarning("JOCA could not read the task service connection", { cause }),
  ),
);

type Anulador = (
  alvos: ReadonlyArray<string>,
) => Effect.Effect<void, SqlError | Schema.SchemaError>;
let anulador: Anulador | undefined;

/** The permission service ends the requests itself: their cards and notices are its own. */
export const registarAnulador = (novo: Anulador): (() => void) => {
  anulador = novo;
  return () => {
    if (anulador === novo) anulador = undefined;
  };
};

const revogarPermissoes = Effect.fnUntraced(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  const momento = DateTime.formatIso(yield* DateTime.now);
  const alvos = [`connection:${id}`, `${ALVO_DE_MUDAR}${id}`];
  // An open card or an unspent «yes» was for this connection, not for the next one at this address.
  yield* (anulador?.(alvos) ?? Effect.void).pipe(
    Effect.andThen(sql`
      UPDATE assistant_permissions SET revoked_by = 'owner', revoked_at = ${momento}
      WHERE target IN ${sql.in(alvos)} AND revoked_at IS NULL
    `),
    Effect.mapError(() => falha("Could not clear the old permissions.")),
  );
});

export interface NovaLigacao {
  readonly nome?: string | undefined;
  readonly endereco?: string | undefined;
  readonly segredoAntigo?: string | undefined;
  readonly comandos?: ReadonlyArray<string> | undefined;
}

const lerAnterior = lerLigacao.pipe(
  Effect.map(Option.getOrUndefined),
  // A record that cannot be read is replaced by the new one.
  Effect.orElseSucceed(() => undefined),
);

/** What would be saved, short of the token, so a bad one is refused before it is used up. */
export const prepararLigacao = Effect.fn("JocaTarefas.prepararLigacao")(function* (
  novo: NovaLigacao,
) {
  const anterior = yield* lerAnterior;
  const nome = (novo.nome ?? anterior?.nome)?.trim();
  if (nome === undefined || !nomeValido(nome)) {
    return yield* Effect.fail(falha("Give the service a name of up to 60 characters."));
  }
  const endereco = novo.endereco === undefined ? anterior?.endereco : lerEndereco(novo.endereco);
  if (endereco === undefined) {
    return yield* Effect.fail(
      falha("Expected the service's https address, such as https://tasks.example.com/api/v1."),
    );
  }
  // Nothing allowed before may reach an address the person has not seen.
  if (anterior !== undefined && anterior.endereco !== endereco) {
    return yield* Effect.fail(
      falha(
        `«${anterior.nome}» is connected to ${dominioDe(anterior.endereco)}. To use another address, disconnect it first in Settings → Connections.`,
      ),
    );
  }
  return { anterior, nome, endereco };
});

/** The programs kept from a disconnection of this same address. */
const programasDe = Effect.fnUntraced(function* (endereco: string) {
  const cofre = yield* ServerSecretStore;
  const guardado = yield* cofre
    .get(SEGREDO_DOS_PROGRAMAS)
    .pipe(Effect.orElseSucceed(() => Option.none<Uint8Array>()));
  return guardado.pipe(
    Option.flatMap((bytes) => descodificarProgramas(new TextDecoder().decode(bytes))),
    Option.filter((programas) => programas.endereco === resumoDoEndereco(endereco)),
    Option.map(({ comandos }) => comandos),
    Option.getOrUndefined,
  );
});

/** A new token always comes with it; name and address may be left out to keep the saved ones. */
export const guardarLigacao = Effect.fn("JocaTarefas.guardarLigacao")(function* (
  novo: NovaLigacao & { readonly ficha: string },
) {
  const ficha = novo.ficha.trim();
  if (!fichaValida(ficha))
    return yield* Effect.fail(falha("Expected a token of at least 8 characters, without spaces."));
  const { anterior, nome, endereco } = yield* prepararLigacao(novo);
  const cofre = yield* ServerSecretStore;
  const segredoAntigo = novo.segredoAntigo ?? anterior?.segredoAntigo;
  const guardados = anterior === undefined ? yield* programasDe(endereco) : undefined;
  const comandos = novo.comandos ?? anterior?.comandos ?? guardados;
  const ligacao: Ligacao = {
    versao: 1,
    id: anterior?.id ?? idDaLigacao(nome, endereco),
    nome,
    endereco,
    ficha,
    ...(segredoAntigo === undefined ? {} : { segredoAntigo }),
    ...(comandos === undefined ? {} : { comandos }),
  };
  const texto = yield* codificarLigacao(ligacao).pipe(
    Effect.mapError(() => falha("Could not save the task service connection.")),
  );
  yield* cofre
    .set(SEGREDO_DAS_TAREFAS, new TextEncoder().encode(texto))
    .pipe(Effect.mapError(() => falha("Could not save the task service connection.")));
  if (guardados !== undefined) {
    yield* cofre.remove(SEGREDO_DOS_PROGRAMAS).pipe(Effect.ignore);
  }
  yield* publicar(Option.some(ligacao));
  return ligacao;
}, cadeado.withPermits(1));

/**
 * The secrets the version before kept a token in (`joca-<kind>-token`), for the kinds this
 * service's name or address holds: the person who connected it again by hand left that one behind.
 */
const fichasAntigasDe = ({ nome, endereco }: Ligacao) => {
  const texto = semAcentos(`${nome} ${dominioDe(endereco)}`);
  const tipos = new Set([
    slugDe(nome),
    ...texto.split(/[^a-z0-9_-]+/),
    ...texto.split(/[^a-z0-9]+/),
  ]);
  return (
    [...tipos]
      // The last two name other secrets, and an account of the app was never this service.
      .filter((tipo) => /^[a-z][a-z0-9_-]{2,39}$/.test(tipo) && !/^(?:conexao|decisao)/.test(tipo))
      .filter((tipo) => !DA_APP.split("|").includes(tipo))
      .map((tipo) => `joca-${tipo}-token`)
  );
};

/** Forgets the address and the token, and what assistants were allowed to do with them. */
export const desligarLigacao = Effect.gen(function* () {
  const cofre = yield* ServerSecretStore;
  const anterior = yield* lerAnterior;
  const remover = (nome: string) =>
    cofre
      .remove(nome)
      .pipe(Effect.mapError(() => falha("Could not remove the task service connection.")));
  if (anterior?.comandos !== undefined && anterior.comandos.length > 0) {
    yield* codificarProgramas({
      endereco: resumoDoEndereco(anterior.endereco),
      comandos: anterior.comandos,
    }).pipe(
      Effect.flatMap((texto) => cofre.set(SEGREDO_DOS_PROGRAMAS, new TextEncoder().encode(texto))),
      Effect.mapError(() => falha("Could not remove the task service connection.")),
    );
  }
  if (anterior !== undefined) {
    yield* revogarPermissoes(anterior.id);
    if (anterior.segredoAntigo !== undefined) yield* remover(anterior.segredoAntigo);
    yield* Effect.forEach(fichasAntigasDe(anterior), remover, { discard: true });
  }
  yield* remover(SEGREDO_DAS_TAREFAS);
  yield* publicar(Option.none());
}).pipe(cadeado.withPermits(1));
