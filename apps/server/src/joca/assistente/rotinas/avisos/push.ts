// oxlint-disable effecttsgo/node-builtin-import -- RS256 for the FCM service account; Effect has no PEM signer.
// JOCA: ROT — push dos avisos para o Android pelo FCM HTTP v1, com a conta de serviço do dono
// (`joca-firebase`). Sem ela não faz nada: o computador continua a receber. Os logs nunca levam a
// chave, o token OAuth nem o token inteiro do aparelho (só os 6 últimos caracteres).
// FCM v1: firebase.google.com/docs/cloud-messaging/send/v1-api; OAuth da conta de serviço:
// developers.google.com/identity/protocols/oauth2/service-account (verificado 2026-11-30).
import * as NodeCrypto from "node:crypto";

import type { JocaNotice, JocaPushRegisterInput } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { HttpClient, HttpClientRequest } from "effect/http";

import { dadosParaTelemovel, pedidoDoAviso } from "@t3tools/shared/jocaAvisos";
import { lerCredencial } from "../credenciais.ts";
import { gravarJson, lerJson, pastaDoJoca } from "../ficheiros.ts";

const MAXIMO_DE_APARELHOS = 10;
const ESCOPO = "https://www.googleapis.com/auth/firebase.messaging";
const URL_DO_TOKEN = "https://oauth2.googleapis.com/token";
const TEMPO_LIMITE = Duration.seconds(20);

const Aparelhos = Schema.Struct({
  versao: Schema.Literal(1),
  aparelhos: Schema.Array(
    Schema.Struct({
      token: Schema.String,
      platform: Schema.Literal("android"),
      label: Schema.String,
      registeredAt: Schema.String,
    }),
  ),
});
type Aparelhos = typeof Aparelhos.Type;

interface ContaDeServico {
  readonly project_id: string;
  readonly client_email: string;
  readonly private_key: string;
}

// One per process, like the notices file.
const cadeado = Semaphore.makeUnsafe(1);
let tokenEmCache:
  | { readonly conta: string; readonly token: string; readonly expira: number }
  | undefined;

const finalDoToken = (token: string) => `…${token.slice(-6)}`;

const base64url = (texto: string | Buffer) => Buffer.from(texto).toString("base64url");

/** RS256 JWT for the service account's token request; lives at most an hour. */
export const jwtDaConta = (conta: ContaDeServico, agoraSegundos: number): string => {
  const cabecalho = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const corpo = base64url(
    JSON.stringify({
      iss: conta.client_email,
      scope: ESCOPO,
      aud: URL_DO_TOKEN,
      iat: agoraSegundos,
      exp: agoraSegundos + 3600,
    }),
  );
  const assinatura = NodeCrypto.createSign("RSA-SHA256")
    .update(`${cabecalho}.${corpo}`)
    .sign(conta.private_key);
  return `${cabecalho}.${corpo}.${base64url(assinatura)}`;
};

export const mensagemDoPush = (aviso: JocaNotice, token: string, ambiente: string) => ({
  message: {
    token,
    data: dadosParaTelemovel(aviso, ambiente),
    android: {
      priority: aviso.urgent || aviso.kind !== "done" ? "high" : "normal",
      ttl: "86400s",
    },
  },
});

type Mensagem = {
  readonly message: {
    readonly token: string;
    readonly data: Readonly<Record<string, string>>;
    readonly android: { readonly priority: string; readonly ttl: string };
  };
};

/** Answered or seen on another device: the phone takes these off its screen. */
export const mensagemDeFecho = (
  fechados: ReadonlyArray<JocaNotice>,
  token: string,
  ambiente: string,
): Mensagem => ({
  message: {
    token,
    data: {
      joca_kind: "aviso",
      fechados: fechados.map((aviso) => aviso.id).join("\n"),
      // A missed routine comes back with the same id: a late close must not take the new one.
      vistos: fechados
        .map((aviso) => (aviso.action?.type === "missed" ? pedidoDoAviso(aviso) : ""))
        .join("\n"),
      joca_env: ambiente,
    },
    android: { priority: "normal", ttl: "86400s" },
  },
});

// Suspended: the spending code imports this file while `ficheiros.ts` is still loading.
const caminho = Effect.suspend(() => pastaDoJoca("avisos", "aparelhos.json"));
const lerAparelhos = caminho.pipe(
  Effect.flatMap((ficheiro) => lerJson(ficheiro, Aparelhos)),
  Effect.map(Option.getOrElse((): Aparelhos => ({ versao: 1, aparelhos: [] }))),
);
const mudarAparelhos = Effect.fn("JocaAvisos.mudarAparelhos")(function* (
  mudar: (atual: Aparelhos["aparelhos"]) => Aparelhos["aparelhos"],
) {
  const atual = yield* lerAparelhos;
  const novos = mudar(atual.aparelhos);
  if (novos !== atual.aparelhos) {
    yield* gravarJson(yield* caminho, Aparelhos, { versao: 1, aparelhos: novos });
  }
  return novos.length;
}, cadeado.withPermits(1));

const lerContaDeServico = (texto: string): Option.Option<ContaDeServico> => {
  try {
    const conta = JSON.parse(texto) as Partial<ContaDeServico>;
    return typeof conta.project_id === "string" &&
      typeof conta.client_email === "string" &&
      typeof conta.private_key === "string"
      ? Option.some(conta as ContaDeServico)
      : Option.none();
  } catch {
    return Option.none();
  }
};

const contaFirebase = lerCredencial("firebase").pipe(Effect.map(Option.flatMap(lerContaDeServico)));

export const registarAparelho = Effect.fn("JocaAvisos.registarAparelho")(function* (
  input: JocaPushRegisterInput,
) {
  const agora = DateTime.formatIso(yield* DateTime.now);
  yield* mudarAparelhos((aparelhos) =>
    [
      { token: input.token, platform: input.platform, label: input.label, registeredAt: agora },
      ...aparelhos.filter((aparelho) => aparelho.token !== input.token),
    ].slice(0, MAXIMO_DE_APARELHOS),
  );
  return { firebase: Option.isSome(yield* contaFirebase) };
});

export const tirarAparelho = (token: string) =>
  mudarAparelhos((aparelhos) =>
    aparelhos.some((aparelho) => aparelho.token === token)
      ? aparelhos.filter((aparelho) => aparelho.token !== token)
      : aparelhos,
  ).pipe(Effect.asVoid);

export const contarAparelhos = lerAparelhos.pipe(Effect.map(({ aparelhos }) => aparelhos.length));

/** A closed phone app is only reached with the owner's Firebase account and a registered phone. */
export const podeEnviarPush = Effect.zipWith(
  contaFirebase,
  contarAparelhos,
  (conta, aparelhos) => Option.isSome(conta) && aparelhos > 0,
);

class FalhaDoPush extends Schema.TaggedError<FalhaDoPush>()("FalhaDoPush", {
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

const tokenOAuth = Effect.fn("JocaAvisos.tokenOAuth")(function* (conta: ContaDeServico) {
  const agora = yield* Clock.currentTimeMillis;
  if (tokenEmCache?.conta === conta.client_email && tokenEmCache.expira > agora) {
    return tokenEmCache.token;
  }
  const http = yield* HttpClient.HttpClient;
  const resposta = yield* HttpClientRequest.post(URL_DO_TOKEN).pipe(
    HttpClientRequest.bodyUrlParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwtDaConta(conta, Math.floor(agora / 1000)),
    }),
    http.execute,
    Effect.timeout(TEMPO_LIMITE),
    Effect.mapError((cause) => new FalhaDoPush({ detail: "token request failed", cause })),
  );
  if (resposta.status !== 200) {
    return yield* new FalhaDoPush({ detail: `token request answered ${resposta.status}` });
  }
  const corpo = (yield* resposta.json.pipe(
    Effect.mapError((cause) => new FalhaDoPush({ detail: "token response was not JSON", cause })),
  )) as { readonly access_token?: unknown; readonly expires_in?: unknown };
  if (typeof corpo.access_token !== "string") {
    return yield* new FalhaDoPush({ detail: "token response had no access token" });
  }
  const duracao = typeof corpo.expires_in === "number" ? corpo.expires_in : 3600;
  tokenEmCache = {
    conta: conta.client_email,
    token: corpo.access_token,
    expira: agora + (duracao - 60) * 1000,
  };
  return corpo.access_token;
});

/** Never fails: a push that cannot go is logged without secrets. */
export const enviarPush = Effect.fn("JocaAvisos.enviarPush")(
  function* (mensagem: (token: string) => Mensagem) {
    const conta = yield* contaFirebase;
    if (Option.isNone(conta)) return;
    const { aparelhos } = yield* lerAparelhos;
    if (aparelhos.length === 0) return;
    const token = yield* tokenOAuth(conta.value);
    const http = yield* HttpClient.HttpClient;
    const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(conta.value.project_id)}/messages:send`;
    for (const aparelho of aparelhos) {
      const resultado = yield* HttpClientRequest.post(url).pipe(
        HttpClientRequest.bearerToken(token),
        HttpClientRequest.bodyJson(mensagem(aparelho.token)),
        Effect.flatMap(http.execute),
        Effect.flatMap((resposta): Effect.Effect<"ok" | "esquecido" | number> =>
          resposta.status === 200
            ? Effect.succeed("ok")
            : resposta.text.pipe(
                Effect.orElseSucceed(() => ""),
                Effect.map((texto) =>
                  resposta.status === 404 || texto.includes("UNREGISTERED")
                    ? ("esquecido" as const)
                    : resposta.status,
                ),
              ),
        ),
        Effect.timeout(TEMPO_LIMITE),
        Effect.orElseSucceed(() => "rede" as const),
      );
      if (resultado === "ok") continue;
      if (resultado === "esquecido") {
        yield* tirarAparelho(aparelho.token);
        yield* Effect.logInfo("JOCA push: the phone is no longer registered; removed it", {
          device: finalDoToken(aparelho.token),
        });
        continue;
      }
      if (resultado === 401) tokenEmCache = undefined;
      yield* Effect.logWarning("JOCA push was not delivered", {
        device: finalDoToken(aparelho.token),
        status: resultado,
      });
    }
  },
  (effect) =>
    effect.pipe(
      Effect.catch((error) =>
        Effect.logWarning("JOCA push was not delivered", {
          detail: error._tag === "FalhaDoPush" ? error.detail : "could not read the devices",
        }),
      ),
    ),
);

/** For tests: forget the cached OAuth token. */
export const esquecerTokenOAuth = () => {
  tokenEmCache = undefined;
};
