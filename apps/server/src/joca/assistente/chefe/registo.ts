// JOCA: JOCA-CHEFE — o registo de trabalhadores num módulo, para o embrulho das ferramentas do
// `/mcp` (mcpT3.ts) o chamar sem depender de mais um serviço (como travaoRegisto.ts). Sem registo,
// nada se guarda. `registar` nunca lança nem espera: corre ao lado da resposta da ferramenta.
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { JocaChefe } from "./JocaChefe.ts";
import { trabalhadorDaChamada } from "./recolha.ts";

export interface ChamadaObservada {
  readonly ferramenta: "t3_thread_launch" | "t3_thread_send";
  readonly argumentos: unknown;
  readonly resultado: unknown;
  readonly jocaThreadId: ThreadId;
  readonly ambienteLocal: EnvironmentId;
}

export interface RegistoDoChefe {
  readonly registar: (chamada: ChamadaObservada) => void;
}

let registo: RegistoDoChefe | undefined;

export const definirRegistoDoChefe = (novo: RegistoDoChefe | undefined): void => {
  registo = novo;
};

export const registoDoChefe = (): RegistoDoChefe | undefined => registo;

export const layerRegistoDoChefe = Layer.effectDiscard(
  Effect.gen(function* () {
    const chefe = yield* JocaChefe;
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    const novo: RegistoDoChefe = {
      registar: (chamada) => {
        runFork(
          Effect.gen(function* () {
            const agora = DateTime.formatIso(yield* DateTime.now);
            const trabalhador = trabalhadorDaChamada(chamada, agora);
            if (trabalhador !== null) yield* chefe.registar(trabalhador);
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("JOCA could not record a worker", {
                ferramenta: chamada.ferramenta,
                cause,
              }),
            ),
          ),
        );
      },
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => definirRegistoDoChefe(novo)),
      () =>
        Effect.sync(() => {
          if (registo === novo) definirRegistoDoChefe(undefined);
        }),
    );
  }),
);
