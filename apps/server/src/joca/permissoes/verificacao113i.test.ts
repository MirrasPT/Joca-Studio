/**
 * Ninth independent review of 1.1.3, only over what `d9fcf411f0a` changed. What `fails` is still
 * open: once it is put right the test turns red, and `fails` comes off.
 */
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { bash, by, comPlataforma, montar, normal } from "./testkit.ts";

const FICHEIROS: Record<string, string> = {
  "wc/chave.py": "r = wcapi.post(f\"/orders/{order['id']}/refunds\", dados).json()\n",
  "wc/linhas.py":
    'wcapi.post(\n    "/orders/{oid}/refunds"\n    .format(oid=pedido),\n    dados,\n)\n',
  "wc/regex.mjs": "await api.post(`orders/{id}/refunds`.replace(/{id}/g, id), dados);\n",
  "wc/barra.mjs": 'await this.wc.post("/orders/{id}/refunds".replace("{id}", id), dados);\n',
  "wc/cala.php": '<?php\n@$woocommerce->post("/orders/{$id}/refunds", $dados);\n',
  "wc/junta.php": "<?php\n$this->wc->post('/orders/' . $id . '/refunds', $dados);\n",
  // In Ruby `@woocommerce` is a variable of the object, not a decorator.
  "wc/objeto.rb":
    'class Devolve\n  def call(id)\n    @woocommerce.post("/orders/#{id}/refunds", dados).parsed_response\n  end\nend\n',
  "wc/objeto-sem-barra.rb": '@woocommerce.post("orders/#{id}/refunds", dados)\n',
  "wc/local.rb": 'woocommerce.post("/orders/#{id}/refunds", dados)\n',
  "rotas/express.mjs":
    'wcRouter.post("/orders/:id/refunds", guarda);\nwcRouter.post("/orders/refunds", guarda);\n',
  "rotas/flask.py": '@woo.post("/orders/<int:order_id>/refunds")\ndef devolve(order_id): ...\n',
  "rotas/fastapi.py":
    '@wc_bp.post("/orders/{order_id}/refunds")\nasync def devolve(order_id): ...\n',
  "rotas/laravel.php":
    "<?php\nRoute::middleware('auth')->post('order/refunds', [R::class, 'store']);\nRoute::prefix('wc')->post('orders/{order}/refunds', [R::class, 'store']);\n",
  "rotas/nest.ts":
    'class C {\n  @Post("orders/:id/refunds") um() {}\n  @Post("orders/refunds") dois() {}\n}\n',
  "loja/pedidos.py":
    'wcapi.put(f"/orders/{o}", d)\nwcapi.post(f"/orders/{o}/notes", {"note": "ver refunds"})\nwcapi.get(f"/orders/{o}/refunds")\n',
};

/** What each kind of chat in YOLO mode does with these. */
const correr = (comandos: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { arrancar, chat } = yield* montar;
    const { permissoes, regras } = yield* arrancar;
    const fs = yield* FileSystem.FileSystem;
    const pasta = (yield* fs.makeTempDirectoryScoped({ prefix: "joca-113i-" })).replaceAll(
      "\\",
      "/",
    );
    for (const [nome, texto] of Object.entries(FICHEIROS)) {
      const onde = `${pasta}/${nome}`;
      yield* fs.makeDirectory(onde.slice(0, onde.lastIndexOf("/")), { recursive: true });
      yield* fs.writeFileString(onde, texto);
    }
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

describe("a refund asked to the library of WooCommerce asks, in YOLO mode", () => {
  it.effect(
    "with the order put in the text in any usual way",
    todosPedem([
      "python wc/chave.py",
      "python wc/linhas.py",
      "node wc/regex.mjs",
      "node wc/barra.mjs",
      "php wc/cala.php",
      "php wc/junta.php",
      "ruby wc/local.rb",
      "ruby wc/objeto-sem-barra.rb",
    ]),
  );

  // Asked at `23aeb100064` and at `a639e9b4932`: the `@` is taken for a decorator.
  it.effect(
    "from a variable of an object in Ruby, with a slash",
    todosPedem([
      "ruby wc/objeto.rb",
      `ruby -e '@wc.post("/orders/723/refunds", { amount: "10" })'`,
      `rails runner '@woocommerce.post("/orders/723/refunds", { amount: "10" })'`,
    ]),
  );
});

describe("everyday work asks nothing, in YOLO mode", () => {
  it.effect(
    "in projects with a route for refunds, and in a shop",
    todosPassam([
      "node rotas/express.mjs",
      "python rotas/flask.py",
      "python rotas/fastapi.py",
      "php rotas/laravel.php",
      "tsx rotas/nest.ts",
      "python loja/pedidos.py",
      `git commit -m "feat: wcapi.post('/orders/{id}/refunds')"`,
      `rg "@wc_router.post" src`,
    ]),
  );
});

describe("long and hostile texts do not hold the server", () => {
  const LONGO = 100_000;
  const vezes = (texto: string) => texto.repeat(Math.ceil(LONGO / texto.length));
  const vao = " ".repeat(200);
  const meio = "x".repeat(119);
  const HOSTIS: Record<string, string> = {
    "shops over and over": `node -e '${vezes("wc.post(")}'`,
    "shops and spaces": `node -e '${vezes(`wc.post${vao}(${vao}`)}'`,
    "shops with sprintf and spaces": `php -r '${vezes(`$wc->post(${vao}sprintf${vao}(${vao}`)}'`,
    "a shop with a long name over and over": `node -e '${vezes(`wc${"o".repeat(30)}.post("/order/`)}'`,
    "orders of a shop, one after the other": `node -e '${vezes(`wc.post("/orders/`)}'`,
    "orders of a shop, far from the end": `node -e '${vezes(`wc.post("/orders/${meio}`)}'`,
    "orders in Python, one after the other": `python3 -c '${vezes(`wc.post(rf"/orders/{`)}'`,
    "refunds and spaces": `node -e '${vezes(`post("orders/{a}/refunds"${vao}`)}'`,
    "refunds and dots": `node -e '${vezes(`post("orders/{a}/refunds".`)}'`,
    "one refund and spaces": `node -e 'post("orders/:id/refunds"${vezes(" ")}'`,
    "only refunds": `node -e 'post("orders/{a}${vezes("/refunds")}'`,
    "orders with no order": `node -e '${vezes(`post("orders/refunds"`)}'`,
    "slashes and braces": `node -e 'wc.post("/orders${vezes("/{a")}'`,
    "decorators over and over": `python3 -c '${vezes("@wc.post(")}'`,
  };

  // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- A benchmark, only with JOCA_MEDIR=1.
  const relogio = () => performance.now();
  const seMedir = process.env["JOCA_MEDIR"] === "1" ? Object.keys(HOSTIS) : [];
  const abaixoDeUmSegundo = (comando: string) =>
    comPlataforma(
      Effect.gen(function* () {
        const { arrancar, chat, pastaCom } = yield* montar;
        const { permissoes, regras } = yield* arrancar;
        const { pasta } = yield* pastaCom({ "ola.mjs": "1" });
        // The first one also loads what every decision needs.
        yield* regras.decidir({ ...bash(normal, "ls"), pasta });
        const demoras: Array<string> = [];
        for (const yolo of [false, true]) {
          for (const threadId of [normal, chat]) {
            if (yolo) yield* permissoes.definirYolo({ threadId, on: true, by });
            const antes = relogio();
            yield* regras.decidir({ ...bash(threadId, comando), pasta });
            const levou = relogio() - antes;
            if (levou >= 1000) demoras.push(`${threadId} yolo=${yolo}: ${Math.round(levou)} ms`);
          }
        }
        assert.deepEqual(demoras, []);
      }),
    );

  it.effect(
    "a refund after many spaces still asks",
    todosPedem([`node -e 'wc.post(${vao}"/orders/{a}/refunds"${vao}.replace("{a}", 1), {})'`]),
  );

  it.effect.each(seMedir)("under a second: %s", (nome) => abaixoDeUmSegundo(HOSTIS[nome]!));

  // Older than `d9fcf411f0a`: a brace sends the text to `comConstantes`, which is slow with spaces.
  if (seMedir.length > 0) {
    it.effect("under a second: one brace and spaces", () =>
      abaixoDeUmSegundo(`node -e '{${vezes(" ")}'`),
    );
    it.effect("under a second: one brace, then names and spaces", () =>
      abaixoDeUmSegundo(`node -e '{${vezes(`nome${vao}`)}'`),
    );
    it.effect("under a second: one brace, a sum and spaces", () =>
      abaixoDeUmSegundo(`node -e '{ a + ${vezes(" ")}b'`),
    );
  }
});
