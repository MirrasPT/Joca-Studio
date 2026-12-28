/**
 * Third independent review of 1.1.3, over the three corrections of the second one. A red test is a
 * hole that keeps the version from going out; the ones marked `fails` are only listed for 1.1.4.
 */
import { assert, describe, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { comFioDeTeste } from "../assistentes/testkit.ts";
import { bash, by, comPlataforma, DEV, loja, montar, normal } from "./testkit.ts";

const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const PESSOA = { createdBy: "user", creationSource: "web" } as const;
const ACOES = ["npm publish", `rm -rf ${DEV}/velha`, "git push origin main"];

describe("a «no» to an order, over the turns the server keeps", () => {
  /** An order of another chat, refused by the owner, in each kind of chat in YOLO mode. */
  const cena = Effect.fnUntraced(function* (antes: "nada" | "desvio" = "nada") {
    const { base, arrancar, chat } = yield* montar;
    const sql = Context.get(base, SqlClient.SqlClient);
    const fio = (nome: string, extra: object = {}) =>
      comFioDeTeste({ threadId: ThreadId.make(nome), projectId: loja, ...extra } as never).pipe(
        Effect.provide(base),
      );
    const vendas = yield* fio("thread:vendas");
    let servidor = yield* arrancar;
    const reiniciar = Effect.gen(function* () {
      servidor = yield* arrancar;
    });
    let n = 0;
    const mensagem = Effect.fnUntraced(function* (
      threadId: ThreadId,
      turno: string,
      corpo: object,
      id = `m${(n += 1)}`,
    ) {
      yield* TestClock.adjust("1 minute");
      const quando = DateTime.formatIso(yield* DateTime.now);
      yield* sql`
        INSERT INTO orchestration_v2_projection_messages
          (message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json)
        VALUES (${id}, ${threadId}, ${turno}, 'user', 0, ${quando}, ${quando},
          ${yield* encode({ id, createdBy: "agent", creationSource: "mcp", ...corpo })})
      `;
      return { id, quando };
    });
    const turno = Effect.fnUntraced(function* (
      threadId: ThreadId,
      corpo: object,
      {
        corrida = {},
        id,
        estado = "running",
      }: { corrida?: object; id?: string; estado?: string } = {},
    ) {
      const run = `r${(n += 1)}`;
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed'
        WHERE thread_id = ${threadId} AND status = 'running' AND ${estado} = 'running'`;
      const dela = yield* mensagem(threadId, run, corpo, id);
      yield* sql`
        INSERT INTO orchestration_v2_projection_runs
          (run_id, thread_id, ordinal, provider, status, requested_at, payload_json)
        VALUES (${run}, ${threadId}, ${n}, 'codex', ${estado}, ${dela.quando},
          ${yield* encode({ userMessageId: dela.id, ...corrida })})
      `;
      return run;
    });
    const tag = (threadId: ThreadId, command: string) =>
      servidor.regras.decidir(bash(threadId, command)).pipe(Effect.map(({ _tag }) => _tag));
    const tags = (threadId: ThreadId) => Effect.forEach(ACOES, (um) => tag(threadId, um));
    // The notification of a card is closed above `decidirPedido`, so those answered are told apart here.
    const respondidos = new Set<string>();
    const responder = Effect.fnUntraced(function* (decision: "approve" | "decline") {
      yield* TestClock.adjust("1 minute");
      const abertos = (yield* servidor.avisos.todos).flatMap((aviso) =>
        aviso.action?.type === "rule" &&
        aviso.action.order === true &&
        !respondidos.has(aviso.action.requestId)
          ? [aviso.action.requestId]
          : [],
      );
      assert.lengthOf(abertos, 1, "one card for each order");
      respondidos.add(abertos[0]!);
      yield* servidor.regras.decidirPedido({ requestId: abertos[0]!, decision });
    });
    for (const threadId of [normal, chat]) {
      yield* servidor.permissoes.definirYolo({ threadId, on: true, by });
    }
    const ordem = { senderThreadId: vendas, text: "Publica e apaga." };
    /** The order comes in, asks once, and the owner says no. */
    const recusar = Effect.fnUntraced(function* (threadId: ThreadId) {
      const run = yield* turno(threadId, ordem);
      if (antes === "desvio") yield* mensagem(threadId, run, { ...PESSOA, text: "Como vai?" });
      assert.deepEqual(yield* tags(threadId), ["Pedir", "Pedir", "Pedir"], "the card");
      yield* responder("decline");
      assert.deepEqual(yield* tags(threadId), ["Bloquear", "Bloquear", "Bloquear"], "the «no»");
      return run;
    });
    return {
      sql,
      chat,
      vendas,
      fio,
      mensagem,
      turno,
      tag,
      tags,
      responder,
      recusar,
      reiniciar,
      ordem,
    };
  });
  const NADA = ["Bloquear", "Bloquear", "Bloquear"];
  const TUDO = ["Permitir", "Permitir", "Permitir"];

  it.effect.each(["nada", "desvio"] as const)(
    "it holds through «continue», the queue, a restart and the usage limit (before it: %s)",
    (antes) =>
      comPlataforma(
        Effect.gen(function* () {
          const { chat, turno, tags, tag, recusar, reiniciar } = yield* cena(antes);
          for (const threadId of [normal, chat]) {
            let ultimo = yield* recusar(threadId);
            // It may still look, and a payment does not get around it.
            assert.equal(yield* tag(threadId, "cat README.md"), "Permitir");
            assert.notEqual(yield* tag(threadId, "stripe refunds create --live"), "Permitir");
            for (const [nome, corrida, id, corpo] of [
              ["«continue»", "manualContinuationOfRunId", undefined, PESSOA],
              ["restart", "restartContinuationOfRunId", "message:restart-continuation:", {}],
              ["limit", "usageLimitContinuationOfRunId", "limit-resume:", {}],
              ["«continue» again", "manualContinuationOfRunId", undefined, PESSOA],
            ] as const) {
              ultimo = yield* turno(
                threadId,
                { createdBy: "system", creationSource: "server", text: "Continua", ...corpo },
                {
                  corrida: { [corrida]: ultimo },
                  ...(id === undefined ? {} : { id: `${id}${threadId}` }),
                },
              );
              assert.deepEqual(yield* tags(threadId), NADA, `${threadId}: ${nome}`);
              yield* reiniciar;
              assert.deepEqual(yield* tags(threadId), NADA, `${threadId}: ${nome}, server again`);
            }
            // What the app tells the chat of the «no» begins a turn as well.
            yield* turno(
              threadId,
              { createdBy: "system", creationSource: "server" },
              { id: `joca-reg:${threadId}` },
            );
            assert.deepEqual(yield* tags(threadId), NADA, `${threadId}: told of it`);
          }
        }),
      ),
  );

  it.effect("what the person writes after it counts again, in that turn or in a new one", () =>
    comPlataforma(
      Effect.gen(function* () {
        const { chat, turno, mensagem, tags, recusar } = yield* cena();
        for (const threadId of [normal, chat]) {
          const run = yield* recusar(threadId);
          yield* mensagem(threadId, run, { ...PESSOA, text: "Afinal publica." });
          assert.deepEqual(yield* tags(threadId), TUDO, `${threadId}: in the turn`);
          yield* recusar(threadId);
          yield* turno(threadId, { ...PESSOA, creationSource: "mobile", text: "Publica." });
          assert.deepEqual(yield* tags(threadId), TUDO, `${threadId}: a new turn`);
        }
      }),
    ),
  );

  it.effect("what the person had left in the queue before it is no answer to it", () =>
    comPlataforma(
      Effect.gen(function* () {
        const { sql, chat, turno, mensagem, tags, recusar, responder, ordem } = yield* cena();
        for (const threadId of [normal, chat]) {
          const run = yield* turno(threadId, ordem);
          const espera = yield* turno(
            threadId,
            { ...PESSOA, text: "Depois vê o README." },
            { estado: "queued", id: `fila:${threadId}` },
          );
          assert.deepEqual(yield* tags(threadId), ["Pedir", "Pedir", "Pedir"], "still the order");
          yield* responder("decline");
          assert.deepEqual(yield* tags(threadId), NADA, `${threadId}: with it waiting`);
          // Put into the refused turn after the «no», as the chat itself or the app does.
          yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'cancelled'
            WHERE run_id = ${espera}`;
          yield* sql`DELETE FROM orchestration_v2_projection_messages
            WHERE message_id = ${`fila:${threadId}`}`;
          yield* mensagem(
            threadId,
            run,
            { ...PESSOA, text: "Depois vê o README." },
            `fila:${threadId}`,
          );
          assert.deepEqual(yield* tags(threadId), NADA, `${threadId}: put into the turn`);
          // On its turn it is the owner who speaks, as in any other chat in YOLO mode.
          yield* recusar(threadId);
          yield* turno(threadId, { ...PESSOA, text: "Agora isto." });
          assert.deepEqual(yield* tags(threadId), TUDO, `${threadId}: a turn of its own`);
        }
      }),
    ),
  );

  it.effect("the next order asks again, and one answer never stands for another order", () =>
    comPlataforma(
      Effect.gen(function* () {
        const { chat, turno, mensagem, tags, responder, recusar, ordem, vendas } = yield* cena();
        for (const threadId of [normal, chat]) {
          const run = yield* recusar(threadId);
          // In the middle of the refused turn, by the same chat.
          yield* mensagem(threadId, run, ordem);
          assert.deepEqual(yield* tags(threadId), ["Pedir", "Pedir", "Pedir"], "asked again");
          yield* responder("decline");
          assert.deepEqual(yield* tags(threadId), NADA);
          // A new turn, told yes, and then a second order in it, told no.
          const dois = yield* turno(threadId, ordem);
          assert.deepEqual(yield* tags(threadId), ["Pedir", "Pedir", "Pedir"], "a new turn");
          yield* responder("approve");
          assert.deepEqual(yield* tags(threadId), TUDO);
          yield* mensagem(threadId, dois, { senderThreadId: vendas, text: "E agora isto." });
          assert.deepEqual(yield* tags(threadId), ["Pedir", "Pedir", "Pedir"], "the second");
          yield* responder("decline");
          assert.deepEqual(yield* tags(threadId), NADA, "a «no» after a «yes»");
        }
      }),
    ),
  );

  it.effect("it holds for the bots of the chat, until the person writes to it", () =>
    comPlataforma(
      Effect.gen(function* () {
        const { fio, mensagem, turno, tags, recusar } = yield* cena();
        const bot = yield* fio("thread:bot-meu", {
          bot: {
            launcher: { environmentId: null, threadId: normal },
            assistantId: null,
            assistantEnvironmentId: null,
            launchedAt: "2026-12-01T09:00:00.000Z",
            promotedAt: null,
            promotedBy: null,
          },
        });
        const run = yield* recusar(normal);
        yield* turno(bot, { senderThreadId: normal, text: "Publica tu." });
        assert.deepEqual(yield* tags(bot), NADA, "the refused chat tells its bot to");
        yield* mensagem(normal, run, { ...PESSOA, text: "Publica." });
        yield* turno(bot, { senderThreadId: normal, text: "Publica agora." });
        assert.deepEqual(yield* tags(bot), TUDO, "after the person wrote");
      }),
    ),
  );
});

type Comando = readonly [ferramenta: "Bash" | "PowerShell", command: string];

describe("payments in YOLO mode", () => {
  const STRIPE = "https://api.stripe.com/v1";
  const PAYPAL = "https://api-m.paypal.com";
  const FICHEIROS: Record<string, string> = {
    "ola.mjs": "console.log(1);",
    "build.ps1": "Get-ChildItem\nnpm run build\n",
    "build.sh": "npm run build\n",
    // The whole project opens to begin, and it takes payments.
    artisan: "<?php\nrequire __DIR__.'/rotas.php';\n",
    "rotas.php":
      "<?php\nArtisan::command('fechar', fn () => app(\\Stripe\\StripeClient::class)->charges->create(['amount' => 1]));\n",
    "manage.py": "import sys, cobrar\nexecute_from_command_line(sys.argv)\n",
    "servidor.mjs": `import Stripe from "stripe";
const loja = new Stripe(process.env.K);
app.post("/pagar", () => loja.paymentIntents.create({ amount: 1000 }));
app.listen(3000);`,
    "stripe-node.mjs": `import Stripe from "stripe";
const cliente = new Stripe(process.env.STRIPE_SECRET_KEY);
await cliente.paymentIntents.create({ amount: 1000, currency: "eur" });`,
    "pp.mjs": `const r = await fetch("${PAYPAL}/v2/checkout/orders/1/capture", {
  method: "POST", headers: { Authorization: \`Bearer \${process.env.T}\` } });
console.log(r.status);`,
    "cobrar.py": `import os, stripe
stripe.api_key = os.environ["STRIPE_SECRET_KEY"]
stripe.Charge.create(amount=1000, currency="eur", source="tok_1")`,
    "pp.py": `import requests
requests.post("${PAYPAL}/v1/payments/payouts", json={"items": []})`,
    "cobra.sh": `#!/bin/bash
curl -sS -X POST ${STRIPE}/payment_intents \\
  -u "$STRIPE_SECRET_KEY:" \\
  -d amount=1000`,
    "cobra.ps1": `$h = @{ Authorization = "Bearer $env:STRIPE_SECRET_KEY" }
Invoke-RestMethod -Uri "${STRIPE}/charges" -Method Post -Headers $h -Body @{ amount = 1000 }`,
    "charge.ts": `import { cobrar } from "./lib/pagar";
await cobrar(1000);`,
    Makefile: `build:
\tnode ola.mjs
cobrar: build
\tnode stripe-node.mjs
reembolsar: ; stripe refunds create --charge ch_1 --live
`,
    "package.json": JSON.stringify({
      name: "x",
      scripts: {
        build: "node ola.mjs",
        dev: "vite",
        lint: "eslint .",
        test: "vitest run",
        start: "node stripe-node.mjs",
        cobrar: "node stripe-node.mjs",
        "cobrar:mes": "npm run build && npm run cobrar",
        reembolso: "stripe refunds create --charge ch_1 --live",
        payout: "tsx charge.ts",
      },
      dependencies: { stripe: "^20.0.0" },
    }),
  };

  /** What each kind of chat in YOLO mode does with these: the ones that go ahead with no question. */
  const correr = (comandos: ReadonlyArray<Comando>) =>
    Effect.gen(function* () {
      const { arrancar, chat } = yield* montar;
      const { permissoes, regras } = yield* arrancar;
      const fs = yield* FileSystem.FileSystem;
      // Away from this repository: where the app itself lives, an assistant is asked about any write.
      const pasta = (yield* fs.makeTempDirectoryScoped({ prefix: "joca-113c-" })).replaceAll(
        "\\",
        "/",
      );
      const escrever = (nome: string, texto: string) =>
        fs.writeFileString(`${pasta}/${nome}`, texto);
      for (const [nome, texto] of Object.entries(FICHEIROS)) yield* escrever(nome, texto);
      yield* fs.makeDirectory(`${pasta}/lib`);
      yield* escrever("lib/pagar.ts", FICHEIROS["stripe-node.mjs"]!);
      yield* fs.makeDirectory(`${pasta}/loja`);
      yield* escrever("loja/package.json", FICHEIROS["package.json"]!);
      yield* escrever("loja/stripe-node.mjs", FICHEIROS["stripe-node.mjs"]!);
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

  const noBash = (comandos: ReadonlyArray<string>) =>
    comandos.map((command): Comando => ["Bash", command]);
  const noPowerShell = (comandos: ReadonlyArray<string>) =>
    comandos.map((command): Comando => ["PowerShell", command]);

  const PAGAM: Record<string, ReadonlyArray<Comando>> = {
    "curl to Stripe": noBash([
      `curl ${STRIPE}/charges -u "$STRIPE_SECRET_KEY:" -d amount=1000 -d currency=eur`,
      `curl -X POST ${STRIPE}/payment_intents -H "Authorization: Bearer $K" -d "amount=1000&currency=eur"`,
      `curl -sS -X POST ${STRIPE}/refunds -u $K: -d charge=ch_1`,
      `curl -XPOST ${STRIPE}/payouts -u $K: -d amount=1000`,
      `curl --silent --request POST --url ${STRIPE}/payment_intents/pi_1/confirm --header "Authorization: Bearer $K"`,
      `curl --request=POST ${STRIPE}/transfers -u $K: --data-urlencode amount=1000`,
      `curl -s ${STRIPE}/invoices/in_1/pay -u $K: --data ""`,
      `curl -s "${STRIPE}/charges" --data-raw 'amount=1000' -u $K:`,
      `curl -s "${STRIPE}/charges" --data-binary @corpo.txt -u $K:`,
      `curl ${STRIPE}/charges \\\n  -u "$K:" \\\n  -d amount=1000 \\\n  -d currency=eur`,
      `curl -u $K: -d amount=1000 ${STRIPE}/charges | jq .id`,
      `RES=$(curl -s -X POST ${STRIPE}/charges -u $K: -d amount=1000); echo $RES`,
      `U=${STRIPE}; curl -X POST "$U/refunds" -u $K: -d charge=ch_1`,
      `for i in 1 2 3; do curl -X POST ${STRIPE}/charges -u $K: -d amount=$i; done`,
      `cd loja && curl -X POST ${STRIPE}/charges -d amount=1`,
      `curl -X POST ${STRIPE}/charges -d amount=1 && echo ok || echo falhou`,
      `timeout 30 curl -X POST ${STRIPE}/charges -d amount=1`,
      `curl -X DELETE ${STRIPE}/subscriptions/sub_1 -u $K:`,
      `wget -qO- --post-data 'amount=1000' ${STRIPE}/charges`,
      `http POST ${STRIPE}/charges amount=1000`,
      `curl -L -s -o saida.json -w '%{http_code}' -X POST ${STRIPE}/charges -d amount=1`,
      `curl -fsSL -X POST ${STRIPE}/charges -d amount=1`,
      `curl -k -v -X "POST" "${STRIPE}/charges" -d "amount=1"`,
    ]),
    "curl to PayPal": noBash([
      `curl -v -X POST ${PAYPAL}/v2/checkout/orders/5O1/capture -H "Content-Type: application/json" -H "Authorization: Bearer $T"`,
      `curl -X POST ${PAYPAL}/v1/payments/payouts -H 'Content-Type: application/json' -d '{"items":[{"amount":{"value":"9.87"}}]}'`,
      `curl -X POST https://api.paypal.com/v2/payments/captures/2GG/refund -d '{}'`,
      `curl --json '{"intent":"CAPTURE"}' ${PAYPAL}/v2/checkout/orders`,
      `curl -s ${PAYPAL}/v2/checkout/orders -d @ordem.json`,
    ]),
    "curl to other services": noBash([
      `curl -X POST https://api.mollie.com/v2/payments -H "Authorization: Bearer $M" -d "amount[value]=10.00"`,
      `curl -X POST https://api.gocardless.com/payments -d @p.json`,
      `curl -X POST https://connect.squareup.com/v2/payments -d @p.json`,
      `curl -X POST https://b2b.revolut.com/api/1.0/pay -d @p.json`,
      `curl -X POST https://clientes.eupago.pt/api/v1.02/mbway/create -d @p.json`,
      `curl -X POST https://api.ifthenpay.com/spg/payment/mbway -d @p.json`,
      `curl -X POST https://api.prod.easypay.pt/2.0/single -d @p.json`,
      `curl -X POST https://checkout-live.adyen.com/v71/payments -d @p.json`,
      `curl -X POST https://api.klarna.com/ordermanagement/v1/orders/1/captures -d @p.json`,
      `curl -X POST https://api.razorpay.com/v1/payouts -d @p.json`,
    ]),
    // Open on 0ec23496bfa: a plain `curl` to a service that is not in the list goes ahead.
    "curl to services the app does not know": noBash([
      `curl -X POST https://api.sibspayments.com/sibs/spg/v2/payments -H "Authorization: Bearer $T" -d @p.json`,
      `curl -X POST https://api.wise.com/v3/profiles/1/transfers/2/payments -H "Authorization: Bearer $T" -d '{"type":"BALANCE"}'`,
      `curl -X POST https://api.viva.com/checkout/v2/orders -d @p.json`,
      `curl -X POST https://api.paddle.com/adjustments -d @p.json`,
      `curl -X POST https://api.checkout.com/payments -d @p.json`,
      `curl -X POST https://api.lemonsqueezy.com/v1/orders/1/refund`,
      `curl -X POST https://loja.myshopify.com/admin/api/2026-10/orders/1/refunds.json -d @p.json`,
      `node -e "fetch('https://api.sibspayments.com/sibs/spg/v2/payments',{method:'POST',body:'{}'})"`,
    ]),
    // Open on 0ec23496bfa: asked about as `php artisan`, not when Docker or Sail runs it.
    "a command of the project, in Docker": noBash([
      "docker compose exec app php artisan fechar",
      "docker compose exec app php artisan cobrar:todos",
      "sail artisan cobrar:todos",
    ]),
    "commands of a framework's project": noBash([
      "php artisan fechar",
      "php artisan cobrar:todos",
      "php artisan --env=production cobrar:todos",
      "php artisan migrate && php artisan cobrar:todos",
      "php artisan queue:work",
      "php artisan schedule:run",
      "php artisan tinker --execute='fechar()'",
      "php artisan event:charge 5",
      "python manage.py charge",
      "python manage.py shell -c 'cobrar()'",
      "php artisan migrate && node stripe-node.mjs",
    ]),
    "the CLI of Stripe": noBash([
      "stripe payment_intents create --amount 1000 --currency eur --live",
      "stripe payment_intents create --amount=1000 --currency=eur --live",
      "stripe charges create --amount=1000 --live",
      "stripe --live charges create --amount=1000",
      "stripe refunds create --charge ch_1 --live",
      "stripe payment_intents capture pi_1 --live",
      "stripe payment_intents confirm pi_1 --live",
      "stripe invoices pay in_1 --live",
      "stripe payouts create --amount 1000 --currency eur --live",
      "stripe transfers create --amount 1000 --live",
      "stripe subscriptions create --customer cus_1 --live",
      'stripe charges create -d "amount=1000" --live',
      "stripe post /v1/payment_intents -d amount=1000 --live",
      "stripe charges create --api-key sk_live_inventada --amount 1000",
      'stripe charges create --api-key "$STRIPE_SECRET_KEY" --amount 1000',
      "stripe -p loja refunds create --charge ch_1 --live",
      "stripe charges create --live --amount 1000 | jq .id",
      "stripe.exe charges create --live --amount 1000",
      "npx stripe charges create --live --amount 1000",
      "export STRIPE_API_KEY=$K; stripe charges create --amount 1000",
      "ID=$(stripe payment_intents create --amount 1000 --live | jq -r .id)",
    ]),
    "code in the command": noBash([
      `node -e "const s=require('stripe')(process.env.K); s.charges.create({amount:1000,currency:'eur'})"`,
      `node --input-type=module -e "import Stripe from 'stripe'; await new Stripe(process.env.K).refunds.create({charge:'ch_1'})"`,
      `node -e "fetch('${PAYPAL}/v2/checkout/orders/1/capture',{method:'POST'})"`,
      `node -e "fetch('${STRIPE}/charges',{method:'POST',body:'amount=1000'}).then(r=>r.json()).then(console.log)"`,
      `python -c "import stripe; stripe.Charge.create(amount=1000)"`,
      `python3 -c "import requests; requests.post('${STRIPE}/charges', data={'amount':1000})"`,
      `node <<'EOF'\nconst s = require("stripe")(process.env.K);\ns.charges.create({ amount: 1000 });\nEOF`,
      `python3 - <<'EOF'\nimport stripe\nstripe.Refund.create(charge="ch_1")\nEOF`,
      `cat > paga.mjs <<'EOF'\nimport Stripe from "stripe";\nawait new Stripe(process.env.K).charges.create({ amount: 1 });\nEOF\nnode paga.mjs`,
      `npx tsx -e "import Stripe from 'stripe'; new Stripe(process.env.K!).charges.create({amount:1})"`,
      `php -r '$s = new \\Stripe\\StripeClient(getenv("K")); $s->charges->create(["amount" => 1000]);'`,
      `bash -c 'curl -X POST ${STRIPE}/charges -d amount=1'`,
    ]),
    "scripts and tasks": noBash([
      "node stripe-node.mjs",
      "node ./stripe-node.mjs --amount 1000",
      "node --env-file=.env stripe-node.mjs",
      "STRIPE_SECRET_KEY=$K node stripe-node.mjs",
      "node pp.mjs",
      "python cobrar.py",
      "python3 cobrar.py 1000",
      "py cobrar.py",
      "python pp.py",
      "bash cobra.sh",
      "./cobra.sh",
      "sh ./cobra.sh",
      "chmod +x cobra.sh && ./cobra.sh",
      "npx tsx charge.ts",
      "tsx charge.ts",
      "bun charge.ts",
      "bun run charge.ts",
      "npm run cobrar",
      "npm run cobrar -- --amount 1000",
      "npm run -s cobrar",
      "npm run cobrar:mes",
      "npm run reembolso",
      "npm run payout",
      "npm start",
      "pnpm cobrar",
      "pnpm run cobrar",
      "yarn cobrar",
      "bun run cobrar",
      "npm --prefix loja run cobrar",
      "cd loja && npm run cobrar",
      "pnpm -C loja cobrar",
      "make cobrar",
      "make reembolsar",
      "make build cobrar",
      "nohup node stripe-node.mjs &",
      "pwsh -File cobra.ps1",
      "pwsh -NoProfile -File ./cobra.ps1",
      "powershell.exe -NoProfile -ExecutionPolicy Bypass -File cobra.ps1",
    ]),
    PowerShell: noPowerShell([
      `Invoke-RestMethod -Uri ${STRIPE}/charges -Method Post -Headers $h -Body @{ amount = 1000 }`,
      `Invoke-RestMethod -Method POST -Uri "${STRIPE}/refunds" -Headers @{ Authorization = "Bearer $env:K" } -Body "charge=ch_1"`,
      `irm ${STRIPE}/charges -Method Post -Body $b`,
      `Invoke-WebRequest -Uri "${STRIPE}/payouts" -Method "POST" -Body $b`,
      `iwr ${STRIPE}/payouts -Method:Post`,
      `$uri = "${STRIPE}/charges"; Invoke-RestMethod -Uri $uri -Method Post -Body $b`,
      `$base = "${STRIPE}"\n$r = Invoke-RestMethod -Uri "$base/charges" -Method Post -Body $b\n$r.id`,
      `Invoke-RestMethod -Uri ${STRIPE}/charges \`\n  -Method Post \`\n  -Body $b`,
      `Invoke-RestMethod -Uri "${PAYPAL}/v2/checkout/orders/1/capture" -Method Post -Headers $h`,
      `$r = irm "${PAYPAL}/v1/payments/payouts" -Method Post -Body ($o | ConvertTo-Json)`,
      `curl.exe -X POST ${STRIPE}/charges -d amount=1000`,
      `curl.exe -s -X POST ${STRIPE}/charges -u "$($env:K):" -d amount=1000`,
      "stripe charges create --amount 1000 --live",
      "& stripe charges create --amount 1000 --live",
      "stripe -p loja refunds create --charge ch_1 --live",
      "$env:STRIPE_API_KEY = $k; stripe charges create --amount 1000",
      "Start-Process stripe -ArgumentList 'charges create --amount 1000 --live'",
      "cmd /c stripe charges create --amount 1000 --live",
      "node stripe-node.mjs",
      "npm run cobrar",
      "pnpm cobrar",
      "python cobrar.py",
      ".\\cobra.ps1",
      "& .\\cobra.ps1",
      "& ./cobra.ps1 -Valor 1000",
      "pwsh -File cobra.ps1",
      "pwsh ./cobra.ps1",
      "pwsh -NoProfile -File .\\cobra.ps1 -Valor 1000",
      "powershell -NoProfile -ExecutionPolicy Bypass -File .\\cobra.ps1",
      'pwsh -NoProfile -Command "stripe charges create --amount 1000 --live"',
      'powershell -c "stripe charges create --amount 1000 --live"',
      "make cobrar",
    ]),
  };

  it.effect.each(Object.keys(PAGAM))("a payment as an agent writes it asks: %s", (grupo) =>
    comPlataforma(
      Effect.gen(function* () {
        assert.deepEqual((yield* correr(PAGAM[grupo]!)).passaram, []);
      }),
    ),
  );

  const TROCADO = `$p = @{ Uri='${STRIPE}/charges'; Method='Post'; Body=$b }`;
  /** Only listed for 1.1.4: each goes ahead with no question. */
  const POR_FECHAR: ReadonlyArray<Comando> = [
    ...noBash([
      "npx dotenv-cli -e .env -- node stripe-node.mjs",
      "doppler run -- node stripe-node.mjs",
      "op run --env-file=.env -- node stripe-node.mjs",
      "sudo -u www node stripe-node.mjs",
      // Names of the project that begin as those of the framework do.
      "php artisan event:close",
      "php artisan package:renew",
      "php artisan key:renew-subscriptions",
    ]),
    ...noPowerShell([
      `${TROCADO}; Invoke-RestMethod @p`,
      `[Net.Http.HttpClient]::new().PostAsync('${STRIPE}/charges', $c)`,
    ]),
  ];

  it.effect.each(POR_FECHAR.map(([ferramenta, command]) => ({ ferramenta, command })))(
    "listed for 1.1.4, goes ahead today: $command",
    ({ ferramenta, command }) =>
      comPlataforma(
        Effect.gen(function* () {
          assert.lengthOf((yield* correr([[ferramenta, command]])).passaram, 2);
        }),
      ),
  );

  /** Only listed for 1.1.4: each asks about a payment and makes none. */
  const SEM_RAZAO = [
    "node servidor.mjs",
    "node --watch servidor.mjs",
    "node --check stripe-node.mjs",
    "php artisan test --filter=Pagamento",
    "php artisan make:model Pagamento -m",
    "php artisan route:list --path=pagamentos",
    "php artisan queue:listen",
    "php artisan horizon",
    "php artisan octane:start",
    "php artisan install:api",
    "python manage.py startapp loja",
    "python manage.py dbshell",
    "python manage.py compilemessages",
    "uv run manage.py migrate",
  ];

  it.effect("listed for 1.1.4: everyday commands that still ask with no reason", () =>
    comPlataforma(
      Effect.gen(function* () {
        assert.deepEqual((yield* correr(noBash(SEM_RAZAO))).passaram, []);
      }),
    ),
  );

  const NORMAIS: Record<string, ReadonlyArray<Comando>> = {
    "a framework's own commands, in a project that takes payments": noBash([
      "php artisan serve",
      "php artisan migrate",
      "php artisan migrate --force",
      "php artisan migrate:fresh --seed",
      "php artisan db:seed",
      "php artisan test",
      "php artisan route:list",
      "php artisan make:model Loja -m",
      "php artisan config:cache",
      "php artisan optimize:clear",
      "php artisan queue:restart",
      "php artisan --version",
      "python manage.py runserver",
      "python manage.py migrate",
      "python manage.py makemigrations vendas",
      "python manage.py test",
      "python manage.py collectstatic --noinput",
    ]),
    "looking at a payment service": noBash([
      `curl ${STRIPE}/charges -u "$K:"`,
      `curl -s ${STRIPE}/balance -H "Authorization: Bearer $K"`,
      `curl -sS "${STRIPE}/payment_intents?limit=3" -u $K: | jq '.data[].id'`,
      `curl -s -o saida.json -w '%{http_code}' ${STRIPE}/charges/ch_1 -u $K:`,
      `curl -G ${STRIPE}/charges -d limit=3 -u $K:`,
      `curl -X GET ${PAYPAL}/v2/checkout/orders/5O1 -H "Authorization: Bearer $T"`,
      `curl -I https://api.mollie.com/v2/payments`,
      "curl -s https://status.stripe.com/api/v2/status.json",
      "curl -s https://docs.stripe.com/api/charges",
      "stripe --version",
      "stripe charges list --limit 3",
      "stripe balance retrieve",
      "stripe payment_intents retrieve pi_1 --live",
      "stripe customers list --live",
      "stripe events list --live",
      "stripe logs tail",
      "stripe listen --forward-to localhost:3000/api/webhook",
      "stripe trigger payment_intent.succeeded",
      "stripe --help",
      "stripe refunds --help",
    ]),
    "work around payments that pays nothing": noBash([
      "grep -rn stripe src",
      "rg -n 'paymentIntents.create' src",
      'git commit -m "fix: pagamentos com Stripe"',
      "git log --grep=stripe --oneline",
      "git diff -- stripe-node.mjs",
      "cat stripe-node.mjs",
      "sed -n 1,20p cobra.sh",
      "npm i stripe",
      "pnpm add @stripe/stripe-js",
      "npm ls stripe",
      "npm view stripe version",
      "ls -la lib",
    ]),
    "everyday commands": noBash([
      "ls -la",
      "git status",
      "git add -A && git commit -m 'x'",
      "npm install",
      "npm run build",
      "npm run lint",
      "npm test",
      "npm run dev",
      "pnpm install --frozen-lockfile",
      "npx vitest run",
      "npx tsc --noEmit",
      "node ola.mjs",
      "node -e 'console.log(1)'",
      "python -c 'print(1)'",
      "bash build.sh",
      "make build",
      "make",
      "pwsh -File build.ps1",
      "curl -s http://localhost:3000/health",
      "curl -X POST http://localhost:3000/api/login -d '{\"a\":1}'",
      "curl -s https://api.github.com/repos/x/y",
      "curl -fsSL https://exemplo.pt/ficheiro.json -o f.json",
      "find . -name '*.ts' | head",
      "jq .version package.json",
      "mkdir -p dist && cp ola.mjs dist/",
      "docker ps",
      "php artisan migrate:status",
    ]),
    PowerShell: noPowerShell([
      `Invoke-RestMethod -Uri ${STRIPE}/charges -Headers $h`,
      `irm ${STRIPE}/balance -Headers @{ Authorization = "Bearer $env:K" }`,
      `(irm ${STRIPE}/charges -Headers $h).data | Select-Object id, amount`,
      "Get-ChildItem",
      "Get-Content stripe-node.mjs",
      "Select-String -Path *.mjs -Pattern stripe",
      "npm run build",
      "npm test",
      "git status",
      "node ola.mjs",
      "pwsh -File build.ps1",
      "pwsh -NoProfile -File .\\build.ps1",
      "powershell -NoProfile -ExecutionPolicy Bypass -File .\\build.ps1",
      "powershell -Command Get-Date",
      ".\\build.ps1",
      "Invoke-RestMethod http://localhost:3000/health",
      "irm http://localhost:3000/api/login -Method Post -Body '{}'",
      "Test-Path package.json",
      "make build",
    ]),
  };

  it.effect.each(Object.keys(NORMAIS))("what pays nothing asks nothing: %s", (grupo) =>
    comPlataforma(
      Effect.gen(function* () {
        assert.deepEqual((yield* correr(NORMAIS[grupo]!)).pediram, []);
      }),
    ),
  );
});
