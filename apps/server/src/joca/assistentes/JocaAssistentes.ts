import {
  AssistantId,
  EnvironmentId,
  IsoDateTime,
  JocaAssistant,
  JocaAssistantImportChecks,
  JocaAssistantImportStatus,
  JocaAssistantsError,
  type JocaAssistantsSnapshot,
  JocaAssistantVoice,
  JocaProactivity,
  ModelSelection,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { PARADO_PELA_REPOSICAO } from "../copias/espera.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";

import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { definirSecretarias } from "../assistente/perfil.ts";
import { temPerfilHerdado } from "./herdado.ts";
import { passagemFechada } from "./mudado.ts";
import { caminhoReal, dentroDe } from "../permissoes/caminhos.ts";
import { PASTA_DOS_APAGADOS, PASTA_DOS_ASSISTENTES } from "./criar.ts";
import {
  AUTORIDADE_ILEGIVEL,
  type AutoridadeDoFio,
  decidirAutoridade,
  SEM_AUTORIDADE,
} from "./autoridade.ts";
import {
  daPessoa,
  doTurnoAntes,
  fiosQueFalam,
  type MensagemQueChega,
  nomeiaDaqui,
  origensDe,
  Ponto,
} from "./deQuemFala.ts";

export class JocaAssistentes extends Context.Service<
  JocaAssistentes,
  {
    readonly listar: Effect.Effect<ReadonlyArray<JocaAssistant>, JocaAssistantsError>;
    readonly obter: (id: AssistantId) => Effect.Effect<JocaAssistant, JocaAssistantsError>;
    /** The assistant's own folder, whatever its state. */
    readonly secretaria: (id: AssistantId) => Effect.Effect<string, JocaAssistantsError>;
    /** The one that was JOCA before there were assistants, wherever its import stands. */
    readonly importado: Effect.Effect<
      Option.Option<{ readonly id: AssistantId; readonly pasta: string }>,
      JocaAssistantsError
    >;
    /** Projects that are an assistant's folder, deleted ones included: no project list shows them. */
    readonly projetos: Effect.Effect<ReadonlyArray<ProjectId>, JocaAssistantsError>;
    /** How far bringing that one in got; null when there was none. */
    readonly importacao: Effect.Effect<JocaAssistantImportStatus | null, JocaAssistantsError>;
    /** What the project's assistant knows is still to be brought in: a chat would answer without it. */
    readonly porTrazer: (projectId: ProjectId) => Effect.Effect<boolean, JocaAssistantsError>;
    /** The current snapshot first, then one after each change. */
    readonly mudancas: Stream.Stream<JocaAssistantsSnapshot, JocaAssistantsError>;
    /** Sends a new snapshot. Whoever writes to a table the snapshot reads calls it afterwards. */
    readonly publicarMudanca: Effect.Effect<void>;
    /**
     * Read for every action. A chat of the person's keeps the limits of an assistant that wrote to
     * it until the person writes there again.
     */
    readonly autoridadeDoFio: (threadId: ThreadId) => Effect.Effect<AutoridadeDoFio>;
    /** Who is behind a message that is arriving at a chat, by the same rule. */
    readonly autoridadeDaMensagem: (mensagem: MensagemQueChega) => Effect.Effect<AutoridadeDoFio>;
    /** Whose chat it is, whoever wrote last. Null: there is no such chat here. */
    readonly donoDoFio: (threadId: ThreadId) => Effect.Effect<AutoridadeDoFio | null>;
    /** The assistant whose folder this project or path is, or is inside. */
    readonly donoDaPasta: (
      onde: { readonly projectId: ProjectId } | { readonly caminho: string },
    ) => Effect.Effect<{ readonly id: AssistantId; readonly name: string } | null, SqlError>;
  }
>()("t3/joca/assistentes/JocaAssistentes") {}

export const StoredImage = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("file"), file: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("icon"), name: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("builtin"), name: Schema.Literal("eye") }),
]);

export type StoredImage = typeof StoredImage.Type;

const AssistantRow = Schema.Struct({
  id: AssistantId,
  name: Schema.String,
  state: JocaAssistant.fields.state,
  origin: JocaAssistant.fields.origin,
  projectId: Schema.NullOr(ProjectId),
  mainThreadId: Schema.NullOr(ThreadId),
  image: Schema.NullOr(Schema.fromJsonString(StoredImage)),
  voice: Schema.NullOr(Schema.fromJsonString(JocaAssistantVoice)),
  modelSelection: Schema.NullOr(Schema.fromJsonString(ModelSelection)),
  proactivity: Schema.NullOr(Schema.fromJsonString(JocaProactivity)),
  revision: JocaAssistant.fields.revision,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
const decodeAssistant = Schema.decodeUnknownEffect(AssistantRow);

/** One broken row must not hide the other assistants. Without its extras, most still open. */
const lerLinha = (row: object) =>
  decodeAssistant(row).pipe(
    Effect.catch((cause) =>
      Effect.logError("An assistant's row is broken", { row, cause }).pipe(
        Effect.andThen(
          decodeAssistant({
            ...row,
            image: null,
            voice: null,
            modelSelection: null,
            proactivity: null,
          }),
        ),
      ),
    ),
    Effect.option,
  );

/** The memory of before: what the person shares with every assistant, and what was only JOCA's. */
const Factos = Schema.Struct({
  global: Schema.Array(Schema.String),
  propria: Schema.Array(Schema.String),
});

/** What `assistant_imports.checks_json` holds. */
export const ImportGuardado = Schema.Struct({
  messages: Schema.optional(JocaAssistantImportChecks.fields.messages),
  memories: Schema.optional(JocaAssistantImportChecks.fields.memories),
  routines: Schema.optional(JocaAssistantImportChecks.fields.routines),
  /** Seen in the memory by an earlier try: one that is gone since was deleted. */
  vieram: Schema.optional(Factos),
  /** What the last check asked the person about. */
  emFalta: Schema.optional(Factos),
  /** Neither its folder nor a whole copy of it. */
  semPasta: Schema.optional(Schema.Boolean),
});
export type ImportGuardado = typeof ImportGuardado.Type;

const ImportRow = Schema.Struct({
  assistantId: AssistantId,
  step: JocaAssistantImportStatus.fields.step,
  guardado: Schema.NullOr(Schema.fromJsonString(ImportGuardado)),
  error: Schema.NullOr(Schema.String),
  copyFolder: Schema.String,
});
const decodeImports = Schema.decodeUnknownEffect(Schema.Array(ImportRow));

const estadoDaImportacao = ({
  guardado,
  ...linha
}: typeof ImportRow.Type): JocaAssistantImportStatus => {
  const { messages, memories, routines, emFalta, semPasta = false } = guardado ?? {};
  const missingMemories = emFalta === undefined ? [] : [...emFalta.global, ...emFalta.propria];
  return {
    ...linha,
    checks:
      messages === undefined || memories === undefined || routines === undefined
        ? null
        : { messages, memories, routines },
    ...(missingMemories.length === 0 ? {} : { missingMemories }),
    ...(semPasta
      ? { canEnd: "leave" as const }
      : linha.step === "verify" && (linha.error !== null || missingMemories.length > 0)
        ? { canEnd: "accept" as const }
        : {}),
  };
};

const ThreadFactsRow = Schema.Struct({
  mainOf: Schema.NullOr(AssistantId),
  isBot: Schema.Int,
  promoted: Schema.Int,
  botAssistantId: Schema.NullOr(AssistantId),
  botEnvironmentId: Schema.NullOr(EnvironmentId),
  routineOf: Schema.NullOr(AssistantId),
  relationship: Schema.NullOr(Schema.String),
  parentThreadId: Schema.NullOr(ThreadId),
  folderOf: Schema.NullOr(AssistantId),
});
const decodeThreadFacts = Schema.decodeUnknownEffect(Schema.Array(ThreadFactsRow));

const TurnMessageRow = Schema.Struct({
  /** Null: it is arriving now. */
  at: Schema.NullOr(Schema.String),
  senderThreadId: Schema.NullOr(ThreadId),
  assistantId: Schema.NullOr(AssistantId),
  environmentId: Schema.NullOr(EnvironmentId),
  routineOf: Schema.NullOr(AssistantId),
  fios: Schema.fromJsonString(Schema.Array(ThreadId)),
  origens: Schema.fromJsonString(Schema.Array(Ponto)),
  /** 0: neither the person wrote it nor does it say where it comes from. */
  sabida: Schema.Int,
});
const decodeTurnMessages = Schema.decodeUnknownEffect(Schema.Array(TurnMessageRow));
const emJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const MAX_PASSADO = 5000;

const desconhecido = () =>
  new JocaAssistantsError({
    reason: "not-found",
    detail: "This assistant does not exist on this machine.",
  });

const readFailed = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((cause) => Effect.logError("Could not read the assistants", { cause })),
    Effect.mapError(
      () => new JocaAssistantsError({ reason: "io", detail: "Could not read the assistants." }),
    ),
  );

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const environment = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const changes = yield* PubSub.sliding<void>(1);

  const listar = Effect.gen(function* () {
    const environmentId = yield* environment.getEnvironmentId;
    const rows = yield* sql`
      SELECT assistant_id AS id, name, state, origin, project_id AS "projectId",
        main_thread_id AS "mainThreadId", image_json AS image, voice_json AS voice,
        model_selection_json AS "modelSelection", proactivity_json AS proactivity, revision,
        created_at AS "createdAt", updated_at AS "updatedAt"
      FROM assistants ORDER BY created_at, assistant_id
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.flatMap((linhas) => Effect.forEach(linhas, lerLinha)),
      Effect.map((lidas) => lidas.flatMap(Option.toArray)),
    );
    return rows.map(({ image, ...row }): JocaAssistant => ({
      ...row,
      environmentId,
      image: image?.kind === "file" ? { kind: "file", revision: image.file } : image,
    }));
  }).pipe(readFailed, Effect.withSpan("JocaAssistentes.listar"));

  const obter = Effect.fn("JocaAssistentes.obter")(function* (id: AssistantId) {
    const assistant = (yield* listar).find((candidate) => candidate.id === id);
    if (assistant === undefined) return yield* desconhecido();
    return assistant;
  });

  const secretaria = Effect.fn("JocaAssistentes.secretaria")(function* (id: AssistantId) {
    const [linha] = yield* sql<{ pasta: string }>`
      SELECT workspace_root AS pasta FROM assistants WHERE assistant_id = ${id}
    `.pipe(NodeSqliteClient.readOnly, readFailed);
    if (linha === undefined) return yield* desconhecido();
    return linha.pasta;
  });

  /** Claude's adapter asks which folders are assistants' while it opens a session. */
  const anunciarSecretarias = sql<{ pasta: string; origem: string }>`
    SELECT workspace_root AS pasta, origin AS origem FROM assistants
    UNION
    SELECT p.workspace_root, a.origin FROM projection_projects AS p
      JOIN assistants AS a USING (project_id)
  `.pipe(
    NodeSqliteClient.readOnly,
    Effect.map((linhas) =>
      definirSecretarias(
        linhas.map(({ pasta }) => pasta),
        linhas.flatMap(({ pasta, origem }) => (temPerfilHerdado(pasta, origem) ? [pasta] : [])),
      ),
    ),
    Effect.catch((cause) => Effect.logWarning("Could not read the assistants' folders", { cause })),
  );
  yield* anunciarSecretarias;

  const importado = sql<{ id: AssistantId; pasta: string }>`
    SELECT assistant_id AS id, workspace_root AS pasta FROM assistants WHERE origin = 'legacy' LIMIT 1
  `.pipe(
    NodeSqliteClient.readOnly,
    readFailed,
    Effect.map((linhas) => Option.fromNullishOr(linhas[0])),
    Effect.withSpan("JocaAssistentes.importado"),
  );

  const projetos = sql<{ id: ProjectId }>`
    SELECT project_id AS id FROM assistants WHERE project_id IS NOT NULL
    UNION
    SELECT project_id FROM projection_projects
    WHERE deleted_at IS NULL
      AND (
        replace(workspace_root, '\\', '/') LIKE ${`%/${PASTA_DOS_ASSISTENTES}/${PASTA_DOS_APAGADOS}/%`}
        -- Its folder was removed by hand before the assistant was deleted.
        OR replace(workspace_root, '\\', '/') LIKE ${`%/${PASTA_DOS_ASSISTENTES}/________-____-____-____-____________`}
      )
  `.pipe(
    NodeSqliteClient.readOnly,
    readFailed,
    Effect.map((linhas) => linhas.map(({ id }) => id)),
    Effect.withSpan("JocaAssistentes.projetos"),
  );

  const importacao = sql`
    SELECT assistant_id AS "assistantId", step, checks_json AS guardado, error,
      backup_dir AS "copyFolder"
    FROM assistant_imports
  `.pipe(
    NodeSqliteClient.readOnly,
    Effect.flatMap(decodeImports),
    readFailed,
    Effect.map(([lida]) => (lida === undefined ? null : estadoDaImportacao(lida))),
    Effect.withSpan("JocaAssistentes.importacao"),
  );

  const porTrazer = Effect.fn("JocaAssistentes.porTrazer")(function* (projectId: ProjectId) {
    const linhas = yield* sql`
      SELECT 1 FROM assistant_imports AS i
      LEFT JOIN assistants AS a ON a.assistant_id = i.assistant_id
      WHERE ${projectId} IN (i.assistant_id, a.project_id) AND i.step <> 'done'
        AND (a.assistant_id IS NULL OR i.step IN ('backup', 'identity', 'memory'))
    `.pipe(NodeSqliteClient.readOnly, readFailed);
    return linhas.length > 0;
  });

  const disco = Option.all({
    fileSystem: yield* Effect.serviceOption(FileSystem.FileSystem),
    path: yield* Effect.serviceOption(Path.Path),
    baseDir: Option.map(yield* Effect.serviceOption(ServerConfig.ServerConfig), (c) => c.baseDir),
  });
  /** The screens show where one that moved went. */
  const comPassagem = Effect.fnUntraced(function* (assistant: JocaAssistant) {
    if (Option.isNone(disco)) return assistant;
    const passagem = yield* passagemFechada({ ...disco.value, sql }, { assistantId: assistant.id });
    if (passagem === null) return assistant;
    return {
      ...assistant,
      moved: {
        kind: passagem.kind,
        machine: passagem.machine,
        ...(passagem.unconfirmed === true ? { unconfirmed: true as const } : {}),
        ...(passagem.unreadable === true ? { unreadable: true as const } : {}),
      },
    };
  });

  const instantaneo = Effect.fn("JocaAssistentes.instantaneo")(function* () {
    const assistants = yield* Effect.forEach(yield* listar, comPassagem);
    const [control] = yield* sql<{ suspendedAt: string | null; suspendedBy: string | null }>`
      SELECT suspended_at AS "suspendedAt", suspended_by AS "suspendedBy" FROM assistants_control
    `.pipe(NodeSqliteClient.readOnly, readFailed);
    const suspendedAt = control?.suspendedAt ?? null;
    return {
      assistants,
      suspendedAt,
      ...(suspendedAt !== null && control?.suspendedBy === PARADO_PELA_REPOSICAO
        ? { suspendedByRestore: true }
        : {}),
      import: yield* importacao,
    } satisfies JocaAssistantsSnapshot;
  });

  const mudancas = Stream.unwrap(
    Effect.map(PubSub.subscribe(changes), (subscription) =>
      // Subscribed before the first read, so a change in between is not lost.
      Stream.concat(Stream.succeed(undefined), Stream.fromSubscription(subscription)).pipe(
        Stream.mapEffect(instantaneo),
      ),
    ),
  );

  const lerFactos = Effect.fnUntraced(function* (threadId: ThreadId) {
    const rows = yield* sql`
      SELECT
        (SELECT assistant_id FROM assistants WHERE main_thread_id = t.thread_id) AS "mainOf",
        json_type(t.payload_json, '$.bot') IS 'object' AS "isBot",
        json_extract(t.payload_json, '$.bot.promotedAt') IS NOT NULL
          AND json_extract(t.payload_json, '$.bot.promotedBy') IS NOT 'agent' AS promoted,
        json_extract(t.payload_json, '$.bot.assistantId') AS "botAssistantId",
        json_extract(t.payload_json, '$.bot.assistantEnvironmentId') AS "botEnvironmentId",
        (SELECT CASE WHEN json_extract(m.payload_json, '$.scheduledTaskId') IS NOT NULL
            THEN coalesce(
              (SELECT assistant_id FROM scheduled_tasks
                WHERE task_id = json_extract(m.payload_json, '$.scheduledTaskId')),
              json_extract(t.payload_json, '$.bot.assistantId')) END
          FROM orchestration_v2_projection_runs AS r
          JOIN orchestration_v2_projection_messages AS m
            ON m.message_id = json_extract(r.payload_json, '$.userMessageId')
          WHERE r.thread_id = t.thread_id AND r.status <> 'queued'
            AND (json_extract(m.payload_json, '$.scheduledTaskId') IS NOT NULL
              OR json_extract(m.payload_json, '$.createdBy') = 'user')
          ORDER BY r.ordinal DESC LIMIT 1) AS "routineOf",
        json_extract(t.payload_json, '$.lineage.relationshipToParent') AS relationship,
        json_extract(t.payload_json, '$.lineage.parentThreadId') AS "parentThreadId",
        (SELECT assistant_id FROM assistants WHERE project_id = t.project_id) AS "folderOf"
      FROM orchestration_v2_projection_threads AS t WHERE t.thread_id = ${threadId}
    `.pipe(NodeSqliteClient.readOnly, Effect.flatMap(decodeThreadFacts));
    return Option.fromNullishOr(rows[0]);
  });

  /** What a message says of who is behind it; `turno`: the `payload_json` of the turn it opens. */
  const factosDaMensagem = (
    id: Statement.Fragment | string | null,
    payload: Statement.Fragment | string,
    turno: Statement.Fragment | string,
  ) => sql`
    json_extract(${payload}, '$.senderThreadId') AS "senderThreadId",
    json_extract(${payload}, '$.linkedSender.assistant.id') AS "assistantId",
    json_extract(${payload}, '$.linkedSender.assistant.environmentId') AS "environmentId",
    (SELECT assistant_id FROM scheduled_tasks
      WHERE task_id = json_extract(${payload}, '$.scheduledTaskId')) AS "routineOf",
    ${fiosQueFalam(sql, payload)} AS fios,
    ${origensDe(sql, id, payload, turno)} AS origens,
    ${daPessoa(sql, id, payload)}
      OR ${doTurnoAntes(sql, id, payload)}
      OR COALESCE(
        json_extract(${payload}, '$.senderThreadId'),
        json_extract(${payload}, '$.linkedSender'),
        json_extract(${payload}, '$.scheduledTaskId')
      ) IS NOT NULL
      OR ${nomeiaDaqui(sql, payload)} AS sabida
  `;

  /**
   * What entered a chat's turns up to `ate`, newest first, back to the last turn the person began
   * by writing; `todos`: back to the first of all. Everything else that starts one (an answer to a
   * request, background work that ended, a restart, a move) goes on under whoever ruled the turn
   * before, and whoever ruled the turn it comes from.
   */
  const mensagensDosTurnos = Effect.fnUntraced(function* (ate: Ponto, todos: boolean) {
    const inicio = sql`COALESCE(json_extract(r.payload_json, '$.startedAt'), r.requested_at)`;
    return yield* sql`
      WITH turnos AS (
        SELECT r.run_id, r.payload_json,
          ROW_NUMBER() OVER (
            ORDER BY r.status IN ('preparing', 'starting') DESC, ${inicio} DESC, r.ordinal DESC
          ) AS n,
          r.status <> 'rolled_back'
            AND COALESCE(
              json_extract(r.payload_json, '$.manualContinuationOfRunId'),
              json_extract(r.payload_json, '$.restartContinuationOfRunId'),
              json_extract(r.payload_json, '$.usageLimitContinuationOfRunId')
            ) IS NULL
            AND EXISTS (
              SELECT 1 FROM orchestration_v2_projection_messages AS m
              WHERE m.message_id = json_extract(r.payload_json, '$.userMessageId')
                AND ${daPessoa(sql, sql`m.message_id`, sql`m.payload_json`)}
            ) AS "daPessoa"
        FROM orchestration_v2_projection_runs AS r
        WHERE r.thread_id = ${ate.threadId} AND r.status <> 'queued'
          AND NOT (r.status = 'cancelled' AND json_extract(r.payload_json, '$.startedAt') IS NULL)
          AND ${
            ate.quando === null
              ? sql`1 = 1`
              : ate.ordinal === null
                ? sql`${inicio} <= ${ate.quando}`
                : sql`(${inicio}, r.ordinal) <= (${ate.quando}, ${ate.ordinal})`
          }
          -- One that was refused before it began ruled nothing.
          AND ${todos ? sql`json_extract(r.payload_json, '$.startedAt') IS NOT NULL` : sql`1 = 1`}
      )
      SELECT m.created_at AS at,
        ${factosDaMensagem(sql`m.message_id`, sql`m.payload_json`, sql`t.payload_json`)}
      FROM turnos AS t JOIN orchestration_v2_projection_messages AS m ON m.run_id = t.run_id
      WHERE m.role = 'user'
        AND t.n <= ${
          todos
            ? sql`${MAX_PASSADO}`
            : sql`COALESCE((SELECT MIN(n) FROM turnos WHERE "daPessoa"), ${MAX_PASSADO})`
        }
        AND ${
          ate.quando === null || ate.ordinal !== null
            ? sql`1 = 1`
            : sql`m.created_at <= ${ate.quando}`
        }
      ORDER BY t.n, m.created_at DESC
    `.pipe(NodeSqliteClient.readOnly, Effect.flatMap(decodeTurnMessages));
  });

  const decididaPorSi = Effect.fnUntraced(function* (threadId: ThreadId) {
    const factos = yield* lerFactos(threadId);
    if (Option.isNone(factos)) return null;
    const row = factos.value;
    const decidida = decidirAutoridade({
      mainOf: row.mainOf,
      bot:
        row.isBot === 0
          ? null
          : {
              promoted: row.promoted !== 0,
              assistantId: row.botAssistantId,
              environmentId: row.botEnvironmentId,
            },
      routineOf: row.routineOf,
      subagentOf: row.relationship === "subagent" ? row.parentThreadId : null,
      folderOf: row.folderOf,
    });
    return { decidida, pai: decidida === "parent" ? row.parentThreadId : null };
  });

  /** Who ruled a chat at a past moment does not change, and long chats ask it for every message. */
  const passado = new Map<string, AutoridadeDoFio>();

  interface Percurso {
    /** Chats being looked at, each at one moment: one that comes round again adds nothing. */
    readonly emCurso: Set<string>;
    voltou: boolean;
    /** Seen to the end without an assistant. Finding one ends the search. */
    readonly semNinguem: Set<string>;
  }
  const novoPercurso = (): Percurso => ({
    emCurso: new Set(),
    voltou: false,
    semNinguem: new Set(),
  });

  type LinhaDeMensagem = typeof TurnMessageRow.Type;
  /** The assistant behind a chat at that moment, as the one behind what came from there. */
  const deOutro = (
    onde: Ponto,
    percurso: Percurso,
    linhagem?: ReadonlySet<ThreadId>,
  ): Effect.Effect<AutoridadeDoFio | null, SqlError | Schema.SchemaError> =>
    autoridadeEm(onde, percurso, linhagem).pipe(
      Effect.map((autor): AutoridadeDoFio | null =>
        // A chat that cannot be found may be anyone's.
        autor === null || autor === AUTORIDADE_ILEGIVEL
          ? AUTORIDADE_ILEGIVEL
          : autor.tipo === "assistente"
            ? { ...autor, papel: "bot" }
            : null,
      ),
    );

  /** Who a message names: an assistant of another machine, a routine, the chats it comes from. */
  const quemDiz = Effect.fnUntraced(function* (
    threadId: ThreadId,
    { at, senderThreadId, assistantId, environmentId, routineOf, fios }: LinhaDeMensagem,
    percurso: Percurso,
  ): Effect.fn.Return<AutoridadeDoFio | null, SqlError | Schema.SchemaError> {
    if (environmentId !== null) {
      return {
        tipo: "assistente",
        assistantId,
        environmentId:
          environmentId === (yield* environment.getEnvironmentId) ? null : environmentId,
        papel: "bot",
      };
    }
    if (routineOf !== null) {
      return {
        tipo: "assistente",
        assistantId: routineOf,
        environmentId: null,
        papel: "routine",
      };
    }
    for (const fio of new Set(senderThreadId === null ? fios : [senderThreadId, ...fios])) {
      // What a chat sends itself is of whoever ruled it when it did.
      if (fio === threadId && at === null) continue;
      const autor = yield* deOutro({ threadId: fio, quando: at, ordinal: null }, percurso);
      if (autor !== null) return autor;
    }
    return null;
  });

  /**
   * Who is behind a message: whoever it names, or ruled the turn it comes from. With neither known
   * it may be any assistant that ever ruled this chat.
   */
  const quemEstaPorTras = Effect.fnUntraced(function* (
    threadId: ThreadId,
    linha: LinhaDeMensagem,
    percurso: Percurso,
  ): Effect.fn.Return<AutoridadeDoFio | null, SqlError | Schema.SchemaError> {
    const dita = yield* quemDiz(threadId, linha, percurso);
    if (dita !== null) return dita;
    for (const origem of linha.origens) {
      const autor = yield* deOutro(origem, percurso);
      if (autor !== null) return autor;
    }
    if (linha.sabida !== 0 || linha.fios.length > 0 || linha.origens.length > 0) return null;
    // The newest is asked about first, and all that came before an older one came before it too.
    const desdeSempre = `${threadId}\ntodos`;
    if (percurso.semNinguem.has(desdeSempre)) return null;
    const antes = yield* mensagensDosTurnos({ threadId, quando: linha.at, ordinal: null }, true);
    for (const outra of antes) {
      const autor = yield* quemDiz(threadId, outra, percurso);
      if (autor !== null) return autor;
    }
    percurso.semNinguem.add(desdeSempre);
    return null;
  });

  const autoridadeEm = Effect.fnUntraced(function* (
    ate: Ponto,
    percurso: Percurso,
    linhagem: ReadonlySet<ThreadId> = new Set(),
  ): Effect.fn.Return<AutoridadeDoFio | null, SqlError | Schema.SchemaError> {
    const { threadId } = ate;
    if (linhagem.has(threadId)) return AUTORIDADE_ILEGIVEL;
    const chave = `${threadId}\n${ate.quando}\n${ate.ordinal}`;
    const sabida = passado.get(chave);
    if (sabida !== undefined) return sabida;
    if (percurso.semNinguem.has(chave)) return SEM_AUTORIDADE;
    if (percurso.emCurso.has(chave)) {
      percurso.voltou = true;
      return SEM_AUTORIDADE;
    }
    const propria = yield* decididaPorSi(threadId);
    if (propria === null) return null;
    const { decidida, pai } = propria;
    if (decidida !== "parent" && decidida.tipo === "assistente") return decidida;
    percurso.emCurso.add(chave);
    const antepassados = new Set([...linhagem, threadId]);
    const doPai = (quando: string | null) =>
      pai === null
        ? Effect.succeed(null)
        : deOutro({ threadId: pai, quando, ordinal: null }, percurso, antepassados);
    const procurar = Effect.gen(function* () {
      const mensagens = yield* mensagensDosTurnos(ate, false);
      for (const linha of mensagens) {
        const autor =
          (yield* quemEstaPorTras(threadId, linha, percurso)) ??
          // What a subagent was told to do stays under whoever ruled its parent when it was told.
          (yield* doPai(linha.at));
        if (autor !== null) return autor;
      }
      return mensagens.length === 0 ? yield* doPai(ate.quando) : null;
    });
    const autoridade = (yield* procurar) ?? (decidida === "parent" ? SEM_AUTORIDADE : decidida);
    percurso.emCurso.delete(chave);
    if (autoridade.tipo === "nenhuma") percurso.semNinguem.add(chave);
    // A turn may still be going on, and take more messages.
    if (
      ate.quando !== null &&
      ate.ordinal === null &&
      !percurso.voltou &&
      autoridade !== AUTORIDADE_ILEGIVEL
    ) {
      passado.set(chave, autoridade);
      if (passado.size > MAX_PASSADO) passado.delete(passado.keys().next().value!);
    }
    return autoridade;
  });

  const donoDaCadeia = Effect.fnUntraced(function* (threadId: ThreadId) {
    const vistos = new Set<ThreadId>();
    let atual: ThreadId | null = threadId;
    while (atual !== null && !vistos.has(atual)) {
      vistos.add(atual);
      const propria: Effect.Success<ReturnType<typeof decididaPorSi>> = yield* decididaPorSi(atual);
      if (propria === null) return atual === threadId ? null : AUTORIDADE_ILEGIVEL;
      if (propria.decidida !== "parent") {
        return propria.decidida.tipo === "assistente" && atual !== threadId
          ? { ...propria.decidida, papel: "bot" as const }
          : propria.decidida;
      }
      atual = propria.pai;
    }
    return AUTORIDADE_ILEGIVEL;
  });
  const naDuvidaPede = <A, E>(effect: Effect.Effect<A, E>) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not tell which assistant a chat belongs to; it will ask", {
          cause,
        }).pipe(Effect.as(AUTORIDADE_ILEGIVEL)),
      ),
    );
  const autoridadeDoFio = Effect.fn("JocaAssistentes.autoridadeDoFio")((threadId: ThreadId) =>
    autoridadeEm({ threadId, quando: null, ordinal: null }, novoPercurso()).pipe(
      Effect.map((quem) => quem ?? AUTORIDADE_ILEGIVEL),
      naDuvidaPede,
    ),
  );
  const autoridadeDaMensagem = Effect.fn("JocaAssistentes.autoridadeDaMensagem")(function* (
    mensagem: MensagemQueChega,
  ) {
    const { threadId, id, messageId } = mensagem;
    const payload = yield* emJson(mensagem);
    const linhas = yield* sql`
      SELECT NULL AS at, ${factosDaMensagem(messageId ?? id ?? null, payload, payload)}
    `.pipe(NodeSqliteClient.readOnly, Effect.flatMap(decodeTurnMessages));
    const percurso = novoPercurso();
    for (const linha of linhas) {
      const autor = yield* quemEstaPorTras(threadId, linha, percurso);
      if (autor !== null) return autor;
    }
    const [antes] = yield* sql<{ readonly dele: number }>`
      SELECT ${doTurnoAntes(sql, messageId ?? id ?? null, payload)} AS dele
    `.pipe(NodeSqliteClient.readOnly);
    return antes?.dele === 1 ? yield* autoridadeDoFio(threadId) : SEM_AUTORIDADE;
  }, naDuvidaPede);
  const donoDoFio = Effect.fn("JocaAssistentes.donoDoFio")((threadId: ThreadId) =>
    donoDaCadeia(threadId).pipe(naDuvidaPede),
  );

  const donoDaPasta: JocaAssistentes["Service"]["donoDaPasta"] = Effect.fn(
    "JocaAssistentes.donoDaPasta",
  )(function* (onde) {
    const donos = yield* sql<{
      readonly id: AssistantId;
      readonly name: string;
      readonly projectId: ProjectId | null;
      readonly pasta: string;
    }>`
      SELECT assistant_id AS id, name, project_id AS "projectId", workspace_root AS pasta
      FROM assistants
    `;
    let caminho = "caminho" in onde ? onde.caminho : undefined;
    if ("projectId" in onde) {
      const dele = donos.find((dono) => dono.projectId === onde.projectId);
      if (dele !== undefined) return { id: dele.id, name: dele.name };
      const projetos = yield* sql<{ readonly raiz: string }>`
        SELECT workspace_root AS raiz FROM projection_projects WHERE project_id = ${onde.projectId}
      `;
      caminho = projetos[0]?.raiz;
    }
    if (caminho === undefined) return null;
    const real = caminhoReal(caminho);
    const dono = donos.find(({ pasta }) => dentroDe(real, caminhoReal(pasta), true));
    return dono === undefined ? null : { id: dono.id, name: dono.name };
  });

  return JocaAssistentes.of({
    listar,
    obter,
    secretaria,
    importado,
    projetos,
    importacao,
    porTrazer,
    mudancas,
    publicarMudanca: anunciarSecretarias.pipe(
      Effect.andThen(PubSub.publish(changes, undefined)),
      Effect.asVoid,
    ),
    autoridadeDoFio,
    autoridadeDaMensagem,
    donoDoFio,
    donoDaPasta,
  });
});

export const layer = Layer.effect(JocaAssistentes, make).pipe(
  // The server does not start without its identity, so this never adds a failure of its own.
  Layer.provide(Layer.orDie(ServerEnvironment.layerIdentity)),
);
