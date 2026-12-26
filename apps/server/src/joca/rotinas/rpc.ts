import { type JocaRoutineMissedDecideInput, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import * as JocaRotinasFalhadas from "../assistente/rotinas/falhadas.ts";

export const handlers = Effect.gen(function* () {
  const falhadas = yield* JocaRotinasFalhadas.JocaRotinasFalhadas;
  return {
    [WS_METHODS.jocaRoutineMissedDecide]: (input: JocaRoutineMissedDecideInput) =>
      falhadas.decidir({ ...input, by: "user" }),
  };
});

export const services = JocaRotinasFalhadas.layer.pipe(Layer.provide(JocaAvisos.layer));
