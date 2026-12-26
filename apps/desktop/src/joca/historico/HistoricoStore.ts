// Joca Studio — U3-c: histórico de navegação do browser interno (SQLite, uma linha por URL).
// Usa o mesmo cliente SQLite do importador de cookies (`@t3tools/shared/nodeSqliteClient`), dado pelo
// chamador. As horas guardam-se em milissegundos Unix; a retenção é de 90 dias (decisão do dono, 17 nov).
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const RETENCAO_DIAS = 90;
const DIA_MS = 24 * 60 * 60 * 1000;

export interface HistoricoEntrada {
  readonly url: string;
  readonly title: string;
  /** Milissegundos Unix da última visita. */
  readonly lastVisitAt: number;
  readonly visitCount: number;
}

// Só páginas da web: fica de fora about:, data:, file:, chrome:, devtools:, blob:, javascript:, etc.
export const isRecordableUrl = (url: string): boolean => {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

export const retentionCutoff = (nowMs: number, days = RETENCAO_DIAS): number =>
  nowMs - days * DIA_MS;

export const migrate = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS historico (
    url TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    last_visit INTEGER NOT NULL,
    visit_count INTEGER NOT NULL DEFAULT 1
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS historico_last_visit ON historico(last_visit)`;
});

/** Uma visita: conta mais uma e atualiza a hora; título vazio mantém o que já havia. */
export const recordVisit = Effect.fn("joca.historico.recordVisit")(function* (input: {
  readonly url: string;
  readonly title: string;
  readonly at: number;
}) {
  if (!isRecordableUrl(input.url)) return;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO historico (url, title, last_visit, visit_count)
    VALUES (${input.url}, ${input.title}, ${input.at}, 1)
    ON CONFLICT(url) DO UPDATE SET
      last_visit = excluded.last_visit,
      visit_count = historico.visit_count + 1,
      title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE historico.title END`;
});

/** O título chega depois da navegação (`page-title-updated`); só atualiza URLs já gravados. */
export const updateTitle = Effect.fn("joca.historico.updateTitle")(function* (
  url: string,
  title: string,
) {
  if (title === "" || !isRecordableUrl(url)) return;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE historico SET title = ${title} WHERE url = ${url}`;
});

/**
 * Entradas importadas de outro browser, numa transação. Fica a visita mais recente e a contagem
 * maior (não a soma), para que importar duas vezes o mesmo perfil não duplique as visitas.
 */
export const mergeImported = Effect.fn("joca.historico.mergeImported")(function* (
  entries: ReadonlyArray<HistoricoEntrada>,
) {
  const sql = yield* SqlClient.SqlClient;
  const validas = entries.filter((entry) => isRecordableUrl(entry.url));
  yield* sql.withTransaction(
    Effect.forEach(
      validas,
      (entry) => sql`INSERT INTO historico (url, title, last_visit, visit_count)
        VALUES (${entry.url}, ${entry.title}, ${entry.lastVisitAt}, ${entry.visitCount})
        ON CONFLICT(url) DO UPDATE SET
          last_visit = MAX(historico.last_visit, excluded.last_visit),
          visit_count = MAX(historico.visit_count, excluded.visit_count),
          title = CASE WHEN historico.title = '' THEN excluded.title ELSE historico.title END`,
      { discard: true },
    ),
  );
  return validas.length;
});

export const recent = Effect.fn("joca.historico.recent")(function* (limit: number) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<HistoricoEntrada>`SELECT url, title, last_visit AS lastVisitAt,
    visit_count AS visitCount FROM historico ORDER BY last_visit DESC LIMIT ${limit}`;
});

const escapeLike = (text: string) => text.replace(/[\\%_]/gu, (char) => `\\${char}`);

export const search = Effect.fn("joca.historico.search")(function* (text: string, limit: number) {
  const sql = yield* SqlClient.SqlClient;
  const pattern = `%${escapeLike(text.trim())}%`;
  return yield* sql<HistoricoEntrada>`SELECT url, title, last_visit AS lastVisitAt,
    visit_count AS visitCount FROM historico
    WHERE url LIKE ${pattern} ESCAPE '\\' OR title LIKE ${pattern} ESCAPE '\\'
    ORDER BY visit_count DESC, last_visit DESC LIMIT ${limit}`;
});

export const removeEntry = Effect.fn("joca.historico.removeEntry")(function* (url: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM historico WHERE url = ${url}`;
});

export const clearAll = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM historico`;
});

/** Apaga o que não é visitado há mais de 90 dias; devolve quantas linhas saíram. */
export const prune = Effect.fn("joca.historico.prune")(function* (nowMs: number) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly removed: number }>`DELETE FROM historico
    WHERE last_visit < ${retentionCutoff(nowMs)} RETURNING 1 AS removed`;
  return rows.length;
});
