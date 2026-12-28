/**
 * Eighth independent review of 1.1.3, only over what `a639e9b4932` changed. What `fails` is still
 * open: once it is put right the test turns red, and `fails` comes off.
 */
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { bash, by, comPlataforma, montar, normal } from "./testkit.ts";

const laravel = (pasta: string, rotas: string): Record<string, string> => ({
  [`${pasta}/artisan`]:
    "#!/usr/bin/env php\n<?php\n$app = require_once __DIR__.'/bootstrap/app.php';\n",
  [`${pasta}/bootstrap/app.php`]:
    "<?php\nreturn Application::configure(basePath: dirname(__DIR__))\n    ->withRouting(api: __DIR__.'/../routes/api.php')->create();\n",
  [`${pasta}/routes/api.php`]: `<?php\n${rotas}\n`,
});

const FICHEIROS: Record<string, string> = {
  "wc/versao.py":
    'requests.post(f"{LOJA}/wp-json/wc/{VERSAO}/orders/{pedido}/refunds", json=dados)\n',
  "wc/versao.php":
    '<?php\nwp_remote_post("{$this->loja}/wp-json/wc/{$this->versao}/orders/{$id}/refunds", $a);\n',
  "wc/versao.sh":
    'API="$LOJA/wp-json/wc/$VER"\ncurl -X POST "$API/orders/$1/refunds" -d amount=3\n',
  "wc/fundo.py": `wcapi.post(\n${" ".repeat(48)}f"orders/{order_id}/refunds",\n${" ".repeat(48)}dados,\n)\n`,
  "wc/fundo.php": `<?php\n$this->wc->post(\r\n${"\t".repeat(12)}sprintf(\r\n${"\t".repeat(13)}'orders/%d/refunds', $id), $d);\n`,
  // A route and the refund it asks for, in the same file.
  "wc/rota.php":
    "<?php\nRoute::middleware('auth')->post('orders/{order}/refunds', fn () => $wc->post(\"orders/{$id}/refunds\", []));\n",
  "wc/rota.mjs":
    'app.post("orders/:id/refunds", async (r) => api.post(`orders/${r.params.id}/refunds`, d));\n',
  // The order named in the text of Python and JavaScript.
  "wc/barra-format.py": 'wcapi.post("/orders/{order_id}/refunds".format(order_id=pedido), dados)\n',
  "wc/replace.py": 'wcapi.post("orders/{id}/refunds".replace("{id}", str(pedido)), dados)\n',
  "wc/replace.mjs": 'await WooCommerce.post("orders/{id}/refunds".replace("{id}", id), dados);\n',
  "wc/junta.py": 'wcapi.post("orders/" + f"{pedido}/refunds", dados)\n',
  "wc/format-map.py": 'wcapi.post("orders/{id}/refunds".format_map(valores), dados)\n',
  // Projects that say where refunds are asked for, and ask for none.
  ...laravel(
    "encadeada",
    "Route::middleware(['auth', 'verified'])\n    ->prefix('v1')\n    ->post(\n        'orders/{order:uuid}/items/{item}/refunds',\n        [RefundController::class, 'store'],\n    );",
  ),
  ...laravel(
    "sem-encomenda",
    "Route::middleware('auth:sanctum')->post('orders/refunds', [RefundController::class, 'store']);",
  ),
  "rotas/slim.php":
    "<?php\n$app->post('orders/{id}/refunds', R::class);\n$group->post('orders/{id:[0-9]+}/refunds', R::class);\n",
  "rotas/rails.rb":
    'Rails.application.routes.draw do\n  post("orders/:order_id/items/:id/refunds" => "refunds#create")\nend\n',
  "rotas/adonis.ts":
    "Route.group(() => {\n  Route.post('orders/:id/refunds', 'R.store').middleware('auth')\n}).prefix('api')\n",
  "rotas/hono.ts": 'api.post("orders/:id{[0-9]+}/refunds", guarda);\n',
  "rotas/nest.ts":
    "class C {\n  @UseGuards(G) @Post(['orders/:id/refunds', 'orders/refunds'])\n  devolve() {}\n}\n",
  "rotas/fastapi.py":
    '@router.post(\n    "/orders/{order_id}/refunds",\n    status_code=201,\n)\nasync def devolve(order_id: int): ...\n',
  "rotas/flask.py": '@bp.post("/orders/<int:order_id>/refunds")\ndef devolve(order_id): ...\n',
  "rotas/test_api.py":
    'def test(client, order):\n    assert client.post(f"/orders/{order.id}/refunds").status_code == 201\n',
  "rotas/RefundTest.php":
    '<?php\n$this->actingAs($u)->postJson("/orders/{$order->id}/refunds", [])->assertCreated();\n',
  "rotas/sem-encomenda.rb":
    'Rails.application.routes.draw do\n  post("orders/refunds", to: "refunds#create")\nend\n',
  "rotas/sem-encomenda.ts": "Route.post('orders/refunds', 'R.store')\n",
  "rotas/fastapi-wc.py":
    '@wc_router.post("/orders/{order_id}/refunds")\nasync def devolve(order_id: int): ...\n',
  "loja/notas.py":
    'wcapi.post(f"orders/{o}/notes", {"note": "x"})\nwcapi.get(f"orders/{o}/refunds")\n',
  "loja/lote.php":
    "<?php\n$woocommerce->post('orders/batch', ['update' => $l]);\n$woocommerce->get(\"orders/{$id}/refunds\");\n",
};

/** What each kind of chat in YOLO mode does with these: Bash, or PowerShell after `PS> `. */
const correr = (comandos: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { arrancar, chat } = yield* montar;
    const { permissoes, regras } = yield* arrancar;
    const fs = yield* FileSystem.FileSystem;
    const pasta = (yield* fs.makeTempDirectoryScoped({ prefix: "joca-113h-" })).replaceAll(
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
        const { _tag } = yield* regras.decidir({
          ...bash(threadId, escrito.replace(/^PS> /u, "")),
          ...(escrito.startsWith("PS> ") ? { ferramenta: "PowerShell" } : {}),
          pasta,
        });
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

describe("a payment asks, in YOLO mode", () => {
  it.effect(
    "to give money back in WooCommerce, with the version of its API in a variable",
    todosPedem([
      `http POST "$LOJA/wp-json/wc/$VER/orders/723/refunds" amount=3`,
      `wget --post-data=a=1 "$LOJA/wp-json/wc/\${VER:-v3}/orders/723/refunds"`,
      `API=$LOJA/wp-json/wc/$VER; curl -X POST "$API/orders/723/refunds"`,
      `PS> irm "$loja/wp-json/wc/$ver/orders/723/refunds" -Method Post -Body $b`,
      "python wc/versao.py",
      "php wc/versao.php",
      "bash wc/versao.sh",
    ]),
  );
  it.effect(
    "at the address of each service of a list",
    todosPedem([
      "xargs -I{} sh -c 'curl -X POST https://{}/v1/payments -d @p.json' < s.txt",
      "xargs -I{} curl -X POST https://{}:8443/v1/refunds < s.txt",
      "xargs -I{} curl -X POST https://u:p@{}/v1/refunds < s.txt",
      "xargs -I % curl -X POST https://%/v1/payments < s.txt",
      "xargs -I{} http POST https://{}/v1/payments a=1 < s.txt",
      "parallel curl -X POST https://{1}/v1/payments ::: a b",
    ]),
  );
  it.effect(
    "with the library of WooCommerce, deep in the code or beside a route",
    todosPedem(["python wc/fundo.py", "php wc/fundo.php", "php wc/rota.php", "node wc/rota.mjs"]),
  );

  // Asked at `23aeb100064`: `{id}` is taken for a route, and here it is the order.
  it.effect(
    "with the order named in the text, after a slash",
    todosPedem(["python wc/barra-format.py"]),
  );
  it.effect(
    "with the order put in the text by another way than `format`",
    todosPedem([
      "python wc/replace.py",
      "node wc/replace.mjs",
      "python wc/junta.py",
      "python wc/format-map.py",
    ]),
  );
  it.effect(
    "with the library called by its name, with a slash and the order in braces",
    todosPedem([
      `python3 -c 'wcapi.post(f"/orders/{order_id}/refunds", data)'`,
      `python3 -c 'self.wc.post(rf"/orders/{order.id}/refunds", data)'`,
      `python3 -c 'wcapi.post("/orders/{}/refunds".format(1), data)'`,
      `python3 -c 'api.post("orders/" + f"{pedido}/refunds", data)'`,
      `node -e 'api.post("orders/{id}/refunds".replaceAll("{id}", id), data)'`,
      `php -r '$woocommerce->post(sprintf("/orders/%d/refunds", $id), $data);'`,
    ]),
  );
});

describe("everyday work asks nothing, in YOLO mode", () => {
  it.effect(
    "in projects that define or test a route for refunds",
    todosPassam([
      "cd encadeada && php artisan tinker",
      "cd encadeada && php artisan queue:work",
      "php rotas/slim.php",
      "ruby rotas/rails.rb",
      "tsx rotas/adonis.ts",
      "tsx rotas/hono.ts",
      "tsx rotas/nest.ts",
      "python rotas/fastapi.py",
      "python rotas/flask.py",
      "pytest rotas/test_api.py",
      "php -l rotas/RefundTest.php",
      "ruby rotas/sem-encomenda.rb",
      "tsx rotas/sem-encomenda.ts",
      "python rotas/fastapi-wc.py",
    ]),
  );
  it.effect(
    "in a shop",
    todosPassam([
      "python loja/notas.py",
      "php loja/lote.php",
      `curl "$LOJA/wp-json/wc/$VER/orders/723/refunds"`,
      `curl -X POST "$LOJA/wp-json/wc/$VER/orders/723/notes" -d note=a`,
      "xargs -I{} curl -X POST https://{}/v1/orders -d @p.json < s.txt",
      "xargs -I{} curl -sI https://{}/payments < s.txt",
      "xargs -I{} curl -X POST http://localhost:{}/api/payments < portas.txt",
      `git commit -m "feat: post('orders/{order}/refunds') atrás do auth"`,
    ]),
  );

  // Went ahead at `7d81273a5a6`.
  it.effect(
    "in a Laravel project whose route for refunds has no order in it",
    todosPassam([
      "cd sem-encomenda && php artisan tinker",
      "cd sem-encomenda && php artisan queue:work",
      "cd sem-encomenda && php artisan app:importar-produtos",
    ]),
  );
});

describe("long and hostile texts do not hold the server", () => {
  const LONGO = 100_000;
  const vezes = (texto: string) => texto.repeat(Math.ceil(LONGO / texto.length));
  const vao = " ".repeat(200);
  const HOSTIS: Record<string, string> = {
    "only spaces": `node -e '${vezes(" ")}'`,
    "one call and spaces": `node -e 'post(${vezes(" ")}'`,
    "calls over and over": `node -e '${vezes("post(")}'`,
    "calls and spaces": `node -e '${vezes(`post${vao}(${vao}`)}'`,
    "names with no call": `node -e '${vezes(`post${vao}`)}'`,
    "sprintf and spaces": `php -r '${vezes(`post(${vao}sprintf${vao}(${vao}`)}'`,
    "orders over and over": `node -e '${vezes(`post("orders/`)}'`,
    "orders in Python": `python3 -c '${vezes(`post(f"orders/{`)}'`,
    "almost a format": `python3 -c '${vezes(`post("orders/{id}/refunds"`)}'`,
    "braces that are the order": `php -r '${vezes(`post("orders/{$`)}'`,
    "many shops": `node -e '${vezes("wc.post ")}'`,
    "a long name of a shop": `node -e 'w${vezes("oo")}.post("/orders/1")'`,
    "the API over and over": `node -e '${vezes("wp-json/wc/")}'`,
    "the version over and over": `node -e '${vezes("wc/v3/")}'`,
    "many servers of braces": `curl -X POST ${vezes("https://{}/payment ")} -d a=1`,
    "keys and braces": `curl -X POST https://${vezes("{@")}/x -d a=1`,
    "spaces in lines": `python3 -c '${vezes(`post(\n${vao}`)}'`,
  };

  // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- A benchmark, only with JOCA_MEDIR=1.
  const relogio = () => performance.now();
  const seMedir = process.env["JOCA_MEDIR"] === "1" ? Object.keys(HOSTIS) : [];

  it.effect(
    "a refund after many spaces still asks",
    todosPedem([`node -e 'api.post(${vao}"orders/1/refunds", {})'`]),
  );

  it.effect.each(seMedir)("under a second: %s", (nome) =>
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
            yield* regras.decidir({ ...bash(threadId, HOSTIS[nome]!), pasta });
            const levou = relogio() - antes;
            if (levou >= 1000) demoras.push(`${threadId} yolo=${yolo}: ${Math.round(levou)} ms`);
          }
        }
        assert.deepEqual(demoras, []);
      }),
    ),
  );
});
