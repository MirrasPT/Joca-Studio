import type { JocaStart } from "@t3tools/client-runtime/joca/arranque";
import { fusoAGuardar, fusoDaPessoa } from "@t3tools/shared/jocaSilencio";
import { AppState } from "react-native";

import { personSync } from "../definicoes/pessoa";

/** The phone goes where the person goes: its zone is the one quiet hours follow. */
function seguirOFuso(estado: string | null | undefined) {
  if (estado !== "active") return;
  const fuso = fusoAGuardar(personSync.settings(), fusoDaPessoa());
  if (fuso !== null) void personSync.change({ jocaQuietTimeZone: fuso }).catch(() => undefined);
}

export const start: JocaStart = () => {
  const subscricao = AppState.addEventListener("change", seguirOFuso);
  seguirOFuso(AppState.currentState);
  return () => subscricao.remove();
};
