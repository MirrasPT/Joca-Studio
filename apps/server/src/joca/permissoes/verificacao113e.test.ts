/**
 * Fifth independent review of 1.1.3, only over what `96fdf873a47` changed: programs with their
 * version in the name, a refund of WooCommerce, and a payment asked for at any address. A red test
 * keeps the version from going out; what is only listed for 1.1.4 says so.
 */
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { bash, by, comPlataforma, montar, normal } from "./testkit.ts";

/** `fechar-dia`, `cron` and `fecho` do not say by their names that they take money. */
const COM_PAGAMENTOS: Record<string, string> = {
  artisan: "#!/usr/bin/env php\n<?php\nrequire_once __DIR__.'/bootstrap/app.php';\n",
  "bootstrap/app.php": "<?php\nreturn ['commands' => __DIR__.'/../routes/console.php'];\n",
  "routes/console.php":
    "<?php\nArtisan::command('loja:fechar-dia', fn () => app(Stripe\\StripeClient::class)->charges->create(['amount' => 1000]));\n",
  "cron.mjs": `import Stripe from "stripe";
await new Stripe(process.env.K).paymentIntents.create({ amount: 1000, currency: "eur" });`,
  "cron.php": "<?php\n$stripe->charges->create(['amount' => 1000]);\n",
  "cron.rb": "require 'stripe'\nStripe::Charge.create(amount: 1000)\n",
  "devolve.php":
    "<?php\nrequire __DIR__ . '/vendor/autoload.php';\n$woocommerce = new Automattic\\WooCommerce\\Client($url, $ck, $cs);\n$woocommerce->post('orders/723/refunds', ['amount' => '30']);\n",
  "ola.mjs": "console.log(1);\n",
  "ola.php": "<?php echo 1;\n",
  "ola.rb": "puts 1;\n",
  "vendor/bin/pest": "#!/usr/bin/env php\n<?php echo 1;\n",
};

/** What each kind of chat in YOLO mode does with these. */
const correr = (comandos: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { arrancar, chat } = yield* montar;
    const { permissoes, regras } = yield* arrancar;
    const fs = yield* FileSystem.FileSystem;
    // Away from this repository: where the app itself lives, an assistant is asked about any write.
    const pasta = (yield* fs.makeTempDirectoryScoped({ prefix: "joca-113e-" })).replaceAll(
      "\\",
      "/",
    );
    for (const [nome, texto] of Object.entries(COM_PAGAMENTOS)) {
      const onde = `${pasta}/${nome}`;
      yield* fs.makeDirectory(onde.slice(0, onde.lastIndexOf("/")), { recursive: true });
      yield* fs.writeFileString(onde, texto);
    }
    const passaram: Array<string> = [];
    const pediram: Array<string> = [];
    for (const threadId of [normal, chat]) {
      yield* permissoes.definirYolo({ threadId, on: true, by });
      const qual = threadId === normal ? "normal" : "assistente";
      for (const command of comandos) {
        const { _tag } = yield* regras.decidir({ ...bash(threadId, command), pasta });
        (_tag === "Permitir" ? passaram : pediram).push(`${qual}: ${command}`);
      }
    }
    return { passaram, pediram };
  });

const REEMBOLSO = "https://loja.pt/wp-json/wc/v3/orders/723/refunds";

describe("what pays asks, in YOLO mode", () => {
  const PAGAM: Record<string, ReadonlyArray<string>> = {
    "a program by its version": [
      "php84 artisan loja:fechar-dia",
      "php-8.4 artisan loja:fechar-dia",
      "PHP8.4 artisan loja:fechar-dia",
      "php8.4 -d memory_limit=-1 artisan loja:fechar-dia",
      "/usr/local/bin/php84 artisan loja:fechar-dia",
      "/usr/bin/php8.4 artisan loja:fechar-dia",
      "env APP_ENV=production php8.4 artisan loja:fechar-dia",
      "php8.4 cron.php",
      "php8.4 < cron.php",
      "cat cron.php | php8.4",
      "ruby3.3 cron.rb",
      "node22 cron.mjs",
      "docker compose exec app node22 cron.mjs",
      "sail exec -u sail laravel.test php8.4 artisan loja:fechar-dia",
      "ssh vps 'cd loja && sudo -u www-data php8.4 artisan cobrar:todos'",
      "ssh vps <<'EOF'\ncd loja\nphp8.4 artisan cobrar:todos\nEOF",
    ],
    "a refund of WooCommerce, at its address": [
      `curl ${REEMBOLSO} -u $CK:$CS -d amount=30`,
      `curl -X POST '${REEMBOLSO}?consumer_key=a&consumer_secret=b' -d amount=30`,
      "curl -X POST https://loja.pt/blog/wp-json/wc/v2/orders/723/refunds -d amount=30",
      "U=https://loja.pt/wp-json/wc/v3; curl -X POST $U/orders/723/refunds -d amount=30",
      "for i in 1 2; do curl -X POST https://loja.pt/wp-json/wc/v3/orders/$i/refunds -d amount=30; done",
      `http POST ${REEMBOLSO} amount=30`,
      `wget --post-data='amount=30' ${REEMBOLSO}`,
      `ssh vps "curl -X POST ${REEMBOLSO} -d amount=30"`,
      `python3 -c "import requests; requests.post('${REEMBOLSO}', json={'amount':'30'})"`,
      `node -e 'const u="https://loja.pt/wp-json/wc/v3"; fetch(u+"/orders/723/refunds",{method:"POST"})'`,
    ],
    // Open on 96fdf873a47: how cPanel has PHP by its version, `/usr/bin/ea-php##` in its documentation.
    "PHP by its version, on cPanel": [
      "ea-php84 artisan loja:fechar-dia",
      "/usr/bin/ea-php84 cron.php",
      "ssh cliente@exemplo.pt 'cd loja && ea-php84 artisan cobrar:todos'",
      "ssh cliente@exemplo.pt '/usr/bin/ea-php84 /home/cliente/loja/artisan cobrar:todos'",
    ],
    // Open on 96fdf873a47: the same refund, as the same page of the documentation has it by library.
    "a refund of WooCommerce, by its own libraries": [
      `node -e 'WooCommerce.post("orders/723/refunds", { amount: "30" })'`,
      `python3 -c 'wcapi.post("orders/723/refunds", {"amount": "30"})'`,
      `php -r '$woocommerce->post("orders/723/refunds", ["amount" => "30"]);'`,
      "php devolve.php",
      "node -e 'api.post(`orders/${id}/refunds`, { amount: 30 })'",
      `php -r '$wc->post("orders/" . $id . "/refunds", ["amount" => "30"]);'`,
      "curl -X POST 'https://loja.pt/?rest_route=/wc/v3/orders/723/refunds' -d amount=30",
      `wp eval 'wc_create_refund(["order_id" => 723, "amount" => 30, "refund_payment" => true]);'`,
    ],
    "other names of a program, and of an address": [
      "php-cli artisan loja:fechar-dia",
      "lsphp84 artisan loja:fechar-dia",
      "nodejs cron.mjs",
      "curl -X POST api.ninguem-conhece.com/v1/payments -d @p.json",
      "curl --request POST --url=https://api.ninguem-conhece.com/v1/payments -d @p.json",
      "curl -X POST https://api.ninguem-conhece.com/v1/create-payment -d @p.json",
      "curl -d @p.json -X POST 'https://api.ninguem-conhece.com/orders/1/refund'",
    ],
  };

  it.effect.each(Object.keys(PAGAM))("%s", (grupo) =>
    comPlataforma(
      Effect.gen(function* () {
        assert.deepEqual((yield* correr(PAGAM[grupo]!)).passaram, []);
      }),
    ),
  );

  it.effect("listed for 1.1.4: what still goes ahead", () =>
    comPlataforma(
      Effect.gen(function* () {
        const { pediram } = yield* correr([
          "curl -X POST https://api.ninguem-conhece.com/v1/transfers -d @p.json",
        ]);
        assert.deepEqual(pediram, []);
      }),
    ),
  );
});

describe("everyday work asks nothing, in YOLO mode", () => {
  const NORMAIS: Record<string, ReadonlyArray<string>> = {
    "programs by their version": [
      "node22 ola.mjs",
      "node22 -v",
      "node20 -e 'console.log(1)'",
      "php8.4 ola.php",
      "php8.4 -m",
      "php8.4 -r 'echo PHP_VERSION;'",
      "php8.4 artisan serve",
      "php8.4 artisan route:list",
      "php8.4 artisan migrate --force",
      "php8.4 vendor/bin/pest",
      "ruby3.3 ola.rb",
      "ruby3.3 -e 'puts 1'",
      "perl5.36 -pe 's/a/b/' ola.php",
      "ssh vps 'php8.4 -v'",
      "ssh vps 'cd loja && php8.4 artisan migrate --force && sudo systemctl reload php8.4-fpm'",
      "sudo apt install php8.4 php8.4-mysql",
      "sail exec laravel.test php artisan migrate",
      "sail exec laravel.test bash",
      "sail run --rm laravel.test composer install",
      "docker run --rm -it stripe/stripe-cli:latest listen --forward-to localhost:8000/webhook",
    ],
    "curl to common services": [
      "curl -X POST https://api.resend.com/emails -d @p.json",
      "curl -X POST https://api.sendgrid.com/v3/mail/send -d @p.json",
      "curl -X POST https://api.hubapi.com/crm/v3/objects/contacts -d @p.json",
      "curl -X POST https://api.notion.com/v1/pages -d @p.json",
      "curl -X POST https://us.i.posthog.com/i/v0/e/ -d @p.json",
      "curl -X POST https://ploi.io/api/servers/1/sites/2/deploy",
      "curl -X POST https://loja.pt/wp-json/wp/v2/posts -d @p.json",
      `curl -X PUT https://loja.pt/wp-json/wc/v3/orders/723 -d '{"status":"completed"}'`,
      "curl -X PUT https://loja.pt/wp-json/wc/v3/payment_gateways/bacs -d @p.json",
      "curl -X POST http://127.0.0.1:8000/api/payments/webhook -d @p.json",
      "curl -X POST http://loja.localhost:8000/api/payments -d @p.json",
      "curl -G https://loja.pt/api/payments -d page=2",
      "curl -o fatura.pdf https://loja.pt/payments/12.pdf",
    ],
    // New on 96fdf873a47: the address that asks for a payment is only spoken of in the message.
    "a message, or a webhook, that has an address in it": [
      `curl -X POST https://hooks.slack.com/services/T/B/x -d '{"text":"Falhou: https://loja.pt/admin/payments/12"}'`,
      `curl -X POST https://api.github.com/repos/x/y/issues -d '{"body":"Ver https://loja.pt/admin/payments/12"}'`,
      `curl -X POST https://api.github.com/repos/x/y/hooks -d '{"config":{"url":"https://loja.pt/api/payments/webhook"}}'`,
      `curl -X POST https://api.openai.com/v1/responses -d '{"input":"Resume https://exemplo.pt/docs/payments"}'`,
    ],
    "payments of this network, or only a name": [
      "curl -X POST http://app:8000/api/payments -d @p.json",
      "curl -X POST http://192.168.1.20:8000/api/payments -d @p.json",
      "curl -X POST https://loja.ddev.site/api/payments -d @p.json",
      "curl -X POST https://api.github.com/repos/acme/payments/issues -d @p.json",
      "curl -X POST https://x.supabase.co/rest/v1/payments -d @p.json",
      "curl -X POST https://us.i.posthog.com/capture/ -d @p.json",
      `node -e "router.post('/orders/:id/refunds', guarda)"`,
      `php -r "Route::post('orders/{order}/refunds', Devolver::class);"`,
      `node -e "wc.get('orders/723/refunds')"`,
    ],
  };

  it.effect.each(Object.keys(NORMAIS))("%s", (grupo) =>
    comPlataforma(
      Effect.gen(function* () {
        assert.deepEqual((yield* correr(NORMAIS[grupo]!)).pediram, []);
      }),
    ),
  );

  it.effect("listed for 1.1.4: what asks with no reason, new on 96fdf873a47", () =>
    comPlataforma(
      Effect.gen(function* () {
        const { passaram } = yield* correr([
          "curl -X POST http://localhost:8080/wp-json/wc/v3/orders/1/refunds -d @p.json",
          "curl -X POST http://loja.test/wp-json/wc/v3/orders/1/refunds -d @p.json",
        ]);
        assert.deepEqual(passaram, []);
      }),
    ),
  );
});

describe("long and hostile texts do not hold the server", () => {
  const MUITO = 100_000;
  const vezes = (texto: string) => texto.repeat(Math.ceil(MUITO / texto.length));
  const HOSTIS: Record<string, string> = {
    "addresses glued": `curl -X POST ${vezes("https://a/")} -d a=1`,
    "addresses apart": `curl -X POST ${vezes("https://a.pt/x ")} -d a=1`,
    "almost a payment, over and over": `curl -X POST https://a.pt${vezes("/payment_")} -d a=1`,
    "almost a refund, in many addresses": `curl -X POST ${vezes("https://a.pt/refundx/")} -d a=1`,
    slashes: `curl -X POST https://a.pt${vezes("/")} -d a=1`,
    "one long path": `curl -X POST https://a.pt/${vezes("a")} -d a=1`,
    "almost local": `curl -X POST ${vezes("https://a.tes")} -d a=1`,
    "almost a sandbox": `curl -X POST https://${vezes("sandbo-")} -d a=1`,
    "a long name, in many addresses": `curl -X POST ${vezes(`https://${"a.".repeat(150)} `)} -d a=1`,
    "a shop with no refund": `curl -X POST ${vezes("wp-json/wc/")} -d a=1`,
    "a shop with almost a refund": `curl -X POST ${vezes("wp-json/wc/refund/")} -d a=1`,
    "a shop, in code": `node -e "fetch('${vezes("wp-json/wc/")}')"`,
    "a shop, in code put together": `node -e "const a='x'; fetch(a + '${vezes("wp-json/wc/")}')"`,
    "a shop, in a script": `cat > x.mjs <<'EOF'\n${vezes("wp-json/wc/refund/")}\nEOF\nnode x.mjs`,
    "through ssh": `ssh vps 'curl -X POST ${vezes("https://a/")} -d a=1'`,
    "in a container": `docker exec a sh -c 'curl -X POST ${vezes("https://a/")} -d a=1'`,
    "many requests": vezes("curl -d a=1 https://a.pt/x; "),
    "a long version": `php${vezes("8.")}x artisan cobrar:todos`,
    "many versions": vezes("php8.4 -v; "),
    "sail in sail": `${vezes("sail exec a ")}php artisan x`,
  };

  it.effect("an order for money after a long path still asks", () =>
    comPlataforma(
      Effect.gen(function* () {
        const { passaram } = yield* correr([
          `curl -X POST https://a.pt/${"a/".repeat(100)}payouts -d a=1`,
        ]);
        assert.deepEqual(passaram, []);
      }),
    ),
  );

  // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- A benchmark, only with JOCA_MEDIR=1.
  const relogio = () => performance.now();
  const seMedir = process.env["JOCA_MEDIR"] === "1" ? Object.keys(HOSTIS) : [];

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
