import { describe, expect, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";

import * as Store from "./HistoricoStore.ts";

const DIA = 24 * 60 * 60 * 1000;
const AGORA = Date.parse("2026-11-17T12:00:00Z");

const withStore = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Store.migrate.pipe(
    Effect.andThen(effect),
    Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
  );

describe("isRecordableUrl", () => {
  it.each([
    ["https://example.com/a", true],
    ["http://localhost:5173/", true],
    ["about:blank", false],
    ["data:text/html,<p>x</p>", false],
    ["file:///Users/x/a.html", false],
    ["chrome://settings", false],
    ["devtools://devtools/bundled/inspector.html", false],
    ["chrome-error://chromewebdata/", false],
    ["javascript:alert(1)", false],
    ["não é um url", false],
  ])("%s → %s", (url, expected) => {
    expect(Store.isRecordableUrl(url)).toBe(expected);
  });
});

describe("HistoricoStore", () => {
  it.effect("conta visitas, guarda o título e ignora esquemas internos", () =>
    withStore(
      Effect.gen(function* () {
        yield* Store.recordVisit({ url: "https://a.test/", title: "", at: AGORA - 10 });
        yield* Store.updateTitle("https://a.test/", "Página A");
        yield* Store.recordVisit({ url: "https://a.test/", title: "", at: AGORA });
        yield* Store.recordVisit({ url: "about:blank", title: "x", at: AGORA });
        yield* Store.recordVisit({ url: "data:text/plain,x", title: "x", at: AGORA });
        expect(yield* Store.recent(10)).toEqual([
          { url: "https://a.test/", title: "Página A", lastVisitAt: AGORA, visitCount: 2 },
        ]);
      }),
    ),
  );

  it.effect("pesquisa no URL e no título com % e _ literais", () =>
    withStore(
      Effect.gen(function* () {
        yield* Store.recordVisit({ url: "https://a.test/100%", title: "Cem", at: AGORA });
        yield* Store.recordVisit({ url: "https://b.test/1000", title: "Mil", at: AGORA });
        expect((yield* Store.search("100%", 10)).map((e) => e.url)).toEqual([
          "https://a.test/100%",
        ]);
        expect((yield* Store.search("mil", 10)).map((e) => e.url)).toEqual(["https://b.test/1000"]);
        yield* Store.removeEntry("https://a.test/100%");
        expect((yield* Store.recent(10)).map((e) => e.url)).toEqual(["https://b.test/1000"]);
        yield* Store.clearAll;
        expect(yield* Store.recent(10)).toEqual([]);
      }),
    ),
  );

  it.effect(
    "importar junta sem duplicar: visita mais recente, contagem maior, título já existente",
    () =>
      withStore(
        Effect.gen(function* () {
          yield* Store.recordVisit({ url: "https://a.test/", title: "Local", at: AGORA - DIA });
          const importadas = [
            {
              url: "https://a.test/",
              title: "Importado",
              lastVisitAt: AGORA - 2 * DIA,
              visitCount: 5,
            },
            { url: "https://b.test/", title: "B", lastVisitAt: AGORA, visitCount: 2 },
            { url: "chrome://settings", title: "x", lastVisitAt: AGORA, visitCount: 1 },
          ];
          expect(yield* Store.mergeImported(importadas)).toBe(2);
          expect(yield* Store.mergeImported(importadas)).toBe(2);
          expect(yield* Store.recent(10)).toEqual([
            { url: "https://b.test/", title: "B", lastVisitAt: AGORA, visitCount: 2 },
            { url: "https://a.test/", title: "Local", lastVisitAt: AGORA - DIA, visitCount: 5 },
          ]);
        }),
      ),
  );

  it.effect("a retenção apaga só o que tem mais de 90 dias", () =>
    withStore(
      Effect.gen(function* () {
        yield* Store.recordVisit({ url: "https://velho.test/", title: "", at: AGORA - 91 * DIA });
        yield* Store.recordVisit({ url: "https://limite.test/", title: "", at: AGORA - 90 * DIA });
        yield* Store.recordVisit({ url: "https://novo.test/", title: "", at: AGORA - DIA });
        expect(yield* Store.prune(AGORA)).toBe(1);
        expect((yield* Store.recent(10)).map((e) => e.url)).toEqual([
          "https://novo.test/",
          "https://limite.test/",
        ]);
      }),
    ),
  );
});
