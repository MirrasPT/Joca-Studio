// Joca Studio — depois de se retirar o acesso a aparelhos nas Ligações, diz ao cofre como se chamavam os que
// saíram: se ele viveu num deles, há palavras-passe a mudar (`trocas.ts`).
import type { AuthSessionId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import { acessoRetirado } from "./ligacoes.ts";

/** As `LINK_CLIENT_NAME_PREFIX`: what a linked machine's session is called here. */
const LIGACAO = /^T3 Code · /;

export const comAcessoRetirado =
  (
    auth: Pick<EnvironmentAuth.EnvironmentAuth["Service"], "listClientSessions">,
    eu: AuthSessionId,
  ) =>
  <A, E, R>(retirar: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.gen(function* () {
      // A list that cannot be read never keeps access from being removed.
      const lista = auth.listClientSessions(eu).pipe(Effect.orElseSucceed(() => []));
      const antes = yield* lista;
      const feito = yield* retirar;
      const ficaram = new Set((yield* lista).map(({ sessionId }) => sessionId));
      const nomes = antes.flatMap(({ client, sessionId }) =>
        ficaram.has(sessionId) || client.label === undefined
          ? []
          : [client.label.replace(LIGACAO, "")],
      );
      // Not waited for: it may ask a machine that is off.
      if (nomes.length > 0) yield* Effect.sync(() => void acessoRetirado(nomes));
      return feito;
    });
