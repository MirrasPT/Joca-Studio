// JOCA: REG — o que ainda se vê antes de uma ferramenta correr, registado num módulo para o `/mcp` e
// o adaptador do Claude o lerem sem dependerem de mais um serviço (como a porta das rotinas,
// portaRegisto.ts): o cofre pergunta, o número de um cartão guardado não sai e «Parar tudo» para.
// O resto é do modo de acesso do chat. Sem registo, o T3 corre como sempre.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Politica from "../../../permissoes/politicaLayer.ts";
import { JocaRegras, type PedidoAoTravao, type VereditoDoTravao } from "../tipos.ts";

export interface TravaoDasRegras {
  /** Never rejects: a failure stops the vault and nothing else. */
  readonly decidir: (pedido: PedidoAoTravao) => Promise<VereditoDoTravao>;
}

let travao: TravaoDasRegras | undefined;

export const definirTravaoDasRegras = (novo: TravaoDasRegras | undefined): void => {
  travao = novo;
};

export const travaoDasRegras = (): TravaoDasRegras | undefined => travao;

const layerDasRegras = Layer.effectDiscard(
  Effect.gen(function* () {
    const regras = yield* JocaRegras;
    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
    const novo: TravaoDasRegras = { decidir: (pedido) => runPromise(regras.decidir(pedido)) };
    yield* Effect.acquireRelease(
      Effect.sync(() => definirTravaoDasRegras(novo)),
      () =>
        Effect.sync(() => {
          if (travao === novo) definirTravaoDasRegras(undefined);
        }),
    );
  }),
);

/** What is looked at before a tool runs, and what an assistant's turn has to respect to start. */
export const layerTravao = Layer.merge(layerDasRegras, Politica.layer);
