// JOCA: USO — `joca.usageRecord`: a web manda, em lotes, as partes da interface que o dono abriu.
// O contrato só aceita nomes de partes (`JocaUsoParte`), nunca texto livre.
import { type JocaUsoRegistarInput, WS_METHODS } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as ServerConfig from "../../config.ts";
import { escreverUso } from "./registo.ts";

export const rpcDoUso = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  return {
    [WS_METHODS.jocaUsageRecord]: (input: JocaUsoRegistarInput) =>
      Effect.sync(() => {
        escreverUso(
          config.stateDir,
          input.eventos
            .filter((evento) => Number.isFinite(evento.t) && Math.abs(evento.t) < 8.64e15)
            .map((evento) => ({
              t: DateTime.formatIso(DateTime.makeUnsafe(evento.t)),
              tipo: "interface" as const,
              nome: evento.parte,
              origem: "dono" as const,
              ok: true,
            })),
        );
        return {};
      }),
  };
});
