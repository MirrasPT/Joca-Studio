import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vite-plus/test";

vi.mock("electron", () => ({}));

import { contarLinks, importarExtras } from "./JocaExtras.ts";

const ok = (imported: number, skipped = 0) => Effect.succeed({ imported, skipped });
// Origem sem leitor para este tipo (ex.: histórico do Firefox).
const semPasso = undefined as Effect.Effect<{ imported: number; skipped: number }> | undefined;

class FalhaDeLeitura extends Schema.TaggedError<FalhaDeLeitura>()("FalhaDeLeitura", {}) {
  override get message(): string {
    return "Could not import bookmarks (not-found) from /p.";
  }
}

describe("importarExtras", () => {
  it.effect("corre só os tipos escolhidos e devolve as contagens de cada um", () =>
    Effect.gen(function* () {
      let historicoCorreu = false;
      const resultado = yield* importarExtras(
        { bookmarks: true, history: false, passwords: false },
        {
          passwords: semPasso,
          bookmarks: ok(12, 2),
          history: Effect.sync(() => {
            historicoCorreu = true;
            return { imported: 1, skipped: 0 };
          }),
        },
      );
      assert.deepStrictEqual(resultado, {
        bookmarks: { _tag: "imported", imported: 12, skipped: 2 },
      });
      assert.isFalse(historicoCorreu);
    }),
  );

  it.effect("uma falha fica com o nome do erro e não impede o outro tipo", () =>
    Effect.gen(function* () {
      const resultado = yield* importarExtras(
        { bookmarks: true, history: true, passwords: true },
        {
          bookmarks: Effect.fail(new FalhaDeLeitura()),
          history: ok(340),
          passwords: Effect.succeed({ imported: 12, skipped: 2, updated: 1, failed: 1 }),
        },
      );
      assert.deepStrictEqual(resultado, {
        bookmarks: { _tag: "failed", error: "Could not import bookmarks (not-found) from /p." },
        history: { _tag: "imported", imported: 340, skipped: 0 },
        passwords: { _tag: "imported", imported: 12, skipped: 2, updated: 1, failed: 1 },
      });
    }),
  );

  it.effect("sem passo para o motor da origem fica «unsupported»", () =>
    Effect.gen(function* () {
      const resultado = yield* importarExtras(
        { bookmarks: true, history: true, passwords: true },
        { bookmarks: ok(3), history: semPasso, passwords: semPasso },
      );
      assert.deepStrictEqual(resultado.history, { _tag: "unsupported" });
      assert.deepStrictEqual(resultado.passwords, { _tag: "unsupported" });
    }),
  );

  it.effect("um passo que não acaba falha ao fim do prazo, com nome", () =>
    Effect.gen(function* () {
      const fiber = yield* importarExtras(
        { bookmarks: false, history: true, passwords: false },
        { bookmarks: semPasso, history: Effect.never, passwords: semPasso },
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust("60 seconds");
      const resultado = yield* Fiber.join(fiber);
      assert.deepStrictEqual(resultado, {
        history: { _tag: "failed", error: "Importing history took longer than 60 seconds." },
      });
    }),
  );
});

describe("contarLinks", () => {
  it("conta os links dentro das pastas e ignora as pastas", () => {
    assert.strictEqual(
      contarLinks([
        { type: "url", id: "1", title: "A", url: "https://a.test/" },
        {
          type: "folder",
          id: "2",
          title: "Pasta",
          children: [
            { type: "url", id: "3", title: "B", url: "https://b.test/" },
            { type: "folder", id: "4", title: "Vazia", children: [] },
          ],
        },
      ]),
      2,
    );
  });
});
