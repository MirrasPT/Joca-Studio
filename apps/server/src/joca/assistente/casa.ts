// JOCA: JOCA-CASA — a casa do JOCA (`joca-cofre/casa.json`); sem ela, a máquina do cofre (MOVEL-JOCA).
// Relê-se em cada chamada (Lei 2): mudar a casa vale na corrida seguinte, sem reiniciar.
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import * as ServerConfig from "../../config.ts";
import { lerEscolhaDaCasa } from "../cofre/armazem.ts";
import { JOCA_COFRE_DIR } from "../cofre/tipos.ts";

/** Ficheiro ausente ou estragado → esta máquina (`lerEscolhaDaCasa` avisa e devolve null). */
export const jocaViveNoutraMaquina = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  return (yield* lerEscolhaDaCasa(path.join(config.stateDir, JOCA_COFRE_DIR))).host !== null;
}).pipe(Effect.withSpan("JocaCasa.viveNoutraMaquina"));
