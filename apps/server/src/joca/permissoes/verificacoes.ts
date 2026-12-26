/**
 * A rerun that puts something online asks first, in every chat. Only the name of a check says what
 * it does: one that publishes under another name is not seen.
 */
import type { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { travaoDasRegras } from "../assistente/reg/regras/travaoRegisto.ts";

const CHECK_QUE_PUBLICA = /(?:^|[^a-z])(?:deploy|release|publish)/iu;

/** For `ci_rerun`: why the checks `nomes` may not run again now, or null when they may. */
export const recusaDeRepetir =
  (threadId: ThreadId, argumentos: object) =>
  (nomes: ReadonlyArray<string>): Effect.Effect<string | null> => {
    const publica = nomes.filter((nome) => CHECK_QUE_PUBLICA.test(nome));
    const travao = travaoDasRegras();
    // Without the rules running nothing is checked, as for any other tool of the app.
    if (publica.length === 0 || travao === undefined) return Effect.succeed(null);
    // `pedirAoDono`, not `decidir`: the person's own chats ask too, as they do for a deploy.
    return Effect.promise(() =>
      travao.pedirAoDono(
        {
          threadId,
          superficie: "t3",
          ferramenta: "ci_rerun",
          argumentos: { ...argumentos, publica },
        },
        {
          tipo: "publish",
          descricao: `voltar a correr uma verificação que publica: ${publica.join(", ")}`.slice(
            0,
            300,
          ),
        },
      ),
    ).pipe(Effect.map((veredito) => (veredito._tag === "Permitir" ? null : veredito.motivo)));
  };
