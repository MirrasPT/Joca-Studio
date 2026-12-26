import type { JocaStart } from "@t3tools/client-runtime/joca/arranque";
import { fusoAGuardar, fusoDaPessoa } from "@t3tools/shared/jocaSilencio";

import { personSync } from "../definicoes/pessoa";
import { ponteDosAvisos } from "./ponte";
import { travarTudo } from "./travar";

/** The person is using this window, so this computer's zone is where they are. */
function seguirOFuso() {
  const fuso = fusoAGuardar(personSync.settings(), fusoDaPessoa());
  if (fuso !== null) void personSync.change({ jocaQuietTimeZone: fuso }).catch(() => undefined);
}

export const start: JocaStart = () => {
  const pararTravar = ponteDosAvisos()?.onStopAll(() => void travarTudo());
  window.addEventListener("focus", seguirOFuso);
  if (document.hasFocus()) seguirOFuso();
  return () => {
    pararTravar?.();
    window.removeEventListener("focus", seguirOFuso);
  };
};
