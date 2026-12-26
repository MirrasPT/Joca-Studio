// JOCA: TAREFAS — moves an install from the service this code used to name to a connection. The old
// name and address are only in `<data folder>/joca-tarefas.semente.json`, written by whoever runs the
// install. Every step can run again; the file goes only once everything is saved and read back.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerSecretStore } from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import {
  gravarSemeadas,
  lerSemeadas,
  listarRotinas,
  mudarRotina,
} from "../assistente/rotinas/ficheiros.ts";
import {
  carregarLigacao,
  DA_APP,
  fichaValida,
  guardarLigacao,
  idDaLigacao,
  lerEndereco,
  lerLigacao,
} from "./ligacao.ts";
import { migrarRotina, porMigrar, semeadasComoTarefas } from "./migracao.ts";

export const FICHEIRO_DA_SEMENTE = "joca-tarefas.semente.json";

/** Programs that run anything, reach out or remove files: never a service's own. */
const DO_SISTEMA = [
  "(?:ba|z|da|k|c|tc|fi)?sh|pwsh|powershell|cmd|env|sudo|su|doas|xargs|find|awk|sed|tee|open|start",
  "rm|rmdir|del|erase|rd|mv|cp|dd|ln|chmod|chown|format|shutdown|kill|pkill|killall",
  "curl|wget|nc|ncat|ssh|scp|sftp|rsync|git|gh|docker|sqlite3",
  "(?:node|python|pip|ruby|perl|php|lua)[0-9]*|deno|bun|bunx|npm|npx|pnpm|yarn|uv|uvx|java|make|cargo|go|swift",
  "osascript|launchctl|systemctl|crontab|at|schtasks|defaults|security|reg|regsvr32|rundll32|mshta|msiexec|wscript|cscript|certutil|bitsadmin",
].join("|");

/** A name of up to 40 characters that is none of `fora`. */
const nomeFora = (fora: string) => new RegExp(`^(?!(?:${fora})$)[a-z][a-z0-9_-]{0,39}$`);

const FICHA_MAX_BYTES = 4096;

const Semente = Schema.Struct({
  /** What the screens call the service. */
  nome: Schema.String,
  /** The API address, such as `https://tasks.example.com/api/v1`. */
  endereco: Schema.String,
  /** The routine kind the old version saved; also names its credential and permissions. */
  tipoAntigo: Schema.String.check(Schema.isPattern(nomeFora(DA_APP))),
  /** Only when the old token is not in the app: a file with it, plain or `{"token": "…"}`. */
  fichaEm: Schema.optionalKey(Schema.String),
  /** The service's command-line programs the legacy assistant may keep running. */
  comandos: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isPattern(nomeFora(DO_SISTEMA)))),
  ),
});
type Semente = typeof Semente.Type;

const descodificarFichaEmJson = Schema.decodeOption(
  Schema.fromJsonString(Schema.Struct({ token: Schema.String })),
);
const decodificarSemente = Schema.decodeUnknownEffect(Schema.fromJsonString(Semente));

/** Why a seed did not finish, for the notice the person gets: never a path, address or token. */
export type RazaoDaSemente = "ficheiro" | "endereco" | "outroEndereco" | "ficha" | "outra";

const falha = (razao: RazaoDaSemente, message: string) =>
  Object.assign(new Error(message), { razao });

// Set by the run at start and read by the routines, which start after it.
let porAcabar: RazaoDaSemente | undefined;
export const falhaDaSemente = (): RazaoDaSemente | undefined => porAcabar;

const segredoAntigoDe = (tipo: string) => `joca-${tipo}-token`;

/** A token file is a small ordinary one: not a link, a pipe (which would hang), a folder or big. */
const lerFicheiroDaFicha = Effect.fnUntraced(function* (ficheiro: string) {
  const fs = yield* FileSystem.FileSystem;
  // `stat` follows a link, so ask first whether it is one.
  const atalho = yield* fs.readLink(ficheiro).pipe(Effect.option);
  const info = yield* fs.stat(ficheiro).pipe(Effect.option);
  if (
    Option.isSome(atalho) ||
    Option.isNone(info) ||
    info.value.type !== "File" ||
    Number(info.value.size) > FICHA_MAX_BYTES
  ) {
    return Option.none<string>();
  }
  return yield* fs.readFileString(ficheiro).pipe(Effect.option);
});

/** The token the old version used: the app's secret store first, then the files it also read. */
const fichaAntiga = Effect.fnUntraced(function* (semente: Semente) {
  const cofre = yield* ServerSecretStore;
  const guardada = yield* cofre.get(segredoAntigoDe(semente.tipoAntigo));
  if (Option.isSome(guardada)) return new TextDecoder().decode(guardada.value).trim();
  const path = yield* Path.Path;
  const casa = yield* HostProcess.HomeDirectory;
  const ficheiros = [
    ...(semente.fichaEm === undefined ? [] : [semente.fichaEm.replace(/^~(?=[\\/])/, () => casa)]),
    path.join(casa, ".config", semente.tipoAntigo, "token"),
  ];
  for (const ficheiro of ficheiros) {
    const texto = yield* lerFicheiroDaFicha(ficheiro);
    if (Option.isNone(texto)) continue;
    const ficha = Option.match(descodificarFichaEmJson(texto.value), {
      onNone: () => texto.value.trim(),
      onSome: ({ token }) => token.trim(),
    });
    if (fichaValida(ficha)) return ficha;
  }
  return undefined;
});

const permissoesAntigas = Effect.fnUntraced(function* (tipo: string) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ readonly id: string }>`
    SELECT permission_id AS id FROM assistant_permissions
    WHERE target = ${`connection:${tipo}`} AND revoked_at IS NULL
  `;
});

/**
 * Routines and permissions first, the connection last, so nothing sees the service before they are
 * ready. Then a reading of what was saved: it succeeds only when nothing is left to do.
 */
const passar = Effect.fn("JocaTarefas.passar")(function* (semente: Semente) {
  const tipo = semente.tipoAntigo;
  const endereco = lerEndereco(semente.endereco);
  if (endereco === undefined) {
    return yield* Effect.fail(falha("endereco", "The seed's `endereco` must be an https address."));
  }
  const anterior = Option.getOrUndefined(yield* lerLigacao);
  if (anterior !== undefined && anterior.endereco !== endereco) {
    return yield* Effect.fail(
      falha(
        "outroEndereco",
        "A task service at another address is already connected; nothing was moved.",
      ),
    );
  }
  const ficha = anterior?.ficha ?? (yield* fichaAntiga(semente));
  if (ficha === undefined) {
    return yield* Effect.fail(
      falha("ficha", "The old token was not found; add `fichaEm` to the seed."),
    );
  }
  const nome = (anterior?.nome ?? semente.nome).trim();
  const id = anterior?.id ?? idDaLigacao(nome, endereco);

  const cofre = yield* ServerSecretStore;
  const antigo = yield* cofre.get(segredoAntigoDe(tipo));
  const porPassar = (yield* listarRotinas).filter((rotina) => porMigrar(rotina, tipo));
  const semeadas = yield* lerSemeadas;
  // Without a trace of it, `connection:<tipo>` may be some other account's: it stays.
  const eraDasTarefas =
    Option.isSome(antigo) || porPassar.length > 0 || semeadas.semeadas.includes(tipo);
  for (const rotina of porPassar) {
    yield* mudarRotina(rotina.id, (atual) => migrarRotina(atual, tipo));
  }
  if (semeadas.semeadas.includes(tipo)) {
    yield* gravarSemeadas({
      ...semeadas,
      semeadas: semeadasComoTarefas(semeadas.semeadas, tipo),
    });
  }
  if (eraDasTarefas) {
    const sql = yield* SqlClient.SqlClient;
    // Allowed "always" before, allowed still: only here, never because the names match.
    yield* sql`
      UPDATE OR IGNORE assistant_permissions SET target = ${`connection:${id}`}
      WHERE target = ${`connection:${tipo}`} AND revoked_at IS NULL
    `;
    // What stayed behind was already set under the new name, which wins.
    const momento = DateTime.formatIso(yield* DateTime.now);
    yield* sql`
      UPDATE assistant_permissions SET revoked_by = 'owner', revoked_at = ${momento}
      WHERE target = ${`connection:${tipo}`} AND revoked_at IS NULL
    `;
  }

  yield* guardarLigacao({
    nome,
    endereco,
    ficha,
    segredoAntigo: Option.isSome(antigo) ? segredoAntigoDe(tipo) : undefined,
    comandos: semente.comandos,
  });

  const gravada = Option.getOrUndefined(yield* lerLigacao);
  const rotinas = yield* listarRotinas;
  const relidas = yield* lerSemeadas;
  if (
    gravada?.id !== id ||
    rotinas.some((rotina) => porMigrar(rotina, tipo)) ||
    relidas.semeadas.includes(tipo) ||
    (eraDasTarefas && (yield* permissoesAntigas(tipo)).length > 0)
  ) {
    return yield* Effect.fail(falha("outra", "Something could not be moved."));
  }
});

/** Runs the seed, if there is one. Never fails: an unfinished one stays for the next start. */
export const passarSemente = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const ficheiro = path.join(baseDir, FICHEIRO_DA_SEMENTE);
  porAcabar = undefined;
  if (!(yield* fs.exists(ficheiro))) return;
  const semente = yield* decodificarSemente(yield* fs.readFileString(ficheiro)).pipe(
    Effect.mapError(() =>
      falha("ficheiro", "The seed file must have `nome`, `endereco` and `tipoAntigo`."),
    ),
  );
  yield* passar(semente);
  yield* fs.remove(ficheiro);
  yield* Effect.logInfo("JOCA moved the old task service to a connection");
}).pipe(
  Effect.catch((cause) => {
    porAcabar =
      Predicate.hasProperty(cause, "razao") && Predicate.isString(cause.razao)
        ? (cause.razao as RazaoDaSemente)
        : "outra";
    // The seed holds the service's address: only what went wrong is logged.
    return Effect.logWarning(
      "JOCA could not finish the task service seed; it stays for the next start",
      { cause: cause instanceof Error ? cause.message : String(cause) },
    );
  }),
);

/** At start: the seed first, then what the tools and screens show. */
export const arrancarTarefas = passarSemente.pipe(Effect.andThen(carregarLigacao));
