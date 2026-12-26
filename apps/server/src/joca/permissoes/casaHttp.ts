/** What the machine an assistant lives on answers the linked machines its bots run on. */
import {
  JOCA_PERMISSION_PEER_ROUTE,
  JOCA_REQUEST_MAX,
  JocaPermissionPeerInput,
  JocaPermissionPeerResult,
  type AuthSessionId,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as ByteSize from "effect/ByteSize";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import { LINK_EXPIRES_AT_HEADER } from "../../mcp/McpInvocationContext.ts";
import { LINK_CLIENT_NAME_PREFIX } from "../../peer/PeerLinks.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as JocaPermissoes from "./JocaPermissoes.ts";

const NO_STORE = { "cache-control": "no-store" };
/** The whole request in JSON, where one character may take six. */
const MAX_CORPO = ByteSize.bytes(JOCA_REQUEST_MAX * 6 + 64 * 1024);

const decodeInput = Schema.decodeUnknownEffect(Schema.toCodecJson(JocaPermissionPeerInput));
const encodeResult = Schema.encodeEffect(Schema.toCodecJson(JocaPermissionPeerResult));

const recusa = (status: number, error: string) =>
  HttpServerResponse.jsonUnsafe({ error }, { status, headers: NO_STORE });

const MAX_LIGACOES = 500;
/**
 * A link made by an older version does not say which machine it is from. The first it names is the
 * one it stays, so it cannot answer for a second.
 */
const ditas = new Map<AuthSessionId, EnvironmentId>();
const maquinaDe = (
  sessao: EnvironmentAuth.McpClientSession,
  dita: EnvironmentId,
): EnvironmentId | null => {
  const sabida = sessao.linkedEnvironmentId ?? ditas.get(sessao.sessionId);
  if (sabida !== undefined) return sabida === dita ? sabida : null;
  if (ditas.size >= MAX_LIGACOES) ditas.delete(ditas.keys().next().value!);
  ditas.set(sessao.sessionId, dita);
  return dita;
};

const responder = Effect.fn("JocaPermissoes.responderPelaLigacao")(function* (
  permissoes: JocaPermissoes.JocaPermissoes["Service"],
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  // As on `/mcp`: a browser never holds a link's token.
  if (request.headers.origin !== undefined) return recusa(403, "origin_not_allowed");
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const settings = yield* ServerSettings.ServerSettingsService;
  const cliente = yield* auth.authenticateMcpClient(request).pipe(Effect.option);
  if (Option.isNone(cliente)) return recusa(401, "unauthorized");
  const sessao = cliente.value;
  if (!sessao.peerLink) return recusa(403, "not_a_link_session");
  if (settings.managedPolicy?.limits?.linkedEnvironments === false) {
    return recusa(403, "linked_environments_off");
  }
  const pedido = yield* request.json.pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, MAX_CORPO),
    Effect.flatMap(decodeInput),
    Effect.option,
  );
  if (Option.isNone(pedido)) return recusa(400, "invalid_request");
  const environmentId = maquinaDe(sessao, pedido.value.environmentId);
  if (environmentId === null) return recusa(403, "another_environment");
  const corpo = yield* permissoes
    .deLonge({
      pergunta: { ...pedido.value, environmentId },
      maquina: sessao.label.startsWith(LINK_CLIENT_NAME_PREFIX)
        ? sessao.label.slice(LINK_CLIENT_NAME_PREFIX.length)
        : sessao.label,
    })
    .pipe(
      Effect.flatMap(encodeResult),
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not answer a linked machine's permission question", {
          cause,
        }).pipe(Effect.as(null)),
      ),
    );
  if (corpo === null) return recusa(500, "permissions_failed");
  return HttpServerResponse.jsonUnsafe(corpo, {
    headers: {
      ...NO_STORE,
      ...(sessao.linkExpiresAt === undefined
        ? {}
        : { [LINK_EXPIRES_AT_HEADER]: DateTime.formatIso(sessao.linkExpiresAt) }),
    },
  });
});

export const layer = Layer.unwrap(
  Effect.map(JocaPermissoes.JocaPermissoes, (permissoes) =>
    HttpRouter.add("POST", JOCA_PERMISSION_PEER_ROUTE, responder(permissoes)),
  ),
);
