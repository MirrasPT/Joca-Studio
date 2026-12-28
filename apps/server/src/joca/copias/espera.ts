// Joca Studio — com «Tudo parado» nada corre sozinho até a pessoa retomar, e quem começa trabalho por si
// pergunta aqui. «Parar tudo» vale só para o que responde a um assistente: os chats normais seguem como
// sempre. Uma cópia reposta pára todos (o computador antigo pode estar a fazer o mesmo). A pessoa liga
// tudo com um botão (`retomar.ts`). O orquestrador importa este ficheiro: nada daqui o pode importar de volta.
import type { ThreadId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { paradoPara } from "../permissoes/politica.ts";
import type { GuardadoParaORetomar } from "./guardados.ts";

/** What `assistants_control.suspended_by` says after a restore. */
export const PARADO_PELA_REPOSICAO = "restore";

type Sql = Option.Option<SqlClient.SqlClient>;

const lerParagem = (sql: SqlClient.SqlClient) =>
  sql<{ readonly por: string | null; readonly desde: string }>`
    SELECT suspended_by AS por, suspended_at AS desde FROM assistants_control
    WHERE suspended_at IS NOT NULL
  `.pipe(
    NodeSqliteClient.readOnly,
    Effect.map((rows) => rows[0] ?? null),
  );

/** `ilegivel`: it could not be read, so an assistant waits and whoever asks tries again by itself. */
export type EstadoDaParagem = "livre" | "parado" | "ilegivel";

const doAssistente = (threadId: ThreadId): Effect.Effect<EstadoDaParagem> => {
  const responde = paradoPara();
  return responde === undefined
    ? Effect.succeed("parado")
    : responde(threadId).pipe(
        Effect.map((parado): EstadoDaParagem => (parado ? "parado" : "livre")),
        Effect.orElseSucceed((): EstadoDaParagem => "ilegivel"),
      );
};

/**
 * Whether this chat may start something by itself. Stopped by the person holds only what answers to
 * an assistant; a restore holds every chat. `pedidoEm`: when the person asked for it, since what
 * they ask an assistant after stopping everything reaches the chat, like a message they type; the
 * turn does not start, and the chat says why.
 */
export const estadoDoFio = (
  sql: Sql,
  threadId: ThreadId | null,
  pedidoEm?: number,
): Effect.Effect<EstadoDaParagem> => {
  // With no assistants in this process there is nobody to hold.
  const semAssistentes = paradoPara() === undefined;
  if (Option.isNone(sql)) {
    return semAssistentes || threadId === null ? Effect.succeed("livre") : doAssistente(threadId);
  }
  return lerParagem(sql.value).pipe(
    Effect.flatMap((paragem) => {
      if (paragem === null) return Effect.succeed<EstadoDaParagem>("livre");
      if (threadId === null || paragem.por === PARADO_PELA_REPOSICAO) {
        return Effect.succeed<EstadoDaParagem>("parado");
      }
      return pedidoEm !== undefined && pedidoEm > Date.parse(paragem.desde)
        ? Effect.succeed<EstadoDaParagem>("livre")
        : doAssistente(threadId);
    }),
    Effect.orElseSucceed((): EstadoDaParagem => (semAssistentes ? "livre" : "ilegivel")),
  );
};

/** False where there is no database to ask, and when it cannot be read. */
export const emEsperaDaReposicao = (sql: Sql) =>
  Option.match(sql, {
    onNone: () => Effect.succeed(false),
    onSome: (sql) =>
      lerParagem(sql).pipe(
        Effect.map((paragem) => paragem?.por === PARADO_PELA_REPOSICAO),
        Effect.orElseSucceed(() => false),
      ),
  });

/** For what belongs to the assistants, or to no chat in particular. Unreadable counts as stopped. */
export const tudoParado = (sql: Sql) =>
  Effect.map(estadoDoFio(sql, null), (estado) => estado !== "livre");

export const aoRetomar = new Set<Effect.Effect<void>>();

/** For work kept back during the wait that nothing else would start again until a restart. */
export const definirAoRetomar = (efeito: Effect.Effect<void>) =>
  Effect.acquireRelease(
    Effect.sync(() => void aoRetomar.add(efeito)),
    () => Effect.sync(() => void aoRetomar.delete(efeito)),
  );

/** Runs once, on resume. Forgotten if the server restarts. */
const lembrar = (efeito: Effect.Effect<void>) =>
  Effect.sync(() => {
    const umaVez: Effect.Effect<void> = Effect.suspend(() => {
      aoRetomar.delete(umaVez);
      return efeito;
    });
    aoRetomar.add(umaVez);
  });

// Nobody presses «Retomar» for a database that failed once, so what waited for it asks again.
const tentarDeNovo = (efeito: Effect.Effect<void>) =>
  Effect.sleep("5 seconds").pipe(Effect.andThen(efeito), Effect.forkDetach, Effect.asVoid);

/** True when this chat waits: `efeito`, which must ask again, then runs once it may. */
export const ficaParaORetomar = (sql: Sql, efeito: Effect.Effect<void>, threadId: ThreadId) =>
  Effect.flatMap(estadoDoFio(sql, threadId), (estado) =>
    estado === "livre"
      ? Effect.succeed(false)
      : (estado === "parado" ? lembrar(efeito) : tentarDeNovo(efeito)).pipe(Effect.as(true)),
  );

type Guarda = (item: GuardadoParaORetomar) => Effect.Effect<boolean>;
let guarda: Guarda | undefined;

/** Registered in a module by `guardados.ts`: the orchestrator is below the services a file needs. */
export const definirGuarda = (nova: Guarda | undefined): void => {
  guarda = nova;
};
export const guardaAtual = (): Guarda | undefined => guarda;

/** On disk until resume, also through a restart. Where it cannot be written, `efeito` in memory. */
export const guardarParaORetomar = (item: GuardadoParaORetomar, efeito: Effect.Effect<void>) =>
  Effect.flatMap(guarda?.(item) ?? Effect.succeed(false), (guardado) =>
    guardado ? Effect.void : lembrar(efeito),
  );

/** Now, or on resume when all is stopped. Without a chat, stopped by the person holds it too. */
export const agoraOuAoRetomar = (
  sql: Sql,
  efeito: Effect.Effect<void>,
  item?: GuardadoParaORetomar,
): Effect.Effect<void> =>
  Effect.flatMap(estadoDoFio(sql, item?.threadId ?? null), (estado) =>
    estado === "livre"
      ? efeito
      : estado === "ilegivel"
        ? tentarDeNovo(Effect.suspend(() => agoraOuAoRetomar(sql, efeito, item)))
        : item === undefined
          ? lembrar(efeito)
          : guardarParaORetomar(item, efeito),
  );
