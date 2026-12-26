/** What the areas add to the composer. An area only edits its own `joca/compositor/<area>.tsx`. */
import {
  type JocaComposerActionProps,
  type JocaPrepareSend,
  jocaPrepareSend,
} from "@t3tools/client-runtime/state/joca-compositor";

import { piece as audio } from "./audio";
import { piece as ecra } from "./ecra";
import { piece as ficheiros } from "./ficheiros";
import { piece as live } from "./live";
import { piece as tradutor } from "./tradutor";

const ACTIONS = {
  beforeMicrophone: { tradutor: tradutor.Action, ecra: ecra.Action, ficheiros: ficheiros.Action },
  afterMicrophone: { audio: audio.Action, live: live.Action },
};

export function JocaComposerActions({
  place,
  ...props
}: JocaComposerActionProps & { readonly place: keyof typeof ACTIONS }) {
  return Object.entries(ACTIONS[place]).map(([area, Action]) =>
    Action ? <Action key={area} {...props} /> : null,
  );
}

/** `null` while no area changes what is sent, so the send does not wait. */
export const prepareJocaSend: JocaPrepareSend | null = jocaPrepareSend(
  [
    audio.prepareSend,
    ecra.prepareSend,
    ficheiros.prepareSend,
    tradutor.prepareSend,
    live.prepareSend,
  ],
  (error) => console.error("[joca] preparing the message failed", error),
);
