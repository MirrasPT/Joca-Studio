// Joca Studio — U3-c: lê o histórico de um perfil Chromium (Chrome, Helium). Ainda não está ligado
// ao «Import from»; devolve entradas normalizadas para o histórico do Studio.
// Esquema `urls`/`visits` e época de 1601 em µs: relatório U3 §2.1 (lido no disco, meta version 70).
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import {
  type HistoricoEntrada,
  isRecordableUrl,
  RETENCAO_DIAS,
  retentionCutoff,
} from "./HistoricoStore.ts";

const CHROMIUM_EPOCH_OFFSET_MS = 11_644_473_600_000;

// Os µs desde 1601 passam de 2^53; o SQL divide por 1000 antes de chegarem ao JS.
export const chromiumMillisToUnixMs = (chromiumMs: number): number =>
  chromiumMs - CHROMIUM_EPOCH_OFFSET_MS;
export const unixMsToChromiumMillis = (unixMs: number): number => unixMs + CHROMIUM_EPOCH_OFFSET_MS;

export const importChromiumHistory = Effect.fn("joca.historico.importChromiumHistory")(function* (
  profileDir: string,
  options: { readonly sinceDays?: number } = {},
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Com o browser aberto o ficheiro está preso e a meio de escritas: lê-se sempre uma cópia.
  const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-history-import-" });
  const copy = path.join(directory, "History");
  yield* fileSystem.copyFile(path.join(profileDir, "History"), copy);
  const wal = path.join(profileDir, "History-wal");
  if (yield* fileSystem.exists(wal)) yield* fileSystem.copyFile(wal, `${copy}-wal`);

  const nowMs = yield* Clock.currentTimeMillis;
  const since = unixMsToChromiumMillis(retentionCutoff(nowMs, options.sinceDays ?? RETENCAO_DIAS));
  const rows = yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql<{
      readonly url: string;
      readonly title: string | null;
      readonly lastVisit: number;
      readonly visitCount: number;
    }>`SELECT u.url AS url, u.title AS title, MAX(v.visit_time / 1000) AS lastVisit,
        COUNT(*) AS visitCount
      FROM visits v JOIN urls u ON u.id = v.url
      WHERE v.visit_time / 1000 >= ${since} AND u.hidden = 0
      GROUP BY u.id`;
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: copy })));

  return rows
    .filter((row) => isRecordableUrl(row.url))
    .map((row): HistoricoEntrada => ({
      url: row.url,
      title: row.title ?? "",
      lastVisitAt: chromiumMillisToUnixMs(row.lastVisit),
      visitCount: row.visitCount,
    }));
}, Effect.scoped);
