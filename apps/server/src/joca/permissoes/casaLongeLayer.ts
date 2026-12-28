/** Asks an assistant's own machine, over the link to it, whether the person stopped everything. */
import {
  JOCA_PERMISSION_PEER_ROUTE,
  JocaPermissionPeerInput,
  JocaPermissionPeerResult,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { LINK_EXPIRES_AT_HEADER } from "../../mcp/McpInvocationContext.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import { definirParouLonge, type ParouLonge } from "./casaLonge.ts";

const encodeInput = Schema.encodeEffect(Schema.toCodecJson(JocaPermissionPeerInput));
const decodeResult = Schema.decodeUnknownEffect(Schema.toCodecJson(JocaPermissionPeerResult));

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const links = yield* PeerLinks.PeerLinks;
    const httpClient = yield* HttpClient.HttpClient;
    const ambiente = yield* ServerEnvironment.ServerEnvironment;

    const parou: ParouLonge = Effect.fn("JocaPermissoes.parouLonge")(
      function* (casa, assistantId) {
        const { url, token } = yield* links.resolve(casa);
        const corpo = yield* encodeInput({
          op: "read",
          environmentId: yield* ambiente.getEnvironmentId,
          assistantId,
          contacts: [],
        });
        const response = yield* httpClient
          .execute(
            HttpClientRequest.post(`${url}${JOCA_PERMISSION_PEER_ROUTE}`).pipe(
              HttpClientRequest.setHeaders({ authorization: `Bearer ${token}` }),
              HttpClientRequest.bodyJsonUnsafe(corpo),
            ),
          )
          .pipe(Effect.timeout(PeerLinks.probeTimeout(url)));
        if (response.status !== 200) return null;
        const resultado = yield* response.json.pipe(Effect.flatMap(decodeResult));
        yield* links.recordOutcome(casa, { error: null });
        const renovada = Option.flatMap(
          Option.fromNullishOr(response.headers[LINK_EXPIRES_AT_HEADER]),
          DateTime.make,
        );
        if (Option.isSome(renovada)) yield* links.recordExpiry(casa, renovada.value);
        return resultado.op === "read" ? resultado.suspended : null;
      },
      (effect) =>
        effect.pipe(
          Effect.scoped,
          Effect.orElseSucceed(() => null),
        ),
    );
    yield* Effect.acquireRelease(
      Effect.sync(() => definirParouLonge(parou)),
      () => Effect.sync(() => definirParouLonge(undefined)),
    );
  }),
);
