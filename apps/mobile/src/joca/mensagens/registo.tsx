/** What the areas show under a message. An area only edits its own `joca/mensagens/<area>.tsx`. */
import type { JocaMessageExtrasProps } from "@t3tools/client-runtime/state/joca-compositor";

import { piece as audio } from "./audio";
import { piece as conteudo } from "./conteudo";
import { piece as ecra } from "./ecra";
import { piece as tradutor } from "./tradutor";

const EXTRAS = {
  audio: audio.Extras,
  conteudo: conteudo.Extras,
  ecra: ecra.Extras,
  tradutor: tradutor.Extras,
};

export function JocaMessageExtras(props: JocaMessageExtrasProps) {
  return Object.entries(EXTRAS).map(([area, Extras]) =>
    Extras ? <Extras key={area} {...props} /> : null,
  );
}
