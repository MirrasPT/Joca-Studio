import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import {
  chromiumMillisToUnixMs,
  importChromiumHistory,
  unixMsToChromiumMillis,
} from "./importChromiumHistory.ts";

const DIA = 24 * 60 * 60 * 1000;
const AGORA = Date.parse("2026-11-17T12:00:00Z");
// Como no Chromium: µs desde 1601-01-01, INTEGER acima de 2^53.
const chromiumMicros = (unixMs: number) => BigInt(unixMsToChromiumMillis(unixMs)) * 1000n;

describe("tempo Chromium", () => {
  it("1601-01-01 + 11 644 473 600 s é a época Unix", () => {
    expect(chromiumMillisToUnixMs(11_644_473_600_000)).toBe(0);
    expect(chromiumMillisToUnixMs(unixMsToChromiumMillis(AGORA))).toBe(AGORA);
  });
});

describe("importChromiumHistory", () => {
  it.effect("lê uma cópia de urls/visits dos últimos 90 dias, sem esquemas internos", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(AGORA);
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const profileDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "joca-history-fixture-",
      });
      const history = path.join(profileDir, "History");
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT,
          visit_count INTEGER, typed_count INTEGER, last_visit_time INTEGER, hidden INTEGER)`;
        yield* sql`CREATE TABLE visits (id INTEGER PRIMARY KEY, url INTEGER, visit_time INTEGER)`;
        yield* sql`INSERT INTO urls VALUES
          (1, 'https://a.test/', 'A', 3, 0, 0, 0),
          (2, 'https://velho.test/', 'Velho', 1, 0, 0, 0),
          (3, 'chrome://settings/', 'Definições', 1, 0, 0, 0),
          (4, 'https://escondido.test/', 'Escondido', 1, 0, 0, 1)`;
        for (const [url, at] of [
          [1, AGORA - 2 * DIA],
          [1, AGORA - DIA],
          [1, AGORA - 100 * DIA],
          [2, AGORA - 100 * DIA],
          [3, AGORA - DIA],
          [4, AGORA - DIA],
        ] as const) {
          yield* sql`INSERT INTO visits (url, visit_time) VALUES (${url}, ${chromiumMicros(at)})`;
        }
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: history })));

      expect(yield* importChromiumHistory(profileDir, { sinceDays: 90 })).toEqual([
        { url: "https://a.test/", title: "A", lastVisitAt: AGORA - DIA, visitCount: 2 },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("falha com o erro do sistema de ficheiros quando o perfil não tem History", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const profileDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "joca-history-empty-",
      });
      const error = yield* importChromiumHistory(profileDir).pipe(Effect.flip);
      expect(error._tag).toBe("PlatformError");
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
