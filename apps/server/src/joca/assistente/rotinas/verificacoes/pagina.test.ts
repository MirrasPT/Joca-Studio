import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientResponse } from "effect/http";

import { compararPagina, textoDaPagina, verificarPagina } from "./pagina.ts";

const pagina = { kind: "page" as const, url: "https://loja.pt/bilhetes" };

describe("textoDaPagina", () => {
  it("keeps the visible text only", () => {
    assert.strictEqual(
      textoDaPagina(
        "<html><head><style>p{}</style><script>alert(1)</script></head><body><p>Bilhetes&nbsp;&amp;\n  concertos</p><!-- x --></body></html>",
      ),
      "Bilhetes & concertos",
    );
  });
});

describe("compararPagina", () => {
  it("only remembers the page on the first run", () => {
    const primeira = compararPagina(pagina, null, "Esgotado");
    assert.isFalse(primeira.fire);
    assert.isString((primeira.state as { hash: string }).hash);
  });

  it("does not fire when the text is the same, and fires when it changes", () => {
    const { state } = compararPagina(pagina, null, "Esgotado");
    assert.isFalse(compararPagina(pagina, state, "Esgotado").fire);
    const mudou = compararPagina(pagina, state, "Há bilhetes");
    assert.isTrue(mudou.fire);
    assert.include(mudou.message, "Há bilhetes");
  });

  it("with contains, fires only when the page starts containing it", () => {
    const comTexto = { ...pagina, contains: "há bilhetes" };
    const { state } = compararPagina(comTexto, null, "Esgotado");
    assert.isFalse(compararPagina(comTexto, state, "Ainda esgotado, mudou a data").fire);
    const passou = compararPagina(comTexto, state, "Há bilhetes!");
    assert.isTrue(passou.fire);
    assert.isFalse(compararPagina(comTexto, passou.state, "Há bilhetes! Últimos").fire);
  });
});

describe("verificarPagina", () => {
  const servidor = (resposta: () => Response) =>
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) => Effect.succeed(HttpClientResponse.fromWeb(request, resposta()))),
    );

  it.effect("reads the page over HTTP", () =>
    Effect.gen(function* () {
      const resultado = yield* verificarPagina(pagina, null).pipe(
        Effect.provide(servidor(() => new Response("<p>Esgotado</p>"))),
      );
      assert.isFalse(resultado.fire);
    }),
  );

  it.effect("names the HTTP status and refuses other schemes", () =>
    Effect.gen(function* () {
      const erro = yield* verificarPagina(pagina, null).pipe(
        Effect.flip,
        Effect.provide(servidor(() => new Response("", { status: 503 }))),
      );
      assert.strictEqual(erro.detalhe, "a página respondeu 503");
      const ficheiro = yield* verificarPagina({ ...pagina, url: "file:///etc/passwd" }, null).pipe(
        Effect.flip,
        Effect.provide(servidor(() => new Response(""))),
      );
      assert.include(ficheiro.detalhe, "http(s)");
    }),
  );
});
