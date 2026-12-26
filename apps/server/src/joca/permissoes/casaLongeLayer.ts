/** Carries the permission questions of `casaLonge.ts` over the link to the assistant's machine. */
import {
  JOCA_PERMISSION_PEER_ROUTE,
  JocaPermissionPeerInput,
  JocaPermissionPeerResult,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { LINK_EXPIRES_AT_HEADER } from "../../mcp/McpInvocationContext.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import {
  definirPerguntarACasa,
  type PerguntarACasa,
  perguntarACasaAtual,
  SemCasa,
} from "./casaLonge.ts";
import { MOTIVO_CASA_ANTIGA, MOTIVO_LONGE, MOTIVO_SEM_LIGACAO } from "./frases.ts";

const encodeInput = Schema.encodeEffect(Schema.toCodecJson(JocaPermissionPeerInput));
const decodeResult = Schema.decodeUnknownEffect(Schema.toCodecJson(JocaPermissionPeerResult));

/** A machine that was busy or waking up gets a second chance before the action is refused. */
const DE_NOVO = Duration.seconds(1);

const eSemCasa = Schema.is(SemCasa);
const naoResponde = new SemCasa({ motivo: MOTIVO_LONGE });
const semLigacao = new SemCasa({ motivo: MOTIVO_SEM_LIGACAO });

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const links = yield* PeerLinks.PeerLinks;
    const httpClient = yield* HttpClient.HttpClient;
    const ambiente = yield* ServerEnvironment.ServerEnvironment;

    const umaVez: PerguntarACasa = Effect.fn("JocaPermissoes.casaLonge")(
      function* (casa, pergunta) {
        const { url, token } = yield* links
          .resolve(casa)
          .pipe(
            Effect.mapError((error) =>
              error.reason === "unknown_link" ||
              error.reason === "expired" ||
              error.reason === "disabled"
                ? semLigacao
                : naoResponde,
            ),
          );
        const corpo = yield* encodeInput({
          ...pergunta,
          environmentId: yield* ambiente.getEnvironmentId,
        } as JocaPermissionPeerInput).pipe(Effect.mapError(() => naoResponde));
        return yield* Effect.gen(function* () {
          const response = yield* httpClient.execute(
            HttpClientRequest.post(`${url}${JOCA_PERMISSION_PEER_ROUTE}`).pipe(
              HttpClientRequest.setHeaders({ authorization: `Bearer ${token}` }),
              HttpClientRequest.bodyJsonUnsafe(corpo),
            ),
          );
          if (response.status === 401 || response.status === 403) return yield* semLigacao;
          // A version from before this route answers with none, or with the app's own page.
          if (response.status === 404 || response.status === 405) {
            return yield* new SemCasa({ motivo: MOTIVO_CASA_ANTIGA });
          }
          if (response.status !== 200) return yield* naoResponde;
          const resultado = yield* response.json.pipe(Effect.flatMap(decodeResult));
          yield* links.recordOutcome(casa, { error: null });
          const renovada = Option.flatMap(
            Option.fromNullishOr(response.headers[LINK_EXPIRES_AT_HEADER]),
            DateTime.make,
          );
          if (Option.isSome(renovada)) yield* links.recordExpiry(casa, renovada.value);
          return resultado;
        }).pipe(
          Effect.scoped,
          Effect.timeout(PeerLinks.probeTimeout(url)),
          Effect.mapError((error) => (eSemCasa(error) ? error : naoResponde)),
        );
      },
    );

    const nova: PerguntarACasa = (casa, pergunta) => {
      const primeira = umaVez(casa, pergunta);
      // Spending a «yes» twice would lose it: asked again, it says there is none.
      return pergunta.op === "spend"
        ? primeira
        : primeira.pipe(
            Effect.catchIf(
              ({ motivo }) => motivo === MOTIVO_LONGE,
              () => Effect.sleep(DE_NOVO).pipe(Effect.andThen(umaVez(casa, pergunta))),
            ),
          );
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => definirPerguntarACasa(nova)),
      () =>
        Effect.sync(() => {
          if (perguntarACasaAtual() === nova) definirPerguntarACasa(undefined);
        }),
    );
  }),
);
