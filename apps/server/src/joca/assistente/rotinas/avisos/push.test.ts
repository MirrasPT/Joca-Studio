// oxlint-disable effecttsgo/node-builtin-import -- a real RSA key checks the JWT signature.
// JOCA: ROT
import * as NodeCrypto from "node:crypto";

import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { type JocaNotice, ScheduledTaskId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";

import * as ServerSecretStore from "../../../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../../../config.ts";
import {
  contarAparelhos,
  enviarPush,
  esquecerTokenOAuth,
  jwtDaConta,
  mensagemDeFecho,
  mensagemDoPush,
  registarAparelho,
} from "./push.ts";

const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const conta = {
  project_id: "projeto-teste",
  client_email: "push@projeto-teste.iam.gserviceaccount.test",
  private_key: privateKey,
};
const CHAVE = "sk-TESTE-123";

const aviso: JocaNotice = {
  id: "aviso-1",
  kind: "needsYou",
  status: "open",
  title: "Aprovar?",
  body: "x".repeat(600),
  createdAt: "2026-11-30T10:00:00.000Z",
  urgent: true,
  quiet: false,
  source: { type: "proposal" },
  action: {
    type: "proposal",
    proposal: { operation: "create", routineId: null, draft: null, before: null, threadId: null },
  },
};

const decodificar = (parte: string) => JSON.parse(Buffer.from(parte, "base64url").toString("utf8"));

const montar = (options: {
  readonly firebase: boolean;
  readonly responder: (url: string, corpo: string) => Response;
}) => {
  const pedidos: Array<{ readonly url: string; readonly corpo: string }> = [];
  const logs: Array<string> = [];
  const segredos = new Map<string, Uint8Array>();
  if (options.firebase) {
    segredos.set("joca-firebase", new TextEncoder().encode(JSON.stringify(conta)));
  }
  const http = HttpClient.make((request) => {
    const corpo =
      request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
    pedidos.push({ url: request.url, corpo });
    return Effect.succeed(
      HttpClientResponse.fromWeb(request, options.responder(request.url, corpo)),
    );
  });
  const logger = Logger.make(({ message }) => {
    logs.push(JSON.stringify(message));
  });
  const correr = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      | ServerConfig.ServerConfig
      | ServerSecretStore.ServerSecretStore
      | HttpClient.HttpClient
      | NodeServices.NodeServices
    >,
  ) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-push-test-" });
      return yield* effect.pipe(
        Effect.provide(
          Layer.mergeAll(
            ServerConfig.layerTest(baseDir, baseDir),
            Layer.mock(ServerSecretStore.ServerSecretStore)({
              get: (nome) => Effect.succeed(Option.fromNullishOr(segredos.get(nome))),
            }),
            Layer.succeed(HttpClient.HttpClient, http),
            Logger.layer([logger], { mergeWithExisting: false }),
          ),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
  return { pedidos, logs, correr };
};

it("signs an RS256 JWT for the FCM scope that lives an hour", () => {
  const jwt = jwtDaConta(conta, 1_000_000);
  const [cabecalho, corpo, assinatura] = jwt.split(".");
  assert.deepStrictEqual(decodificar(cabecalho!), { alg: "RS256", typ: "JWT" });
  assert.deepStrictEqual(decodificar(corpo!), {
    iss: conta.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: 1_000_000,
    exp: 1_003_600,
  });
  assert.isTrue(
    NodeCrypto.verify(
      "RSA-SHA256",
      Buffer.from(`${cabecalho}.${corpo}`),
      publicKey,
      Buffer.from(assinatura!, "base64url"),
    ),
  );
});

it("says which missed run a close is about, so a late one leaves the newer notice", () => {
  const falhada: JocaNotice = {
    ...aviso,
    id: "missed:tarefa",
    action: {
      type: "missed",
      taskId: ScheduledTaskId.make("tarefa"),
      firstDueAt: "2026-11-30T07:00:00.000Z",
    },
  };
  const { data } = mensagemDeFecho([falhada, aviso], "token", "env-1").message;
  assert.strictEqual(data.fechados, "missed:tarefa\naviso-1");
  assert.strictEqual(data.vistos, "2026-11-30T07:00:00.000Z\n");
});

it("sends data only, cut to 400 characters, with high priority for what needs the owner", () => {
  const mensagem = mensagemDoPush(aviso, "token-do-aparelho", "env-1");
  assert.deepStrictEqual(mensagem.message.data, {
    joca_kind: "aviso",
    aviso_id: "aviso-1",
    kind: "needsYou",
    title: "Aprovar?",
    body: `${"x".repeat(399)}…`,
    // What the phone would cut is not approved from it.
    decidable: "0",
    botoes: "",
    visto: aviso.createdAt,
    joca_env: "env-1",
  });
  assert.strictEqual(mensagem.message.android.priority, "high");
  const curto = mensagemDoPush({ ...aviso, body: "x".repeat(400) }, "token", "env-1");
  assert.strictEqual(curto.message.data.botoes, "approve,decline");
  assert.strictEqual(curto.message.data.decidable, "1");
});

it.effect("does nothing without the Firebase account", () => {
  const { pedidos, correr } = montar({ firebase: false, responder: () => Response.json({}) });
  return correr(
    Effect.gen(function* () {
      const registo = yield* registarAparelho({ token: "a", platform: "android", label: "Pixel" });
      assert.deepStrictEqual(registo, { firebase: false });
      yield* enviarPush((token) => mensagemDoPush(aviso, token, "env-1"));
      assert.strictEqual(pedidos.length, 0);
    }),
  );
});

it.effect("removes a phone FCM no longer knows and keeps secrets out of the logs", () => {
  esquecerTokenOAuth();
  const { pedidos, logs, correr } = montar({
    firebase: true,
    responder: (url, corpo) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "oauth-token", expires_in: 3600 });
      }
      if (corpo.includes("aparelho-velho-123456")) {
        return Response.json({ error: { status: "NOT_FOUND" } }, { status: 404 });
      }
      // A body that echoes what it got must never reach an error or a log.
      return new Response(`bad key ${CHAVE} ${privateKey}`, { status: 401 });
    },
  });
  return correr(
    Effect.gen(function* () {
      yield* registarAparelho({ token: "aparelho-velho-123456", platform: "android", label: "A" });
      yield* registarAparelho({ token: "aparelho-novo-654321", platform: "android", label: "B" });
      yield* enviarPush((token) => mensagemDoPush(aviso, token, "env-1"));
      assert.strictEqual(yield* contarAparelhos, 1);
      assert.isTrue(
        pedidos.some(
          (pedido) =>
            pedido.url === "https://fcm.googleapis.com/v1/projects/projeto-teste/messages:send",
        ),
      );
      assert.isFalse(pedidos.some((pedido) => pedido.url.includes(CHAVE)));
      const texto = logs.join("\n");
      assert.notInclude(texto, CHAVE);
      assert.notInclude(texto, "BEGIN PRIVATE KEY");
      assert.notInclude(texto, "oauth-token");
      assert.notInclude(texto, "aparelho-novo-654321");
      assert.include(texto, "654321");
    }),
  );
});

it("lets the phone decide an owner's rule, but not a spending limit", () => {
  const regra = mensagemDoPush(
    {
      ...aviso,
      body: "git push origin main",
      source: { type: "rule" },
      action: { type: "rule", requestId: "r1", threadId: "t1" as never, actionKind: "publish" },
    },
    "token",
    "env-1",
  );
  assert.strictEqual(regra.message.data.decidable, "1");
  const teto = mensagemDoPush(
    { ...aviso, source: { type: "spend" }, action: { type: "spendLimit", cardId: "c1" } },
    "token",
    "env-1",
  );
  assert.strictEqual(teto.message.data.decidable, "0");
});

it("marks card payments and devices as decidable and high priority (COFRE-SRV)", () => {
  for (const action of [
    { type: "payment" as const, paymentId: "p1" },
    { type: "approver" as const, enrollmentId: "e1" },
  ]) {
    const mensagem = mensagemDoPush(
      { ...aviso, kind: "needsYou", urgent: true, source: { type: "payment" }, action },
      "token",
      "env-1",
    );
    assert.strictEqual(mensagem.message.data.decidable, "1");
    assert.strictEqual(mensagem.message.data.botoes, "");
    assert.strictEqual(mensagem.message.android.priority, "high");
  }
});
