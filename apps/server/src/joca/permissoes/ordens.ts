/**
 * Who a chat in YOLO mode is working for in this turn. The mode is the owner's word to the chat, so
 * what another chat, a routine or another machine writes there does not get it by itself: the owner
 * is asked once whether that order counts. Who wrote it is only ever read in what the server keeps
 * beside a message, never in its words.
 */
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { FORMAS_DE_MENSAGEM, origensDe, Ponto } from "../assistentes/deQuemFala.ts";

/** A chat, and each one it works for, up to the one that launched them all. */
export interface Elo {
  readonly threadId: ThreadId;
  readonly ligado: number;
  /** Who launched it, when that is a chat of another machine. */
  readonly longe: EnvironmentId | null;
  readonly lancador: ThreadId | null;
}

type DeQuem =
  | { readonly tipo: "chat"; readonly threadId: ThreadId }
  | { readonly tipo: "rotina"; readonly taskId: string }
  | {
      readonly tipo: "maquina";
      readonly ambiente: EnvironmentId;
      readonly titulo: string;
      /** It launched this chat. */
      readonly lancador: boolean;
    }
  | { readonly tipo: "desconhecido" };

export interface Ordem {
  readonly messageId: MessageId;
  /** The chat that was told to. */
  readonly threadId: ThreadId;
  readonly de: DeQuem;
}

export type ModoYolo =
  | { readonly tipo: "nao" }
  /** `confirmada`: because the owner said yes to who wrote. */
  | { readonly tipo: "sim"; readonly confirmada: boolean }
  /** On, and the owner has not said whether this order counts. */
  | { readonly tipo: "falta"; readonly ordem: Ordem }
  | { readonly tipo: "recusada" };

const PAGINA = 20;

/** Written by the app about work that goes on: whoever ruled the chat until then still does. */
const DA_APP = Object.keys(FORMAS_DE_MENSAGEM).filter(
  (forma) =>
    !["async-answer:", "message:mcp:", "scheduled-task-message:"].includes(forma) &&
    // The first words of a chat that another one opened.
    !["message:delegated-task:", "message:provider:"].includes(forma),
);

const Linha = Schema.Struct({
  turno: Schema.String,
  inicio: Schema.String,
  ordinal: Schema.Int,
  /** Undone, or going on with the turn before. */
  segue: Schema.Int,
  abre: Schema.NullOr(Schema.Int),
  id: Schema.NullOr(MessageId),
  em: Schema.NullOr(Schema.String),
  /** When its words were written; null when they were undone, or only go on with the turn before. */
  escrita: Schema.NullOr(Schema.String),
  criou: Schema.NullOr(Schema.String),
  fonte: Schema.NullOr(Schema.String),
  /** Of work that ended or changed, such as a bot's result. */
  aviso: Schema.NullOr(Schema.Int),
  tarefa: Schema.NullOr(Schema.String),
  ambiente: Schema.NullOr(EnvironmentId),
  chatDeLa: Schema.NullOr(ThreadId),
  tituloDeLa: Schema.NullOr(Schema.String),
  chat: Schema.NullOr(ThreadId),
  reescrita: Schema.NullOr(Schema.Int),
  /** The chat that answered what this one asked. */
  respondeu: Schema.NullOr(ThreadId),
  origens: Schema.NullOr(Schema.fromJsonString(Schema.Array(Ponto))),
});
type Linha = typeof Linha.Type;
const decodeLinhas = Schema.decodeUnknownEffect(Schema.Array(Linha));

interface Mandada extends Ordem {
  /** When the person last wrote to the chat, in what was looked at to find it. */
  readonly pessoaEm: string | null;
}

interface Resposta {
  readonly confirmada: boolean;
  readonly em: string;
}

const maisTarde = (um: string | null, outro: string | null): string | null =>
  um === null || (outro !== null && outro > um) ? outro : um;

export const abrirOrdens = Effect.fn("ordens.abrir")(function* <E, R>(
  cadeia: (threadId: ThreadId) => Effect.Effect<ReadonlyArray<Elo>, E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  const continua = sql`
    json_extract(t.payload_json, '$.manualContinuationOfRunId'),
    json_extract(t.payload_json, '$.restartContinuationOfRunId'),
    json_extract(t.payload_json, '$.usageLimitContinuationOfRunId')
  `;

  /** The turns of a chat up to `ate`, newest first, with what was written in each. */
  const turnosDe = (ate: Ponto, salto: number) => {
    const inicio = sql`COALESCE(json_extract(r.payload_json, '$.startedAt'), r.requested_at)`;
    const turno = sql`t.payload_json`;
    const id = sql`m.message_id`;
    const mensagem = sql`m.payload_json`;
    return sql`
        WITH turnos AS (
          SELECT r.run_id, r.ordinal, r.status, r.payload_json, ${inicio} AS inicio,
            json_extract(r.payload_json, '$.userMessageId') AS primeira,
            ROW_NUMBER() OVER (
              ORDER BY r.status IN ('preparing', 'starting') DESC, ${inicio} DESC, r.ordinal DESC
            ) AS n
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
          ORDER BY n LIMIT ${PAGINA} OFFSET ${salto}
        )
        SELECT t.run_id AS turno, t.inicio, t.ordinal,
          t.status = 'rolled_back' OR COALESCE(${continua}) IS NOT NULL AS segue,
          ${id} = t.primeira AS abre, ${id} AS id, m.created_at AS em,
          -- Out of the queue into a turn it counts as sent then, whoever moved it.
          CASE WHEN t.status <> 'rolled_back' AND NOT (
            ${id} = t.primeira AND COALESCE(${continua}) IS NOT NULL
          ) THEN COALESCE((
            SELECT MIN(q.requested_at) FROM orchestration_v2_projection_runs AS q
            WHERE q.thread_id = ${ate.threadId} AND q.status = 'cancelled'
              AND json_extract(q.payload_json, '$.userMessageId') = ${id}
          ), m.created_at) END AS escrita,
          json_extract(${mensagem}, '$.createdBy') AS criou,
          json_extract(${mensagem}, '$.creationSource') AS fonte,
          CASE WHEN ${id} IS NOT NULL THEN COALESCE(
            json_extract(${mensagem}, '$.notification'),
            json_extract(${mensagem}, '$.delegatedCompletion')
          ) IS NOT NULL END AS aviso,
          json_extract(${mensagem}, '$.scheduledTaskId') AS tarefa,
          json_extract(${mensagem}, '$.linkedSender.environmentId') AS ambiente,
          json_extract(${mensagem}, '$.linkedSender.threadId') AS "chatDeLa",
          json_extract(${mensagem}, '$.linkedSender.title') AS "tituloDeLa",
          json_extract(${mensagem}, '$.senderThreadId') AS chat,
          json_extract(${mensagem}, '$.context.rewritten') AS reescrita,
          CASE WHEN ${id} LIKE 'async-answer:%' THEN (
            SELECT json_extract(i.payload_json, '$.answeredBy.threadId')
            FROM orchestration_v2_projection_turn_items AS i
            WHERE i.thread_id = ${ate.threadId} AND i.type = 'user_input_request'
              AND json_extract(i.payload_json, '$.questionAnswer.requestId')
                = substr(${id}, length('async-answer:') + 1)
          ) END AS respondeu,
          CASE WHEN ${id} IS NOT NULL THEN ${origensDe(sql, id, mensagem, turno)} END AS origens
        FROM turnos AS t
        LEFT JOIN orchestration_v2_projection_messages AS m
          ON (m.run_id = t.run_id OR m.message_id = t.primeira) AND m.role = 'user'
            AND ${
              ate.quando === null || ate.ordinal !== null
                ? sql`1 = 1`
                : sql`m.created_at <= ${ate.quando}`
            }
        ORDER BY t.n, m.created_at DESC
      `.pipe(Effect.flatMap(decodeLinhas));
  };

  /** «app»: nobody new is behind it. A chat that rules this one, or works for it, by its id. */
  const quemEscreveu = Effect.fnUntraced(function* (
    threadId: ThreadId,
    linha: Linha & { readonly id: MessageId },
    acima: ReadonlyArray<Elo>,
  ): Effect.fn.Return<"app" | "pessoa" | { readonly segundo: ThreadId } | DeQuem, E, R> {
    const { id, criou, tarefa, ambiente, chatDeLa } = linha;
    if (linha.aviso === 1) return "app";
    if (tarefa !== null) return { tipo: "rotina", taskId: tarefa };
    const [este, pai] = acima;
    if (ambiente !== null) {
      return {
        tipo: "maquina",
        ambiente,
        titulo: linha.tituloDeLa ?? "",
        lancador: este?.longe === ambiente && este.lancador === chatDeLa,
      };
    }
    const chat = linha.chat ?? linha.respondeu;
    // It came from its own turn, whose orders are looked at anyway.
    if (chat === threadId) return "app";
    // Written over what waited here: not even a chat that works for this one may do that unasked.
    if (chat !== null && linha.reescrita === 1) return { tipo: "chat", threadId: chat };
    if (chat !== null) {
      const nivel = acima.findIndex((elo) => elo.threadId === chat);
      const mandaAqui = nivel > 0 && acima.slice(nivel).some(({ ligado }) => ligado === 1);
      const trabalhaAqui =
        nivel < 0 && (yield* cadeia(chat)).some((elo) => elo.threadId === threadId);
      return mandaAqui || trabalhaAqui ? { segundo: chat } : { tipo: "chat", threadId: chat };
    }
    if (id.startsWith("async-answer:")) {
      // The server's own mark: an agent answered, and it is not known which.
      return linha.fonte === "web" || linha.fonte === "mobile"
        ? "pessoa"
        : { tipo: "desconhecido" };
    }
    if (DA_APP.some((forma) => id.startsWith(forma)) && !(criou === "user")) return "app";
    // The engine explains its own refusals under this name, as if the person had written them.
    if (id.startsWith("approval-feedback:")) return "app";
    if (criou === "user") return "pessoa";
    const primeirasPalavras =
      /^message:(?:delegated-task|provider):/u.test(id) ||
      (criou === "agent" && linha.ordinal === 1 && linha.abre === 1);
    if (primeirasPalavras) {
      if (pai !== undefined) return { segundo: pai.threadId };
      if (este != null && este.longe !== null) {
        return { tipo: "maquina", ambiente: este.longe, titulo: "", lancador: true };
      }
    }
    return { tipo: "desconhecido" };
  });

  /**
   * The orders that rule a chat at a moment, newest first: those of the turn someone began last,
   * and of all the app went on with since. What a chat was told by one it works for is ruled by
   * whoever ruled that one when it said so.
   */
  const governam: (
    ate: Ponto,
    vistos: Set<string>,
  ) => Effect.Effect<ReadonlyArray<Mandada>, E | Falha, R> = Effect.fnUntraced(
    function* (ate, vistos) {
      const { threadId } = ate;
      const chave = `${threadId}\n${ate.quando}\n${ate.ordinal}`;
      if (vistos.has(chave)) return [];
      vistos.add(chave);
      const acima = yield* cadeia(threadId);
      const mandadas: Array<Mandada> = [];
      const antes: Array<Ponto> = [];
      let pessoaEm: string | null = null;
      let maisAntiga = ate.quando;
      let aberto: Linha | undefined;
      for (let salto = 0; aberto === undefined; salto += PAGINA) {
        const linhas = yield* turnosDe(ate, salto);
        for (const linha of linhas) {
          if (aberto !== undefined && linha.turno !== aberto.turno) break;
          const { id, em } = linha;
          if (id === null) continue;
          maisAntiga = em;
          const quem = yield* quemEscreveu(threadId, { ...linha, id }, acima);
          if (quem === "app") {
            antes.push(...(linha.origens ?? []));
            continue;
          }
          if (quem === "pessoa") pessoaEm = maisTarde(pessoaEm, linha.escrita);
          else if ("segundo" in quem) {
            const la = { threadId: quem.segundo, quando: em, ordinal: null };
            mandadas.push(...(yield* governam(la, vistos)));
          } else mandadas.push({ messageId: id, threadId, de: quem, pessoaEm: null });
          if (linha.abre === 1 && linha.segue === 0) aberto = linha;
        }
        if (new Set(linhas.map(({ turno }) => turno)).size < PAGINA) break;
      }
      const [, pai] = acima;
      if (aberto === undefined && pai !== undefined) {
        const la = { threadId: pai.threadId, quando: maisAntiga, ordinal: null };
        mandadas.push(...(yield* governam(la, vistos)));
      }
      for (const origem of antes) {
        const jaVisto =
          origem.threadId === threadId &&
          (aberto === undefined || (origem.quando !== null && origem.quando >= aberto.inicio));
        if (!jaVisto) mandadas.push(...(yield* governam(origem, vistos)));
      }
      return mandadas.map((uma) => ({ ...uma, pessoaEm: maisTarde(uma.pessoaEm, pessoaEm) }));
    },
  );
  type Falha = Effect.Error<ReturnType<typeof turnosDe>>;

  const respostas = Effect.fnUntraced(function* (mandadas: ReadonlyArray<Mandada>) {
    if (mandadas.length === 0) return new Map<string, Resposta>();
    const linhas = yield* sql<{
      readonly id: string;
      readonly confirmada: number;
      readonly em: string;
    }>`
        SELECT message_id AS id, confirmed AS confirmada, answered_at AS em FROM joca_yolo_orders
        WHERE message_id IN ${sql.in([...new Set(mandadas.map(({ messageId }) => messageId))])}
      `;
    return new Map<string, Resposta>(
      linhas.map(({ id, confirmada, em }) => [id, { confirmada: confirmada === 1, em }]),
    );
  });

  const agora = (threadId: ThreadId) =>
    governam({ threadId, quando: null, ordinal: null }, new Set());

  /** How the mode stands in the turn that goes on now. */
  const modo = Effect.fnUntraced(function* (threadId: ThreadId) {
    const acima = yield* cadeia(threadId);
    if (!acima.some(({ ligado }) => ligado === 1)) return { tipo: "nao" } satisfies ModoYolo;
    const mandadas = yield* agora(threadId);
    for (const { threadId: onde, de } of mandadas) {
      // A chat of the routine's own: the mode was never given to it.
      const elo = acima.find((um) => um.threadId === onde);
      if (de.tipo === "rotina" && elo?.ligado !== 1) return { tipo: "nao" } satisfies ModoYolo;
    }
    const ditas = yield* respostas(mandadas);
    let simEm: string | null = null;
    for (const { messageId, threadId: onde, de, pessoaEm } of mandadas) {
      const dita = ditas.get(messageId);
      if (dita === undefined) {
        return { tipo: "falta", ordem: { messageId, threadId: onde, de } } satisfies ModoYolo;
      }
      if (dita.confirmada) simEm = maisTarde(simEm, dita.em);
      // Only what the owner said after a «no» counts for more than it.
      else if ((maisTarde(simEm, pessoaEm) ?? "") <= dita.em) {
        return { tipo: "recusada" } satisfies ModoYolo;
      }
    }
    return { tipo: "sim", confirmada: simEm !== null } satisfies ModoYolo;
  });

  /** Whether nobody but its launcher, on another machine, rules a chat, or the owner said yes. */
  const soDoLancador = Effect.fnUntraced(function* (threadId: ThreadId) {
    const mandadas = (yield* agora(threadId)).filter(
      ({ de }) => !(de.tipo === "maquina" && de.lancador),
    );
    const ditas = yield* respostas(mandadas);
    return mandadas.every(({ messageId }) => ditas.get(messageId)?.confirmada === true);
  });

  const responder = (
    ordem: Pick<Ordem, "messageId" | "threadId">,
    confirmada: boolean,
    momento: string,
  ) => sql`
      INSERT INTO joca_yolo_orders (message_id, thread_id, confirmed, answered_at)
      VALUES (${ordem.messageId}, ${ordem.threadId}, ${Number(confirmada)}, ${momento})
      ON CONFLICT (message_id) DO UPDATE
        SET confirmed = excluded.confirmed, answered_at = excluded.answered_at
    `;

  /** What the card says of an order. `nome` null: the server does not know who that is. */
  const descrever = Effect.fnUntraced(function* ({ messageId, threadId, de }: Ordem) {
    const titulo = (id: ThreadId) =>
      sql<{ readonly nome: string }>`
          SELECT title AS nome FROM orchestration_v2_projection_threads WHERE thread_id = ${id}
        `.pipe(Effect.map(([linha]) => linha?.nome ?? null));
    const [mensagem] = yield* sql<{ readonly texto: string | null }>`
        SELECT json_extract(payload_json, '$.text') AS texto
        FROM orchestration_v2_projection_messages WHERE message_id = ${messageId}
      `;
    let nome: string | null = null;
    let maquina: string | null = null;
    if (de.tipo === "chat") nome = yield* titulo(de.threadId);
    else if (de.tipo === "rotina") {
      const [tarefa] = yield* sql<{ readonly nome: string }>`
          SELECT title AS nome FROM scheduled_tasks WHERE task_id = ${de.taskId}
        `;
      nome = tarefa?.nome ?? null;
    } else if (de.tipo === "maquina") {
      nome = de.titulo;
      const [ligacao] = yield* sql<{ readonly nome: string }>`
          SELECT label AS nome FROM peer_environment_links WHERE environment_id = ${de.ambiente}
        `;
      maquina = ligacao?.nome ?? "";
    }
    return {
      tipo: de.tipo,
      nome,
      maquina,
      recebeu: yield* titulo(threadId),
      texto: mensagem?.texto ?? "",
    };
  });

  return { modo, soDoLancador, responder, descrever };
});

export type OrdemDescrita = Effect.Success<
  ReturnType<Effect.Success<ReturnType<typeof abrirOrdens>>["descrever"]>
>;
