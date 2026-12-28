/**
 * Tenth independent review of 1.1.3, only over what `9bd887bb271` changed. What `fails` is still
 * open: once it is put right the test turns red, and `fails` comes off.
 */
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { bash, by, comPlataforma, montar, normal } from "./testkit.ts";

const FICHEIROS: Record<string, string> = {
  "soma.rb": "@woocommerce.post('/orders/' + id.to_s + '/refunds', dados)\n",
  "percentagem.rb": '@wc.post("/orders/%{id}/refunds" % { id: id }, dados)\n',
  "sprintf.rb": '@wc.post(sprintf("/orders/%d/refunds", id), dados)\n',
  "linhas.rb": '@woo_client.post(\n  "/orders/#{pedido.id}/refunds",\n  dados\n).parsed_response\n',
  "classe.rb": '@@wc.post("/orders/#{id}/refunds", dados)\n',
  "constante.rb": 'PEDIDO = "723"\n@wc.post("/orders/#{PEDIDO}/refunds", dados)\n',
  "loja.rb":
    '@wc.get("/orders/#{id}/refunds")\n@wc.put("/orders/#{id}", { status: "completed" })\n@wc.post("/orders/#{id}/notes", { note: "sem reembolso" })\n',
  "fastapi.py":
    '@wc_router.post(\n    "/orders/{order_id}/refunds",\n    status_code=201,\n)\nasync def devolve(order_id: int): ...\n',
  "itens.py":
    '@wc_router.post("/orders/{order_id}/items/{item_id}/refunds")\nasync def devolve(order_id, item_id): ...\n',
  "flask.py":
    "@woo_bp.post('/orders/<order_id>/refunds/<refund_id>')\ndef devolve(order_id, refund_id): ...\n",
  "varios.py": '@wc_bp.post("/orders/bulk/refunds")\ndef devolve(): ...\n',
};

/** What each kind of chat in YOLO mode does with these. */
const correr = (comandos: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { arrancar, chat, pastaCom } = yield* montar;
    const { permissoes, regras } = yield* arrancar;
    const { pasta } = yield* pastaCom(FICHEIROS);
    const passaram: Array<string> = [];
    const pediram: Array<string> = [];
    for (const threadId of [normal, chat]) {
      yield* permissoes.definirYolo({ threadId, on: true, by });
      const qual = threadId === normal ? "normal" : "assistente";
      for (const escrito of comandos) {
        const { _tag } = yield* regras.decidir({ ...bash(threadId, escrito), pasta });
        (_tag === "Permitir" ? passaram : pediram).push(`${qual}: ${escrito}`);
      }
    }
    return { passaram, pediram };
  });

const todosPedem = (comandos: ReadonlyArray<string>) => () =>
  comPlataforma(
    correr(comandos).pipe(Effect.map(({ passaram }) => assert.deepEqual(passaram, []))),
  );
const todosPassam = (comandos: ReadonlyArray<string>) => () =>
  comPlataforma(correr(comandos).pipe(Effect.map(({ pediram }) => assert.deepEqual(pediram, []))));

describe("a refund from a variable of an object in Ruby, in YOLO mode", () => {
  it.effect(
    "asks, however the order is put in the text",
    todosPedem([
      "ruby soma.rb",
      "ruby percentagem.rb",
      "ruby sprintf.rb",
      "bundle exec ruby linhas.rb",
      "ruby classe.rb",
      "ruby constante.rb",
    ]),
  );
});

describe("everyday work asks nothing, in YOLO mode", () => {
  it.effect(
    "decorators of Python, and a shop in Ruby",
    todosPassam(["python fastapi.py", "python itens.py", "python flask.py", "ruby loja.rb"]),
  );

  // Went ahead at `d9fcf411f0a`: with a word after `orders/`, the decorator is taken for Ruby.
  it.effect.fails("a decorator of a shop with no order", todosPassam(["python varios.py"]));
});

describe("long and hostile texts do not hold the server", () => {
  const LONGO = 100_000;
  const vezes = (texto: string) => texto.repeat(Math.ceil(LONGO / texto.length));
  const vao = " ".repeat(200);
  const HOSTIS: Record<string, string> = {
    "a brace and empty lines": `node -e '{${vezes("\n")}'`,
    "a sum with spaces on both sides": `node -e '{ a${vezes(" ")}+${vezes(" ")}b }'`,
    "sums and spaces": `node -e '{${vezes(`a${vao}+${vao}`)}'`,
    "one long name in a sum": `node -e '{ + ${vezes("a")}'`,
    "variables of Ruby and spaces": `ruby -e '${vezes(`@wc.post(${vao}sprintf${vao}(${vao}"/orders/`)}'`,
    "variables of Ruby, far from the end": `ruby -e '${vezes(`@wc.post("/orders/#{${"x".repeat(115)}`)}'`,
    "decorators, one after the other": `python3 -c '${vezes(`@wc.post("/orders/{a}/refunds")\n`)}'`,
  };

  // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- A benchmark, only with JOCA_MEDIR=1.
  const relogio = () => performance.now();
  const seMedir = process.env["JOCA_MEDIR"] === "1" ? Object.keys(HOSTIS) : [];

  it.effect(
    "a refund after many spaces still asks",
    todosPedem([`ruby -e '@wc.post(${vao}"/orders/#{id}/refunds", {})'`]),
  );

  it.effect.each(seMedir)("under a second: %s", (nome) =>
    comPlataforma(
      Effect.gen(function* () {
        const { arrancar } = yield* montar;
        const { permissoes, regras } = yield* arrancar;
        const fs = yield* FileSystem.FileSystem;
        const pasta = yield* fs.makeTempDirectoryScoped({ prefix: "joca-113j-" });
        yield* permissoes.definirYolo({ threadId: normal, on: true, by });
        // The first one also loads what every decision needs.
        yield* regras.decidir({ ...bash(normal, "ls"), pasta });
        const antes = relogio();
        yield* regras.decidir({ ...bash(normal, HOSTIS[nome]!), pasta });
        assert.isBelow(relogio() - antes, 1000);
      }),
    ),
  );
});
