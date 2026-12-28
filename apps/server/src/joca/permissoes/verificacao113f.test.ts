/**
 * Sixth independent review of 1.1.3, only over what `3a5db0ce342` changed. What `fails` is still
 * open and keeps the version from going out: once it is put right the test turns red, and `fails`
 * comes off.
 */
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { bash, by, comPlataforma, montar, normal } from "./testkit.ts";

const FICHEIROS: Record<string, string> = {
  "cron.mjs": `import Stripe from "stripe";
await new Stripe(process.env.K).paymentIntents.create({ amount: 1000, currency: "eur" });`,
  "cron.php": "<?php\n$stripe->charges->create(['amount' => 1000]);\n",
  "devolve.py": `from woocommerce import API
wcapi = API(url=U, consumer_key=K, consumer_secret=S, version="wc/v3")
wcapi.post(f"orders/{order_id}/refunds", data).json()
`,
  "devolve.php": `<?php
$woocommerce = new Automattic\\WooCommerce\\Client($url, $ck, $cs, ['version' => 'wc/v3']);
$woocommerce->post('orders/' . $order->get_id() . '/refunds', $data);
`,
  // A shop of one's own: it says where refunds are asked for, and asks for none.
  "loja/app.py": `from flask import Flask
app = Flask(__name__)
@app.post("/orders/<order_id>/refunds")
def devolve(order_id):
    return guarda(order_id)
`,
  "loja/servidor.mjs": `import express from "express";
const app = express();
app.post("/orders/refunds", guarda);
app.listen(3000);
`,
  "loja/refunds.test.mjs": `import test from "node:test";
test("devolve", async () => {
  await pedir.post("/orders/1/refunds", { amount: 1 });
});
`,
  "plugin/loja.php":
    "<?php\nadd_action('admin_post_devolve', function () { wc_create_refund(['order_id' => 1]); });\n",
};

/** What each kind of chat in YOLO mode does with these: Bash, or PowerShell after `PS> `. */
const correr = (comandos: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { arrancar, chat } = yield* montar;
    const { permissoes, regras } = yield* arrancar;
    const fs = yield* FileSystem.FileSystem;
    const pasta = (yield* fs.makeTempDirectoryScoped({ prefix: "joca-113f-" })).replaceAll(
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
    "with the names a program has on cPanel and CloudLinux",
    todosPedem([
      "ssh cliente@exemplo.pt 'cd loja && ea-php84 artisan cobrar:todos'",
      "ssh cliente@exemplo.pt '/usr/local/bin/ea-php84 ~/loja/artisan cobrar:todos'",
      "/opt/alt/php84/usr/bin/lsphp cron.php",
      "alt-php84 cron.php",
      "cat cron.php | ea-php84",
      "nice -n 10 ea-php84 cron.php",
      "nodejs cron.mjs",
      "PS> ea-php84 cron.php",
    ]),
  );

  it.effect(
    "at an address in an option, in a variable, in PowerShell, by ssh and in a container",
    todosPedem([
      "curl --url 'https://api.ninguem-conhece.com/v1/payments' -d @p.json",
      `URL=https://api.ninguem-conhece.com/v1/payments; curl -X POST "$URL" -d @p.json`,
      `API=https://api.ninguem-conhece.com/v1; curl -X POST "$API/payments" -d @p.json`,
      `curl -X POST "https://api.ninguem-conhece.com/v1/customers/$(cat id)/charges" -d @p.json`,
      "ssh vps 'curl -X POST https://api.ninguem-conhece.com/v1/payments -d @p.json'",
      "docker exec app curl -X POST https://api.ninguem-conhece.com/v1/payments -d @p.json",
      `PS> Invoke-RestMethod -Uri "https://api.ninguem-conhece.com/v1/payments/$id/refund" -Method Post`,
      "PS> Invoke-RestMethod -Uri:'https://api.ninguem-conhece.com/v1/payments' -Method Post -Body $b",
    ]),
  );

  // These asked at `7d81273a5a6`.
  it.effect(
    "with the name of the service in a variable this does not know",
    todosPedem([
      `curl -X POST "https://$API_HOST/v1/payments" -d @p.json`,
      `source .env && curl -X POST "https://\${PAY_HOST}/v1/refunds" -d @p.json`,
      `curl -X POST "https://api-$AMBIENTE.ninguem-conhece.com/v1/payments" -d @p.json`,
      `ssh vps 'curl -X POST "https://$API_HOST/v1/payments" -d @p.json'`,
      `docker compose exec app sh -c 'curl -X POST "https://$API_HOST/v1/payments" -d @p.json'`,
      `PS> Invoke-RestMethod -Uri "https://$env:API_HOST/v1/payments" -Method Post -Body $b`,
    ]),
  );
  it.effect(
    "with the key in the address",
    todosPedem([
      "curl -X POST https://utilizador:chave@api.ninguem-conhece.com/v1/payments -d @p.json",
      `curl -X POST "https://$KEY:@api.ninguem-conhece.com/v1/payments" -d @p.json`,
    ]),
  );
  it.effect(
    "to take what was held for an order",
    todosPedem(["curl -X POST https://api.ninguem-conhece.com/v2/checkout/orders/1/capture"]),
  );
  it.effect(
    "to a function of Supabase, which is code that runs and not a table",
    todosPedem(["curl -X POST https://x.supabase.co/functions/v1/refund -d @p.json"]),
  );

  // As WooCommerce is written in each language when the order is not a fixed number.
  it.effect(
    "to give money back with the library of WooCommerce for Python",
    todosPedem([
      "python devolve.py",
      `python3 -c 'wcapi.post(f"orders/{order_id}/refunds", {"amount": "30"})'`,
    ]),
  );
  it.effect(
    "to give money back with the library of WooCommerce for PHP, with the order in a call",
    todosPedem(["php devolve.php"]),
  );
});

describe("everyday work asks nothing, in YOLO mode", () => {
  it.effect(
    "with the names a program has on cPanel",
    todosPassam([
      "ea-php84 -v",
      "ssh cliente@exemplo.pt 'cd loja && ea-php84 artisan route:list'",
      "ea-php84 -m",
      "nodejs --version",
    ]),
  );
  it.effect(
    "with an address of a payment only in what is sent",
    todosPassam([
      `curl -d "Pagamento novo: https://loja.pt/admin/payments/12" ntfy.sh/aviso`,
      `curl -X POST https://api.exemplo.pt/links --data-urlencode "url=https://loja.pt/payments"`,
      "http POST https://api.exemplo.pt/links url=https://loja.pt/payments",
    ]),
  );

  // These went ahead at `7d81273a5a6`.
  it.effect("to start a shop in Flask", todosPassam(["python loja/app.py"]));
  it.effect("to start a shop in Express", todosPassam(["node loja/servidor.mjs"]));
  it.effect("to test a shop", todosPassam(["node --test loja/refunds.test.mjs"]));
  it.effect("to look for errors in a plugin", todosPassam(["php -l plugin/loja.php"]));
});

describe("long and hostile texts do not hold the server", () => {
  const LONGO = 100_000;
  const vezes = (texto: string) => texto.repeat(Math.ceil(LONGO / texto.length));
  const HOSTIS: Record<string, string> = {
    "a name with many dots": `curl -X POST ${vezes("a.")} -d a=1`,
    "a name with many dots and a path": `curl -X POST ${vezes("a.")}a/x -d a=1`,
    "a name with many hyphens": `curl -X POST https://${vezes("a-")}.pt/x -d a=1`,
    "many almost local": `curl -X POST ${vezes("a.local.pt/x ")} -d a=1`,
    "almost local, over and over": `curl -X POST ${vezes("a.local")}/x -d a=1`,
    "many ports": `curl -X POST a.pt${vezes(":1")}/payments -d a=1`,
    "many almost create a payment": `curl -X POST a.pt/${vezes("create-payment-")} -d a=1`,
    "many options": `curl -X POST ${vezes("--url=a.pt/x ")} -d a=1`,
    "PowerShell, many addresses": `Invoke-RestMethod -Method Post ${vezes("-Uri:'a.pt/x' ")}`,
    "in code, many posts": `node -e '${vezes("post(")}'`,
    "in code, posts of orders": `node -e '${vezes(`post("orders/`)}'`,
    "in code, one post and spaces": `node -e 'post${vezes(" ")}x'`,
    "in code, a long post": `node -e '${vezes("post")}("orders/1/x")'`,
    "in code, posts and spaces": `node -e '${vezes(`post( "orders/ `)}'`,
    "in code, an order with many parts": `node -e 'post("orders/${vezes("${")}'`,
    "in code, almost the address of a shop": `node -e "f('${vezes("wc/v3/")}')"`,
    "in code, almost a refund": `node -e "f('${vezes("wc/v3/refund/")}')"`,
    "a long name of php": `ea-php${vezes("8")}x cron.php`,
    "many names of php": vezes("ea-php84 -v; "),
  };

  // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- A benchmark, only with JOCA_MEDIR=1.
  const relogio = () => performance.now();
  const seMedir = process.env["JOCA_MEDIR"] === "1" ? Object.keys(HOSTIS) : [];

  it.effect(
    "a payment after a long name still asks",
    todosPedem([`curl -X POST ${"a.".repeat(500)}pt/v1/payments -d a=1`]),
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
