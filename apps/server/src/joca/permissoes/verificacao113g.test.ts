/**
 * Seventh independent review of 1.1.3, only over what `23aeb100064` changed. What `fails` is still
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
  // The library of WooCommerce, in each language.
  "wc/chamada.php": "<?php\n$woocommerce->post('orders/' . intval($id) . '/refunds', $data);\n",
  "wc/sprintf.php": "<?php\n$woocommerce->post(sprintf('orders/%d/refunds', $id), $data);\n",
  "wc/format.py": 'wcapi.post("orders/{}/refunds".format(order_id), data)\n',
  "wc/str.py": 'wcapi.post("orders/" + str(order_id) + "/refunds", data)\n',
  "wc/ruby.rb": 'woocommerce.post("orders/#{id}/refunds", data)\n',
  "wc/barra.mjs": "await WooCommerce.post(`/orders/${order.id}/refunds`, data);\n",
  // As a formatter leaves it inside a class, a loop and a `try`.
  "wc/fundo.php": `<?php
class Devolucoes
{
    public function todas(array $pedidos): void
    {
        foreach ($pedidos as $pedido) {
            try {
                $this->woocommerce->post(
                    'orders/723/refunds',
                    ['amount' => '30'],
                );
            } catch (Exception $e) {
            }
        }
    }
}
`,
  "wc/versao.mjs": `import { LOJA, WC_VERSION } from "./config.mjs";
await fetch(\`\${LOJA}/wp-json/wc/\${WC_VERSION}/orders/\${id}/refunds\`, { method: "POST" });
`,
  // Projects that say where refunds are asked for, and ask for none.
  ...laravel(
    "simples",
    "Route::post('orders/{order}/refunds', [RefundController::class, 'store']);",
  ),
  ...laravel(
    "guardada",
    "Route::middleware('auth:sanctum')->post('orders/{order}/refunds', [RefundController::class, 'store']);",
  ),
  "rotas/nest.ts": "class C {\n  @Post('orders/:id/refunds')\n  devolve() {}\n}\n",
  "rotas/adonis6.ts": "router.post('orders/:id/refunds', [RefundsController, 'store']);\n",
  "rotas/adonis5.ts": "Route.post('orders/:id/refunds', 'RefundsController.store');\n",
  "rotas/rails.rb":
    "Rails.application.routes.draw do\n  post 'orders/:id/refunds', to: 'refunds#create'\nend\n",
  "rotas/rails2.rb":
    "Rails.application.routes.draw do\n  post('orders/:id/refunds', to: 'refunds#create')\nend\n",
  "rotas/fastapi.py": '@app.post("/orders/{order_id}/refunds")\ndef devolve(order_id: int): ...\n',
  "rotas/express.mjs":
    "app.post('/orders/:id/refunds', guarda);\nordersRouter.post('/orders/refunds', guarda);\n",
  "rotas/supertest.test.mjs":
    "await request(app).post(`/orders/${id}/refunds`).send({ amount: 1 }).expect(201);\n",
  "loja/ler.php":
    "<?php\n$woocommerce->get('orders/723/refunds');\n$woocommerce->post('orders/723/notes', $nota);\n",
};

/** What each kind of chat in YOLO mode does with these: Bash, or PowerShell after `PS> `. */
const correr = (comandos: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { arrancar, chat } = yield* montar;
    const { permissoes, regras } = yield* arrancar;
    const fs = yield* FileSystem.FileSystem;
    const pasta = (yield* fs.makeTempDirectoryScoped({ prefix: "joca-113g-" })).replaceAll(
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
    "at an address that is not known whole, or has a key in it",
    todosPedem([
      "curl -X POST https://${API_HOST:-api.ninguem.com}/v1/payments -d @p.json",
      `curl -X POST "https://$(cat host)/v1/payments" -d @p.json`,
      "for h in $HOSTS; do curl -X POST https://$h/v1/payments -d @p.json; done",
      "http POST https://$API_HOST/v1/payments a=1",
      "wget --post-file=p.json https://$API_HOST/v1/payments",
      `PS> irm "https://$($env:API_HOST)/v1/payments" -Method Post -Body $b`,
      `cmd /c "curl -X POST https://%API_HOST%/v1/payments -d @p.json"`,
      "curl -X POST https://$USER:$PASS@$HOST/v1/payments -d @p.json",
      "http POST https://u:p@api.ninguem.com/v1/payments a=1",
      "curl -X POST https://api.ninguem.com/v1/payments/1/capture",
      "curl -X POST https://x.supabase.co/functions/v1/create-payment -d @p.json",
      "curl -X POST https://x.functions.supabase.co/refund -d @p.json",
    ]),
  );
  it.effect(
    "right after an option of curl whose value is not known",
    todosPedem([
      `curl -d "$(cat p.json)" https://api.ninguem.com/v1/payments`,
      "curl -d $D https://api.ninguem.com/v1/payments",
      "curl -d '' https://api.ninguem.com/v1/payments",
      `curl -X POST -H "$AUTH" https://api.ninguem.com/v1/payments`,
      "curl -d <(cat p.json) https://api.ninguem.com/v1/payments",
      `curl -X POST -o "$(mktemp)" https://api.ninguem.com/v1/payments`,
    ]),
  );
  it.effect(
    "to give money back with the library of WooCommerce, whatever the order comes from",
    todosPedem([
      "php wc/chamada.php",
      "php wc/sprintf.php",
      "python wc/format.py",
      "python wc/str.py",
      "ruby wc/ruby.rb",
      "node wc/barra.mjs",
      "ea-php82 /usr/local/bin/wp eval 'wc_create_refund([]);'",
      "docker compose exec wordpress wp eval 'wc_refund_payment($pedido, 10);'",
    ]),
  );

  // Asked at `7d81273a5a6`.
  it.effect(
    "to give money back in WooCommerce with the version of its API in a variable",
    todosPedem([
      `curl -X POST "$LOJA/wp-json/wc/$VER/orders/723/refunds" -d amount=30`,
      "node wc/versao.mjs",
    ]),
  );
  it.effect(
    "at the address of each service of a list",
    todosPedem([
      "cat servicos.txt | xargs -I{} curl -X POST https://{}/v1/payments -d @p.json",
      "parallel curl -X POST https://{}/v1/payments -d @p.json :::: servicos.txt",
    ]),
  );
  // Asked at `0891880ac9c`: more than 20 spaces between `post(` and the order.
  it.effect(
    "to give money back with the library of WooCommerce, deep inside a class",
    todosPedem(["php wc/fundo.php"]),
  );
  it.effect(
    "to give money back with the library of WooCommerce, with the order named in the text",
    todosPedem([
      `python3 -c 'wcapi.post(f"orders/{order_id}/refunds", data)'`,
      `python3 -c 'wcapi.post("orders/{order_id}/refunds".format(order_id=1), data)'`,
      `php -r '$woocommerce->post("orders/{$id}/refunds", $data);'`,
      `php -r '$woocommerce->post("orders/{$pedido->id}/refunds", $data);'`,
      `node -e 'api.post("orders/" + pedido.id + "/refunds", data)'`,
    ]),
  );
});

describe("everyday work asks nothing, in YOLO mode", () => {
  it.effect(
    "in a project with a route for refunds",
    todosPassam([
      "cd simples && php artisan tinker",
      "cd simples && php artisan queue:work",
      "tsx rotas/nest.ts",
      "tsx rotas/adonis6.ts",
      "ruby rotas/rails.rb",
      "python rotas/fastapi.py",
      "node rotas/express.mjs",
      "node --test rotas/supertest.test.mjs",
      "php loja/ler.php",
    ]),
  );

  // These went ahead at `7d81273a5a6` and at `0891880ac9c`.
  it.effect(
    "in a Laravel project whose route for refunds is behind a middleware",
    todosPassam([
      "cd guardada && php artisan tinker",
      "cd guardada && php artisan queue:work",
      "cd guardada && php artisan schedule:run",
      "cd guardada && php artisan app:importar-produtos",
      "cd guardada && php -l routes/api.php",
    ]),
  );
  it.effect(
    "with the order as `:id`, in Rails and in AdonisJS 5",
    todosPassam(["ruby rotas/rails2.rb", "tsx rotas/adonis5.ts"]),
  );
});

describe("long and hostile texts do not hold the server", () => {
  const LONGO = 100_000;
  const vezes = (texto: string) => texto.repeat(Math.ceil(LONGO / texto.length));
  const HOSTIS: Record<string, string> = {
    "a long key in the address": `curl -X POST https://${vezes("a:")}@a.pt/x -d a=1`,
    "many keys in the address": `curl -X POST https://${vezes("a@")}a.pt/x -d a=1`,
    "a long name in a variable": `curl -X POST "https://${vezes("$A")}/x" -d a=1`,
    "a name with no dot": `curl -X POST https://${vezes("a")}/payments -d a=1`,
    "almost a sandbox": `curl -X POST https://${vezes("sandbox")}.pt/x -d a=1`,
    "almost a table": `curl -X POST https://${vezes("a.supabase.co")}/x -d a=1`,
    "a long path": `curl -X POST https://$H/${vezes("payments_/")} -d a=1`,
    "a long path with no end": `curl -X POST https://$H/${vezes("/")} -d a=1`,
    "many sent addresses": `curl ${vezes("-d https://$H/payments ")} https://a.pt/x`,
    "in code, many shops": `node -e '${vezes("woo")}'`,
    "in code, almost the library": `node -e '${vezes("wc.post( ")}'`,
    "in code, the library over and over": `node -e '${vezes(`wc.post("/orders/`)}'`,
    "in code, a long order": `node -e 'wc.post("orders/${vezes("a")}'`,
    "in code, almost a route": `node -e '${vezes(`post("orders/:`)}'`,
    "in code, sprintf": `php -r '${vezes("post(sprintf(")}'`,
    "in code, sprintf and spaces": `php -r '${vezes(`post(${" ".repeat(20)}sprintf(${" ".repeat(20)}`)}'`,
    "in code, almost refunds": `php -r '${vezes(`post("orders/refund `)}'`,
    "in code, routers": `node -e '${vezes(`router.post("orders/1/refunds");`)}'`,
    "wp eval, almost a refund": `wp eval '${vezes("wc_create_refun ")}'`,
    "wp, many eval": `wp ${vezes("eval ")}`,
  };

  // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- A benchmark, only with JOCA_MEDIR=1.
  const relogio = () => performance.now();
  const seMedir = process.env["JOCA_MEDIR"] === "1" ? Object.keys(HOSTIS) : [];

  it.effect(
    "a payment after a long path still asks",
    todosPedem([`curl -X POST https://$API_HOST/${"a/".repeat(500)}payments -d a=1`]),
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
