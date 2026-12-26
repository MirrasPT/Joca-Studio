// JOCA: VOZ-LIVE — ao abrir a app, o que ficou por enviar de uma conversa segue ou volta à caixa.
import type { JocaStart } from "@t3tools/client-runtime/joca/arranque";

import { retomarPedidos } from "./pedidos";

export const start: JocaStart = () => {
  retomarPedidos((erro) => console.warn("[joca:voz] could not send what was left", erro));
  return undefined;
};
