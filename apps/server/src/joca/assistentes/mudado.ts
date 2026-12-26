// Joca Studio — um assistente que mudou de computador fica cá parado e marcado, sem receber mensagens nem
// correr rotinas, até alguém o voltar a ligar. O orquestrador importa este ficheiro: nada daqui o pode
// importar de volta.
import {
  type AssistantId,
  EnvironmentId,
  IsoDateTime,
  type ProjectId,
  ScheduledTaskId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * Where moves were kept at first: in the desk, which the assistant itself writes. Still read, so the
 * ones made then hold; a new move is kept with the server's data.
 */
export const PASSAGEM = ".passagem.json";

/** Where the assistant went or came from, and which routines wait to be turned on. */
export const Passagem = Schema.Struct({
  kind: Schema.Literals(["left", "arrived"]),
  machine: Schema.String,
  /** The other machine, when it was kept. */
  environment: Schema.optionalKey(EnvironmentId),
  at: IsoDateTime,
  /** The routines and alarms that wait to be turned on. */
  routines: Schema.Array(ScheduledTaskId),
  /** It takes no messages here: it is leaving or left, or it arrived and nobody turned it on yet. */
  closed: Schema.optionalKey(Schema.Boolean),
  /** It left, and nothing yet says the other machine has it. */
  unconfirmed: Schema.optionalKey(Schema.Literal(true)),
  /** There is a note of a move, but it does not read: stopped, in case the other one works. */
  unreadable: Schema.optionalKey(Schema.Literal(true)),
});
export type Passagem = typeof Passagem.Type;
const decodePassagem = Schema.decodeUnknownOption(Schema.fromJsonString(Passagem));

const ILEGIVEL: Passagem = {
  kind: "left",
  machine: "",
  at: "1970-01-01T00:00:00.000Z",
  routines: [],
  closed: true,
  unreadable: true,
};

export interface LugarDaPassagem {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  /** The server's data folder, out of every assistant's reach. */
  readonly baseDir: string;
}

export const ficheiroDaPassagem = (
  { path, baseDir }: LugarDaPassagem,
  assistantId: AssistantId,
): string => path.join(baseDir, "joca", "passagens", `${encodeURIComponent(assistantId)}.json`);

export const lerPassagemDe = Effect.fnUntraced(function* (
  lugar: LugarDaPassagem,
  assistantId: AssistantId,
  secretaria: string,
) {
  for (const ficheiro of [
    ficheiroDaPassagem(lugar, assistantId),
    lugar.path.join(secretaria, PASSAGEM),
  ]) {
    const lido = yield* lugar.fileSystem.readFileString(ficheiro).pipe(
      Effect.map((texto) => Option.getOrElse(decodePassagem(texto), () => ILEGIVEL)),
      Effect.catch((cause) =>
        cause.reason._tag === "NotFound" ? Effect.succeed(null) : Effect.succeed(ILEGIVEL),
      ),
    );
    if (lido?.unreadable === true) {
      yield* Effect.logWarning("The note of an assistant's move does not read", { ficheiro });
    }
    if (lido !== null) return lido;
  }
  return null;
});

export const apagarPassagemDe = (
  lugar: LugarDaPassagem,
  assistantId: AssistantId,
  secretaria: string,
) =>
  Effect.forEach(
    [ficheiroDaPassagem(lugar, assistantId), lugar.path.join(secretaria, PASSAGEM)],
    (ficheiro) => lugar.fileSystem.remove(ficheiro, { recursive: true, force: true }),
    { discard: true },
  );

type De =
  | { readonly assistantId: AssistantId }
  /** A chat: the assistant whose folder it is in, and the one it works for as a bot elsewhere. */
  | { readonly projectId: ProjectId; readonly botDe: AssistantId | null };

/** The move that keeps this assistant, or the one behind a chat, stopped here; null: it may work. */
export const passagemFechada = Effect.fn("JocaAssistentes.passagemFechada")(function* (
  servicos: LugarDaPassagem & { readonly sql: SqlClient.SqlClient },
  de: De,
) {
  const { sql } = servicos;
  const linhas = yield* sql<{ id: AssistantId; pasta: string }>`
    SELECT assistant_id AS id, workspace_root AS pasta FROM assistants
    WHERE ${
      "projectId" in de
        ? sql`project_id = ${de.projectId} OR assistant_id = ${de.botDe}`
        : sql`assistant_id = ${de.assistantId}`
    }
  `.pipe(
    NodeSqliteClient.readOnly,
    Effect.catch((cause) =>
      Effect.logWarning("Could not read whether an assistant moved", { cause }).pipe(Effect.as([])),
    ),
  );
  for (const { id, pasta } of linhas) {
    const passagem = yield* lerPassagemDe(servicos, id, pasta);
    if (passagem?.closed === true) return passagem;
  }
  return null;
});
