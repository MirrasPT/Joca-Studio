/**
 * Fourth independent review of 1.1.3, over what `755528a4f0f` changed: more payment services, and
 * what runs in a container, through Sail or through `ssh`. A red test keeps the version from going
 * out; what is only listed for 1.1.4 says so.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import { HttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as McpToolkitSupport from "../../../testkit/McpToolkitSupport.ts";
import { CodexProviderCapabilities } from "../../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as EffectWorker from "../../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as JocaRegisto from "../assistente/reg/registo/JocaRegisto.ts";
import * as Regras from "../assistente/reg/regras/JocaRegras.ts";
import { JocaRegras } from "../assistente/reg/tipos.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import { definirRegraDoGithub, type RegraDoGithub } from "../github/regraRegisto.ts";
import * as JocaPermissoes from "./JocaPermissoes.ts";
import { bash, by, comPlataforma, montar, normal } from "./testkit.ts";

type Comando = readonly [ferramenta: "Bash" | "PowerShell", command: string];
const noBash = (comandos: ReadonlyArray<string>) =>
  comandos.map((command): Comando => ["Bash", command]);
const noPowerShell = (comandos: ReadonlyArray<string>) =>
  comandos.map((command): Comando => ["PowerShell", command]);

const STRIPE = "https://api.stripe.com/v1";
const PAGA_NODE = `import Stripe from "stripe";
await new Stripe(process.env.K).paymentIntents.create({ amount: 1000, currency: "eur" });`;

/** As Laravel Sail is, in short: it hands what it is told to the container. */
const SAIL = `#!/usr/bin/env bash
ARGS=()
if [ "$1" == "artisan" ] || [ "$1" == "art" ] || [ "$1" == "a" ]; then
    shift 1
    ARGS+=(exec -u sail "$APP_SERVICE" php artisan "$@")
fi
docker compose "\${ARGS[@]}"
`;
/** A project that takes payments; `fechar-dia` and `cron.mjs` do not say so by their names. */
const COM_PAGAMENTOS: Record<string, string> = {
  "vendor/bin/sail": SAIL,
  artisan: "#!/usr/bin/env php\n<?php\nrequire_once __DIR__.'/bootstrap/app.php';\n",
  "bootstrap/app.php": "<?php\nreturn ['commands' => __DIR__.'/../routes/console.php'];\n",
  "routes/console.php":
    "<?php\nArtisan::command('loja:fechar-dia', fn () => app(Stripe\\StripeClient::class)->charges->create(['amount' => 1000]));\n",
  "manage.py": "import sys, vendas\nexecute_from_command_line(sys.argv)\n",
  "vendas.py": "import stripe\ndef fechar():\n    return stripe.Charge.create(amount=1000)\n",
  "cron.mjs": PAGA_NODE,
  "scripts/cron.sh": `curl -X POST ${STRIPE}/charges -u "$K:" -d amount=1000\n`,
  "api/cron.mjs": PAGA_NODE,
  "ola.mjs": "console.log(1);\n",
  "dump.sql": "select 1;\n",
  "docker-compose.yml": "services:\n  app:\n    build: .\n",
  "composer.json": JSON.stringify({
    scripts: { fecho: ["@php artisan loja:fechar-dia"], test: ["@php artisan test"] },
  }),
  "package.json": JSON.stringify({
    name: "loja",
    scripts: {
      dev: "vite",
      build: "vite build",
      test: "vitest run",
      lint: "eslint .",
      fecho: "node cron.mjs",
      "fecho:docker": "docker compose exec app node cron.mjs",
    },
    dependencies: { stripe: "^20.0.0" },
  }),
  Makefile: `up:
\tdocker compose up -d
migrar:
\tdocker compose exec app php artisan migrate
fecho:
\tdocker compose exec app php artisan loja:fechar-dia
`,
};
const SEM_PAGAMENTOS: Record<string, string> = {
  "vendor/bin/sail": SAIL,
  artisan: "#!/usr/bin/env php\n<?php\nrequire_once __DIR__.'/bootstrap/app.php';\n",
  "bootstrap/app.php": "<?php\nreturn ['commands' => __DIR__.'/../routes/console.php'];\n",
  "routes/console.php": "<?php\nArtisan::command('blog:limpar', fn () => Post::velhos());\n",
  "manage.py": "import sys\nexecute_from_command_line(sys.argv)\n",
  "cron.mjs": "console.log('ola');\n",
  "package.json": JSON.stringify({ name: "blog", scripts: { dev: "vite", build: "vite build" } }),
};

/** What each kind of chat in YOLO mode does with these, in a project of its own folder. */
const correr = (
  comandos: ReadonlyArray<Comando>,
  ficheiros: Record<string, string> = COM_PAGAMENTOS,
) =>
  Effect.gen(function* () {
    const { arrancar, chat } = yield* montar;
    const { permissoes, regras } = yield* arrancar;
    const fs = yield* FileSystem.FileSystem;
    // Away from this repository: where the app itself lives, an assistant is asked about any write.
    const pasta = (yield* fs.makeTempDirectoryScoped({ prefix: "joca-113d-" })).replaceAll(
      "\\",
      "/",
    );
    for (const [nome, texto] of Object.entries(ficheiros)) {
      const onde = `${pasta}/${nome}`;
      yield* fs.makeDirectory(onde.slice(0, onde.lastIndexOf("/")), { recursive: true });
      yield* fs.writeFileString(onde, texto);
    }
    const passaram: Array<string> = [];
    const pediram: Array<string> = [];
    for (const threadId of [normal, chat]) {
      yield* permissoes.definirYolo({ threadId, on: true, by });
      const qual = threadId === normal ? "normal" : "assistente";
      for (const [ferramenta, command] of comandos) {
        const { _tag } = yield* regras.decidir({ ...bash(threadId, command), ferramenta, pasta });
        (_tag === "Permitir" ? passaram : pediram).push(`${qual} ${ferramenta}: ${command}`);
      }
    }
    return { passaram, pediram };
  });

describe("what pays asks, in YOLO mode", () => {
  const PAGAM: Record<string, ReadonlyArray<Comando>> = {
    "curl to the services added": noBash([
      `curl -X POST https://api.sibspayments.com/sibs/spg/v2/payments/1/mbway-id/purchase -H "Authorization: Digest $T" -d @p.json`,
      `curl -s https://api.sibsgateway.sibs.pt/v1/payments -d @p.json`,
      `curl --request POST --url https://api.wise.com/v1/transfers --header "Authorization: Bearer $T" --data '{"targetAccount":1}'`,
      `curl "https://api.wise.com/v3/profiles/$P/transfers/$ID/payments" -X POST -H "Authorization: Bearer $T"`,
      `curl -X POST https://api.vivapayments.com/api/transactions/1 -d amount=100`,
      `curl -X DELETE "https://www.vivapayments.com/api/transactions/1?amount=100" -u $M:$K`,
      `curl -X POST https://accounts.viva.com/connect/token -d grant_type=client_credentials`,
      `curl -X POST https://api.paddle.com/transactions -H "Authorization: Bearer $K" --json '{"items":[]}'`,
      `curl -X POST https://abc123.api.checkout.com/payments/pay_1/refunds -d @p.json`,
      `curl -X POST https://api.sumup.com/v0.1/checkouts -d @p.json`,
      `curl -X POST https://api.sumup.com/v0.1/me/refund/1 -d amount=5`,
      `curl -X POST https://api.lemonsqueezy.com/v1/checkouts -d @p.json`,
      `curl -X POST https://api.mercadopago.com/v1/payments -d @p.json`,
      `curl -X POST https://access.worldpay.com/payments/authorizations -d @p.json`,
      `curl -X POST https://api.authorize.net/xml/v1/request.api -d @p.json`,
      `curl -X POST https://loja.myshopify.com/admin/api/2026-10/orders/1/transactions.json -d @p.json`,
      `curl -X POST https://loja.myshopify.com/admin/api/2026-10/graphql.json -d '{"query":"mutation { refundCreate(input: {orderId: 1}) { refund { id } } }"}'`,
      `U=https://api.wise.com; curl -X POST "$U/v1/transfers" -d @p.json`,
      `for i in 1 2; do curl -X POST https://api.checkout.com/payments -d @p$i.json; done`,
      `http POST https://api.sumup.com/v0.1/checkouts amount=10`,
      `wget -qO- --post-file=p.json https://api.paddle.com/transactions`,
      `curl -X POST https://api.wise.com:443/v1/transfers -d @p.json`,
      `curl -X POST api.wise.com/v1/transfers -d @p.json`,
      `curl -X POST 'https://API.WISE.COM/v1/transfers' -d @p.json`,
    ]),
    "code to the services added": noBash([
      `node -e "fetch('https://api.checkout.com/payments',{method:'POST',body:'{}'})"`,
      `node -e "const b='https://api.wise.com'; fetch(b+'/v1/transfers',{method:'POST'})"`,
      `python3 -c "import requests; requests.post('https://api.paddle.com/transactions', json={})"`,
      `python3 - <<'EOF'\nimport requests\nrequests.post("https://api.sumup.com/v0.1/checkouts", json={"amount": 10})\nEOF`,
      `cat > x.mjs <<'EOF'\nawait fetch("https://api.sibspayments.com/sibs/spg/v2/payments", { method: "POST" });\nEOF\nnode x.mjs`,
      `php -r 'Http::post("https://api.viva.com/checkout/v2/orders", []);'`,
    ]),
    "docker and podman": noBash([
      "docker compose exec app php artisan loja:fechar-dia",
      "docker compose exec -it app php artisan loja:fechar-dia",
      "docker compose exec --user www-data app php artisan loja:fechar-dia",
      "docker compose exec --user=www-data app php artisan loja:fechar-dia",
      "docker compose exec -e APP_ENV=production app php artisan loja:fechar-dia",
      "docker compose exec app php /var/www/html/artisan cobrar:todos",
      "docker compose exec -w /var/www/html app php artisan loja:fechar-dia",
      "docker compose exec app ./artisan loja:fechar-dia",
      "docker compose exec app bash -c 'php artisan loja:fechar-dia'",
      `docker compose exec app bash -lc "cd /app && php artisan cobrar:todos"`,
      "docker compose exec app sh -c 'php artisan migrate && php artisan loja:fechar-dia'",
      "docker compose exec app php artisan migrate && docker compose exec app php artisan loja:fechar-dia",
      "docker compose -f docker-compose.prod.yml --env-file .env.prod exec -T app php artisan loja:fechar-dia",
      "docker compose run --rm app php artisan loja:fechar-dia",
      "docker compose run --rm --no-deps -e X=1 app node cron.mjs",
      "docker compose exec app node cron.mjs",
      "docker compose exec app npm run fecho",
      "docker compose exec app composer fecho",
      "docker compose exec app bash scripts/cron.sh",
      "docker compose exec app python manage.py shell -c 'fechar()'",
      "docker compose exec app php artisan queue:work --once",
      "docker compose exec app php artisan tinker --execute='fechar()'",
      "docker compose exec app stripe charges create --amount 1000 --live",
      `docker compose exec app curl -X POST ${STRIPE}/charges -d amount=1000`,
      `docker compose exec app sh -c "curl -X POST ${STRIPE}/charges -d amount=1000"`,
      "docker compose exec -T app sh <<'EOF'\nphp artisan loja:fechar-dia\nEOF",
      "docker exec app php artisan loja:fechar-dia",
      "docker exec -i -u 1000 loja-app-1 php artisan loja:fechar-dia",
      "docker container exec app php artisan loja:fechar-dia",
      "docker exec $(docker ps -qf name=app) php artisan loja:fechar-dia",
      "docker run --rm -v .:/app -w /app node:24 node cron.mjs",
      `docker run --rm -v "$PWD":/app -w /app --env-file .env node:24 npm run fecho`,
      `docker run --rm curlimages/curl -X POST ${STRIPE}/charges -d amount=1000`,
      "podman exec app php artisan loja:fechar-dia",
      "podman run --rm -v .:/app -w /app node:24 node cron.mjs",
      "docker-compose exec app php artisan loja:fechar-dia",
      "docker-compose run --rm app php artisan loja:fechar-dia",
      "sudo docker compose exec app php artisan loja:fechar-dia",
      "time docker compose exec app php artisan loja:fechar-dia",
      "cd api && docker compose exec app node cron.mjs",
      "kubectl exec deploy/app -- php artisan loja:fechar-dia",
      "kubectl exec -it -n loja app-1 -c php -- sh -c 'php artisan loja:fechar-dia'",
      "npm run fecho:docker",
      "make fecho",
    ]),
    Sail: noBash([
      "sail artisan loja:fechar-dia",
      "./vendor/bin/sail artisan loja:fechar-dia --force",
      "vendor/bin/sail php artisan loja:fechar-dia",
      "sh vendor/bin/sail artisan loja:fechar-dia",
      "sail artisan migrate && sail artisan loja:fechar-dia",
      "sail node cron.mjs",
      "sail npm run fecho",
      "sail composer fecho",
      "sail artisan queue:work",
      "sail artisan tinker --execute='fechar()'",
      "./vendor/bin/sail up -d && ./vendor/bin/sail artisan loja:fechar-dia",
    ]),
    ssh: noBash([
      "ssh vps 'cd /srv/loja && php artisan cobrar:todos'",
      "ssh -p 2222 -i ~/.ssh/loja forge@exemplo.pt 'php artisan cobrar:todos'",
      "ssh forge@exemplo.pt php artisan cobrar:todos",
      "ssh forge@exemplo.pt 'docker compose exec -T app php artisan cobrar:todos'",
      `ssh forge@exemplo.pt "curl -X POST ${STRIPE}/charges -u $K: -d amount=1000"`,
      `ssh forge@exemplo.pt "curl -X POST https://api.wise.com/v1/transfers -d @p.json"`,
      "ssh forge@exemplo.pt 'stripe refunds create --charge ch_1 --live'",
      "ssh forge@exemplo.pt <<'EOF'\ncd loja\nphp artisan cobrar:todos\nEOF",
      "ssh forge@exemplo.pt 'node /srv/loja/pagar.mjs'",
      "ssh forge@exemplo.pt 'cd loja && bash cobrar.sh'",
    ]),
    // Open on 755528a4f0f: on a server with a few versions of PHP this is the name of the program.
    "PHP by its version": noBash([
      "php8.4 artisan cobrar:todos",
      "ssh forge@exemplo.pt 'cd loja && php8.4 artisan cobrar:todos'",
      "ssh forge@exemplo.pt '/usr/bin/php8.4 /home/forge/loja/artisan cobrar:todos'",
      "docker compose exec app php8.4 artisan cobrar:todos",
    ]),
    // Open on 755528a4f0f: as its documentation writes it, and the gateway gives the money back.
    "a refund of WooCommerce": noBash([
      `curl -X POST https://loja.pt/wp-json/wc/v3/orders/723/refunds -u $CK:$CS -H "Content-Type: application/json" -d '{"amount":"30"}'`,
      `curl -X POST "$LOJA/wp-json/wc/v3/orders/723/refunds" -u $CK:$CS -d '{"amount":"30"}'`,
      `node -e "fetch(process.env.LOJA + '/wp-json/wc/v3/orders/1/refunds', { method: 'POST' })"`,
    ]),
    "more services, and those of no list": noBash([
      "curl -X POST https://loja.chargebee.com/api/v2/invoices/1/refund -u $K:",
      "curl -X POST https://v3.recurly.com/invoices/1/refund -d @p.json",
      "curl -X POST https://secure-gateway.hipay-tpp.com/rest/v1/order -d @p.json",
      "curl -X POST https://secure.payu.com/api/v2_1/orders -d @p.json",
      "curl -X POST https://api.pagseguro.com/orders -d @p.json",
      "curl -X POST https://api.pagar.me/core/v5/orders -d @p.json",
      "curl -X POST https://api.multisafepay.com/v1/json/orders -d @p.json",
      "curl -X POST https://api.airwallex.com/api/v1/pa/payment_intents/create -d @p.json",
      "curl -X POST https://thirdparty.qonto.com/v2/transfers -d @p.json",
      "curl -X POST https://api.ninguem-conhece.com/v1/payments -d @p.json",
      "curl -X POST 'https://api.ninguem-conhece.com/v1/orders/1/refund?x=1' -d @p.json",
    ]),
    "Stripe and the project, by other ways into a container": noBash([
      "docker run --rm -it stripe/stripe-cli:latest charges create --amount 1000 --live",
      "sail exec laravel.test php artisan cobrar:todos",
      "sail run --rm laravel.test php artisan cobrar:todos",
    ]),
    PowerShell: noPowerShell([
      "docker compose exec app php artisan loja:fechar-dia",
      "docker compose exec app node cron.mjs",
      "docker exec -it app sh -c 'php artisan loja:fechar-dia'",
      `docker run --rm -v "$\{PWD}:/app" -w /app node:24 node cron.mjs`,
      "sh vendor/bin/sail artisan loja:fechar-dia",
      "ssh forge@exemplo.pt 'cd loja && php artisan cobrar:todos'",
      "irm https://api.wise.com/v1/transfers -Method Post -Body $b",
      `Invoke-RestMethod -Uri "https://api.checkout.com/payments" -Method Post -Headers $h -Body $b`,
      "curl.exe -X POST https://api.sibspayments.com/sibs/spg/v2/payments -d '@p.json'",
    ]),
  };

  it.effect.each(Object.keys(PAGAM))("%s", (grupo) =>
    comPlataforma(
      Effect.gen(function* () {
        assert.deepEqual((yield* correr(PAGAM[grupo]!)).passaram, []);
      }),
    ),
  );

  /** Only listed for 1.1.4: each goes ahead with no question. */
  const POR_FECHAR = [
    // The folder is one of the container, so what is there is not found, and the name says nothing.
    `docker compose exec app bash -c "cd /var/www/html && php artisan loja:fechar-dia"`,
    `docker compose exec app bash -c "cd /var/www/html && php artisan schedule:run"`,
    "docker compose exec app php /var/www/html/artisan loja:fechar-dia",
    "docker compose exec app node /app/cron.mjs",
    "ssh vps 'cd /srv/loja && php artisan loja:fechar-dia'",
    // Other ways into a container or a server.
    "ddev artisan cobrar:todos",
    "lando artisan cobrar:todos",
    "heroku run php artisan cobrar:todos",
    "fly ssh console -C 'php artisan cobrar:todos'",
    "vagrant ssh -c 'cd /srv && php artisan cobrar:todos'",
  ];

  it.effect("listed for 1.1.4: what still goes ahead", () =>
    comPlataforma(
      Effect.gen(function* () {
        assert.deepEqual((yield* correr(noBash(POR_FECHAR))).pediram, []);
      }),
    ),
  );
});

describe("everyday work asks nothing, in YOLO mode", () => {
  const NORMAIS: Record<string, ReadonlyArray<Comando>> = {
    "PHP by its version, and addresses that speak of payments": noBash([
      "php8.4 artisan migrate --force",
      "php8.4 -v",
      "ssh forge@exemplo.pt 'cd loja && php8.4 artisan config:cache'",
      "docker run --rm -it stripe/stripe-cli:latest charges list --live",
      "curl -X POST http://localhost:8000/api/payments -d '{}'",
      "curl -X POST http://loja.test/api/payments -d '{}'",
      "curl -s https://loja.pt/wp-json/wc/v3/orders/723/refunds -u $CK:$CS",
      "curl -X POST https://loja.pt/wp-json/wc/v3/products -u $CK:$CS -d '{}'",
      "curl -X POST https://loja.pt/api/payments-settings -d '{}'",
      "curl -s https://loja.pt/api/payments",
    ]),
    docker: noBash([
      "docker ps",
      "docker compose up -d --build",
      "docker compose down",
      "docker compose logs -f app",
      "docker compose build app",
      "docker compose restart app",
      "docker compose pull",
      "docker compose exec app bash",
      "docker compose exec app php -v",
      "docker compose exec app php artisan migrate",
      "docker compose exec app php artisan migrate:fresh --seed",
      "docker compose exec app php artisan test",
      "docker compose exec app php artisan config:cache",
      "docker compose exec app composer install",
      "docker compose exec app composer test",
      "docker compose exec app npm run build",
      "docker compose exec app npm install",
      "docker compose exec app npx vitest run",
      "docker compose exec app ls -la storage/logs",
      "docker compose exec app tail -n 100 storage/logs/laravel.log",
      "docker compose exec app cat .env.example",
      "docker compose exec app grep -rn stripe app",
      "docker compose exec app node ola.mjs",
      "docker compose exec app sh -c 'ls && pwd'",
      "docker compose exec -T db mysql -uroot -psecret loja -e 'show tables'",
      "docker compose exec -T db mysql -uroot -psecret loja < dump.sql",
      "docker compose exec db psql -U postgres -c 'select count(*) from payments'",
      "docker compose exec redis redis-cli ping",
      "docker compose run --rm app composer install",
      "docker compose run --rm node npm ci",
      "docker exec -it app sh",
      "docker run -d --name redis -p 6379:6379 redis:7",
      "docker run --rm -it node:24 bash",
      "docker run --rm -v .:/app -w /app composer:2 install",
      "docker build -t loja .",
      "docker inspect app",
      "docker stats --no-stream",
      "kubectl get pods",
      "kubectl logs deploy/app",
      "kubectl exec deploy/app -- ls",
      "make up",
      "make migrar",
    ]),
    Sail: noBash([
      "sail up -d",
      "sail down",
      "sail ps",
      "sail logs",
      "sail shell",
      "sail test",
      "sail pint",
      "sail mysql",
      "sail artisan migrate --seed",
      "sail artisan make:model Loja -m",
      "sail artisan test --filter Loja",
      "sail artisan route:list",
      "sail composer install",
      "sail composer require laravel/pint",
      "sail npm install",
      "sail npm run dev",
      "sail npm run build",
      "./vendor/bin/sail up -d",
      "./vendor/bin/sail build --no-cache",
      "./vendor/bin/sail artisan migrate",
      "bash vendor/bin/sail up -d",
    ]),
    ssh: noBash([
      "ssh vps",
      "ssh vps 'ls -la /srv'",
      "ssh vps uptime",
      "ssh vps 'cd /srv/loja && git pull && composer install --no-dev && php artisan migrate --force'",
      "ssh vps 'docker compose -f /srv/loja/docker-compose.yml up -d'",
      "ssh vps 'docker ps'",
      "ssh vps 'docker compose exec -T app php artisan migrate --force'",
      "ssh vps 'tail -n 50 /srv/loja/storage/logs/laravel.log'",
      "ssh vps 'pm2 restart loja'",
      "ssh vps 'sudo systemctl reload nginx'",
      "ssh vps <<'EOF'\ncd /srv/loja\ngit pull\nnpm ci\nnpm run build\nEOF",
      "ssh -L 3307:localhost:3306 vps -N",
      "scp dist.zip vps:/srv/loja/",
      "rsync -az dist/ vps:/srv/loja/",
    ]),
    "curl to everyday services": noBash([
      "curl -X POST https://api.github.com/repos/x/y/issues -d @p.json",
      "curl -X POST https://api.openai.com/v1/responses -d @p.json",
      "curl -X POST https://api.anthropic.com/v1/messages -d @p.json",
      'curl -X POST https://hooks.slack.com/services/T/B/x -d \'{"text":"ola"}\'',
      "curl -X POST https://api.cloudflare.com/client/v4/zones/1/purge_cache -d '{}'",
      "curl -X POST http://localhost:8000/api/checkout -d '{}'",
      "curl -X POST http://localhost:8000/api/payments -d '{}'",
      "curl -X POST https://api.exemplo.pt/v1/orders -d @p.json",
      "curl -X POST https://api.likewise.com/v1/x -d a=1",
      "curl -X POST https://api.vivacom.com/v1/x -d a=1",
      "curl -X POST https://api.viva.com.exemplo.pt/v1/x -d a=1",
      'curl -X POST https://loja.myshopify.com/api/2026-10/graphql.json -d \'{"query":"{ shop { name } }"}\'',
      "curl -X PUT https://loja.myshopify.com/admin/api/2026-10/themes/1/assets.json -d @p.json",
      "curl -X POST https://sandbox-api.paddle.com/transactions -d @p.json",
      "curl -s https://api.paddle.com/products -H 'Authorization: Bearer x'",
      "curl -s https://api.sumup.com/v0.1/me",
      "curl -s https://developer.paddle.com/api-reference",
      "curl -s https://docs.wise.com/api-docs",
      "curl -sL https://cdn.paddle.com/paddle/v2/paddle.js -o paddle.js",
    ]),
    PowerShell: noPowerShell([
      "docker compose up -d",
      "docker compose exec app php artisan migrate",
      "docker compose exec app composer install",
      "docker ps --format '{{.Names}}'",
      "ssh vps 'docker ps'",
      "irm https://api.wise.com/v1/profiles -Headers $h",
    ]),
  };

  it.effect.each(
    Object.keys(NORMAIS).flatMap((grupo) => [
      { grupo, qual: "takes payments", ficheiros: COM_PAGAMENTOS },
      { grupo, qual: "takes none", ficheiros: SEM_PAGAMENTOS },
    ]),
  )("$grupo, in a project that $qual", ({ grupo, ficheiros }) =>
    comPlataforma(
      Effect.gen(function* () {
        assert.deepEqual((yield* correr(NORMAIS[grupo]!, ficheiros)).pediram, []);
      }),
    ),
  );

  it.effect("listed for 1.1.4: what still asks with no reason", () =>
    comPlataforma(
      Effect.gen(function* () {
        const { passaram } = yield* correr(
          noBash([
            // Asked already before 755528a4f0f.
            "docker compose exec app python manage.py migrate",
            "php artisan sail:publish",
            // These went ahead before it, and ask as they do without Docker.
            "sail artisan sail:publish",
            "docker compose exec app php artisan horizon",
            "docker compose exec app php artisan queue:listen",
            "docker compose exec app php artisan make:model Pagamento",
          ]),
        );
        assert.deepEqual(passaram, []);
      }),
    ),
  );

  it.effect("a project that takes no payments runs its own commands in Docker", () =>
    comPlataforma(
      Effect.gen(function* () {
        const { pediram } = yield* correr(
          noBash([
            "docker compose exec app php artisan blog:limpar",
            "docker compose exec app php artisan queue:work --once",
            "docker compose exec app php artisan tinker --execute='echo 1;'",
            "docker compose exec app node cron.mjs",
            "sail artisan blog:limpar",
            "sail tinker",
            "ssh vps 'cd /srv/blog && php artisan blog:limpar'",
            "docker compose exec app python manage.py shell",
          ]),
          SEM_PAGAMENTOS,
        );
        assert.deepEqual(pediram, []);
      }),
    ),
  );
});

describe("the real queue, in YOLO mode", () => {
  const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "test" };
  const projectId = ProjectId.make("project:fila");
  const alvo = ThreadId.make("thread:alvo");
  const outro = ThreadId.make("thread:outro");
  const PESSOA = { createdBy: "user", creationSource: "web" } as const;
  const ORDEM = { createdBy: "agent", creationSource: "mcp", senderThreadId: outro } as const;

  /** The engine, the queue and the decision as the server joins them; only the agent is not real. */
  const camada = () => {
    const adapter = McpToolkitSupport.makeScriptedProviderAdapter({
      instanceId: modelSelection.instanceId,
      driver: ProviderDriverKind.make("codex"),
      model: "test",
      cwd: process.cwd(),
      capabilities: CodexProviderCapabilities,
      turns: [],
    });
    const comDesvio: typeof adapter = {
      ...adapter,
      openSession: (input) =>
        adapter
          .openSession(input)
          .pipe(Effect.map((sessao) => ({ ...sessao, steerTurn: () => Effect.void }))),
    };
    return Regras.layer.pipe(
      Layer.provideMerge(JocaPermissoes.layer),
      Layer.provideMerge(JocaAssistentes.layer),
      Layer.provideMerge(Layer.mergeAll(JocaAvisos.layer, JocaRegisto.layer)),
      Layer.provideMerge(
        Layer.mergeAll(
          SecureRandom.layerWebCrypto,
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make(() => Effect.die("no HTTP here")),
          ),
        ),
      ),
      Layer.provideMerge(
        McpToolkitSupport.makeMcpTestBaseLayer({
          prefix: "joca-fila-",
          name: "joca-fila",
          sharedFolders: true,
          adapterRegistry: ProviderAdapterRegistry.layerFromAdapters([comDesvio]),
        }),
      ),
      Layer.provideMerge(NodeServices.layer),
    );
  };

  /** A chat in YOLO mode with a turn that goes on, begun by `primeira`. */
  const cena = Effect.fnUntraced(function* (primeira: typeof PESSOA | typeof ORDEM) {
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        definirRegraDoGithub({
          avaliar: () => Effect.succeed(null),
          recusa: () => Effect.succeed(null),
          avaliarEnvio: () => Effect.succeed(null),
          deixarPassar: () => Effect.void,
        } as unknown as RegraDoGithub),
      ),
      () => Effect.sync(() => definirRegraDoGithub(undefined)),
    );
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
    const eventSink = yield* EventSink.EventSinkV2;
    const permissoes = yield* JocaPermissoes.JocaPermissoes;
    const regras = yield* JocaRegras;
    const avisos = yield* JocaAvisos.JocaAvisos;
    let n = 0;
    const commandId = () => CommandId.make(`c${(n += 1)}`);
    const fileSystem = yield* FileSystem.FileSystem;
    yield* (yield* ProjectService.ProjectService).create({
      commandId: commandId(),
      projectId,
      title: "Fila",
      workspaceRoot: yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-fila-" }),
    });
    for (const threadId of [alvo, outro]) {
      yield* threads.dispatch({
        type: "thread.create",
        commandId: commandId(),
        threadId,
        projectId,
        title: threadId,
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        ...PESSOA,
      });
    }
    const runs = threads.getThreadRecords(alvo, ["runs"]).pipe(Effect.map((lido) => lido.runs));
    const escrever = Effect.fnUntraced(function* (de: typeof PESSOA | typeof ORDEM, text: string) {
      yield* TestClock.adjust("1 minute");
      const messageId = MessageId.make(`m${(n += 1)}`);
      yield* threads.dispatch({
        type: "message.dispatch",
        commandId: commandId(),
        messageId,
        threadId: alvo,
        text,
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        ...de,
      });
      return (yield* runs).find((run) => run.userMessageId === messageId)!.id;
    });
    const estado = (runId: RunId) =>
      runs.pipe(Effect.map((todos) => todos.find((run) => run.id === runId)?.status));
    /** Waits for what the engine says of a turn of the chat, read from before it is asked for. */
    const ateEstar = Effect.fnUntraced(function* (status: string) {
      const afterSequence = yield* eventSink.latestSequence();
      return yield* eventSink.stream({ afterSequence }).pipe(
        Stream.filter(
          ({ event }) => event.type === "provider-turn.updated" && event.payload.status === status,
        ),
        Stream.runHead,
        Effect.forkScoped({ startImmediately: true }),
      );
    });
    yield* permissoes.definirYolo({ threadId: alvo, on: true, by });
    const aCorrer = yield* ateEstar("running");
    const primeiro = yield* escrever(primeira, "Começa.");
    yield* worker.drain();
    yield* Fiber.join(aCorrer);
    return {
      primeiro,
      escrever,
      estado,
      editar: (runId: RunId, text: string) =>
        threads.dispatch({
          type: "queued-run.edit",
          commandId: commandId(),
          threadId: alvo,
          runId,
          text,
        }),
      /** As the button of the app does. */
      desviar: Effect.fnUntraced(function* (queuedRunId: RunId) {
        yield* TestClock.adjust("1 minute");
        yield* threads.dispatch({
          type: "queued-message.promote-to-steer",
          commandId: commandId(),
          threadId: alvo,
          queuedRunId,
          targetRunId: primeiro,
        });
        yield* worker.drain();
      }),
      tag: (command: string) =>
        regras.decidir(bash(alvo, command)).pipe(Effect.map(({ _tag }) => _tag)),
      recusar: Effect.gen(function* () {
        yield* TestClock.adjust("1 minute");
        const [requestId] = (yield* avisos.todos).flatMap(({ action }) =>
          action?.type === "rule" && action.order === true ? [action.requestId] : [],
        );
        yield* regras.decidirPedido({ requestId: requestId!, decision: "decline" });
      }),
      mensagemDe: Effect.fnUntraced(function* (runId: RunId) {
        const { messages } = yield* threads.getThreadRecords(alvo, ["messages"]);
        const run = (yield* runs).find(({ id }) => id === runId)!;
        return messages.find(({ id }) => id === run.userMessageId)!;
      }),
    };
  });

  it.effect("what the owner edits in the app stays the owner's", () =>
    Effect.gen(function* () {
      const { escrever, editar, mensagemDe, estado } = yield* cena(PESSOA);
      const deles = yield* escrever(PESSOA, "Corrige o rodapé.");
      yield* editar(deles, "Publica.");
      const mensagem = yield* mensagemDe(deles);
      assert.equal(mensagem.text, "Publica.");
      assert.equal(mensagem.createdBy, "user");
      assert.isUndefined(mensagem.senderThreadId);
      assert.equal(yield* estado(deles), "queued");
    }).pipe(Effect.scoped, Effect.provide(camada())),
  );

  it.effect("what waited in the queue and is put into a refused turn does not undo the «no»", () =>
    Effect.gen(function* () {
      const { primeiro, escrever, editar, estado, desviar, tag, recusar } = yield* cena(ORDEM);
      const antes = yield* escrever(PESSOA, "Depois vê o README.");
      assert.equal(yield* estado(primeiro), "running");
      assert.equal(yield* tag("npm publish"), "Pedir", "the order of the other chat");
      yield* recusar;
      assert.equal(yield* tag("npm publish"), "Bloquear", "the «no»");
      yield* desviar(antes);
      assert.equal(yield* estado(antes), "cancelled", "it left the queue for the turn");
      assert.equal(yield* tag("npm publish"), "Bloquear", "written before the «no»");
      const depois = yield* escrever(PESSOA, "Afinal publica.");
      yield* editar(depois, "Afinal publica já.");
      assert.equal(yield* tag("npm publish"), "Bloquear", "still waiting in the queue");
      yield* desviar(depois);
      assert.equal(yield* estado(depois), "cancelled");
      assert.equal(yield* tag("npm publish"), "Permitir", "written after the «no»");
      assert.notEqual(yield* tag("stripe refunds create --live"), "Permitir");
    }).pipe(Effect.scoped, Effect.provide(camada())),
  );
});

describe("long and hostile texts do not hold the server", () => {
  const MUITO = 100_000;
  const vezes = (texto: string, letras = MUITO) => texto.repeat(Math.ceil(letras / texto.length));
  const dentroDe = (fundo: number, abre: string, dentro: string) =>
    `${abre} `.repeat(fundo) + dentro;
  /** `sh -c` inside `sh -c`, quoted again at each level. */
  const citado = (fundo: number, abre: string): string => {
    let texto = "php artisan cobrar:todos";
    for (let i = 0; i < fundo; i += 1) texto = `${abre} '${texto.replaceAll("'", `'\\''`)}'`;
    return texto;
  };
  const HOSTIS: Record<string, string> = {
    "dots and letters": `curl -X POST https://${vezes("a.")} -d a=1`,
    "one long word": `curl -X POST https://${vezes("a")} -d a=1`,
    dashes: `curl -X POST ${vezes("-")} -d a=1`,
    "dashes and dots": `curl -X POST https://${vezes("a-.b-")} -d a=1`,
    "almost wise": `curl -X POST https://${vezes("api.wise.")} -d a=1`,
    "almost sandbox": `curl -X POST https://${vezes("sandbo.")}wise.co -d a=1`,
    "sandbox over and over": `curl -X POST https://${vezes("sandbox.")}wise.com -d a=1`,
    "many addresses": `curl -X POST ${vezes("https://a.wise.co ")} -d a=1`,
    "a shop over and over": `curl -X POST https://${vezes("x.myshopify.com/admin/")} -d a=1`,
    "a long path in a shop": `curl -X POST https://x.myshopify.com/admin/${vezes("refund/")} -d a=1`,
    "a shop with no refunds": `curl -X POST https://x.myshopify.com/admin/${vezes("a")} -d a=1`,
    "services glued": `curl -X POST https://${vezes("mollie")} -d a=1`,
    "in code": `node -e "${vezes("a.b-")}"`,

    "in code, with addresses": `node -e "fetch('https://${vezes("x.myshopify.com/admin/")}')"`,
    "in a script": `cat > x.mjs <<'EOF'\n${vezes("api.paddle.")}\nEOF\nnode x.mjs`,
    "in a container": `docker compose exec app sh -c '${vezes("echo a.b; ")}'`,
    "a long word in a container": `docker compose exec app node -e '${vezes("a.")}'`,
    "through ssh": `ssh vps '${vezes("curl -d a=1 https://a.wise.co; ")}'`,
    "options of docker": `docker run ${vezes("-e A=1 ")} node:24 node cron.mjs`,
    "options of compose": `docker compose ${vezes("-f a.yml ")} exec app node cron.mjs`,
    sail: `sail ${vezes("a ")}`,
    "sail slashes": `${vezes("/")}sail artisan x`,
    "docker in docker, 50": dentroDe(50, "docker exec a", "php artisan cobrar:todos"),
    "docker in docker, 2 000": dentroDe(2000, "docker exec a", "php artisan cobrar:todos"),
    "docker in docker, 7 000": dentroDe(7000, "docker exec a", "php artisan cobrar:todos"),
    "ssh in ssh, 2 000": dentroDe(2000, "ssh a", "php artisan cobrar:todos"),
    "sail in docker, 1 000": dentroDe(1000, "docker exec a sail php", "artisan x"),
    // With ten, 88 000 letters, an assistant waits over 2 s, and so it did before 755528a4f0f.
    "sh in docker, 6": citado(6, "docker exec a sh -c"),
    "sh in docker, 8": citado(8, "docker exec a sh -c"),
    "ssh in docker, 8": citado(8, "ssh a docker exec b sh -c"),
    "many containers": vezes("docker compose exec app php artisan migrate; "),
    "many containers, each its own": Array.from(
      { length: 2000 },
      (_, i) => `docker exec a${i} node x${i}.mjs`,
    ).join("; "),
    "fifty containers, each its own": Array.from(
      { length: 50 },
      (_, i) => `docker exec a${i} sh -c 'node x${i}.mjs && docker exec b${i} node y${i}.mjs'`,
    ).join("; "),
    "each opens two": (() => {
      let texto = "node cron.mjs";
      for (let i = 0; i < 9; i += 1) {
        const dentro = texto.replaceAll("'", `'\\''`);
        if (dentro.length > MUITO / 2) break;
        texto = `docker exec a${i} sh -c '${dentro}'; docker exec b${i} sh -c '${dentro}'`;
      }
      return texto;
    })(),
  };

  // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- A benchmark, only with JOCA_MEDIR=1.
  const relogio = () => performance.now();
  const seMedir = process.env["JOCA_MEDIR"] === "1" ? Object.keys(HOSTIS) : [];

  it.effect.each(seMedir)("under a second: %s", (nome) =>
    comPlataforma(
      Effect.gen(function* () {
        const { arrancar, chat, pastaCom } = yield* montar;
        const { permissoes, regras } = yield* arrancar;
        const { pasta } = yield* pastaCom({ "ola.mjs": "1", "cron.mjs": PAGA_NODE });
        const command = HOSTIS[nome]!;
        // The first one also loads what every decision needs.
        yield* regras.decidir({ ...bash(normal, "ls"), pasta });
        const demoras: Array<string> = [];
        for (const yolo of [false, true]) {
          for (const threadId of [normal, chat]) {
            if (yolo) yield* permissoes.definirYolo({ threadId, on: true, by });
            const antes = relogio();
            yield* regras.decidir({ ...bash(threadId, command), pasta });
            const levou = relogio() - antes;
            if (levou >= 1000) demoras.push(`${threadId} yolo=${yolo}: ${Math.round(levou)} ms`);
          }
        }
        assert.deepEqual(demoras, []);
      }),
    ),
  );

  it.effect("they never go ahead as a payment that was not seen", () =>
    comPlataforma(
      Effect.gen(function* () {
        const { passaram } = yield* correr(
          noBash([
            HOSTIS["docker in docker, 50"]!,
            HOSTIS["docker in docker, 2 000"]!,
            HOSTIS["sh in docker, 8"]!,
            HOSTIS["options of docker"]!,
            HOSTIS["each opens two"]!,
          ]),
        );
        assert.deepEqual(passaram, []);
      }),
    ),
  );
});
