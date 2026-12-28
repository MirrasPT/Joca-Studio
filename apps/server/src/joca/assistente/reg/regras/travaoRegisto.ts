// JOCA: REG — o travão das regras, registado num módulo para o `/mcp` e o adaptador do Claude o
// lerem sem dependerem de mais um serviço (como a porta das rotinas, portaRegisto.ts). Sem
// registo, o T3 corre como sempre. As promessas nunca rejeitam: uma falha trava.
import type { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { regraDoGithub } from "../../../github/regraRegisto.ts";
import * as JocaPermissoes from "../../../permissoes/JocaPermissoes.ts";
import * as Politica from "../../../permissoes/politicaLayer.ts";
import { FERRAMENTAS_DE_TERMINAL } from "./classificar.ts";
import {
  type AcaoParaODono,
  JocaRegras,
  type PedidoAoTravao,
  type VereditoDoTravao,
} from "../tipos.ts";

export interface TravaoDasRegras {
  readonly decidir: (pedido: PedidoAoTravao) => Promise<VereditoDoTravao>;
  readonly observar: (pedido: PedidoAoTravao, resultado: unknown) => void;
  /**
   * The call ended, or went on in the background (`continua`). Without a chat: what it had left
   * there ended.
   */
  readonly acabou: (threadId: ThreadId | null, chamada: string, continua: boolean) => Promise<void>;
  /** This call of a subagent is over: Claude said so, or its process is gone. */
  readonly subagenteParou?: (chamada: string) => Promise<void>;
  readonly pedirAoDono: (pedido: PedidoAoTravao, acao: AcaoParaODono) => Promise<VereditoDoTravao>;
}

const BLOQUEIO_SEM_RESPOSTA: VereditoDoTravao = {
  _tag: "Bloquear",
  motivo: "As regras do JOCA não responderam; tenta mais tarde.",
};

let travao: TravaoDasRegras | undefined;

export const definirTravaoDasRegras = (novo: TravaoDasRegras | undefined): void => {
  travao = novo;
};

export const travaoDasRegras = (): TravaoDasRegras | undefined => travao;

const layerDasRegras = Layer.effectDiscard(
  Effect.gen(function* () {
    const regras = yield* JocaRegras;
    const permissoes = yield* JocaPermissoes.JocaPermissoes;
    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
    const novo: TravaoDasRegras = {
      decidir: (pedido) =>
        runPromise(
          regras.decidir(pedido).pipe(
            Effect.tap(({ _tag }) =>
              _tag === "Permitir" &&
              pedido.chamada !== undefined &&
              FERRAMENTAS_DE_TERMINAL.has(pedido.ferramenta)
                ? (regraDoGithub()?.comandoComecou(pedido.threadId, pedido.chamada) ?? Effect.void)
                : Effect.void,
            ),
            Effect.catchCause((cause) =>
              Effect.logWarning("JOCA's rules failed; blocking the call", {
                ferramenta: pedido.ferramenta,
                cause,
              }).pipe(Effect.as(BLOQUEIO_SEM_RESPOSTA)),
            ),
          ),
        ).catch(() => BLOQUEIO_SEM_RESPOSTA),
      pedirAoDono: (pedido, acao) =>
        runPromise(regras.pedirAoDono(pedido, acao)).catch(() => BLOQUEIO_SEM_RESPOSTA),
      acabou: (threadId, chamada, continua) =>
        runPromise(
          Effect.andThen(
            permissoes.comandoAcabou(chamada, continua),
            regraDoGithub()?.comandoAcabou(threadId, chamada, continua) ?? Effect.void,
          ),
        ).catch(() => undefined),
      subagenteParou: (chamada) =>
        runPromise(permissoes.comandoParou(chamada)).catch(() => undefined),
      observar: (pedido, resultado) => {
        runPromise(
          regras
            .observar(pedido, resultado)
            .pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("JOCA's rules could not read a tool result", { cause }),
              ),
            ),
        ).catch(() => undefined);
      },
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => definirTravaoDasRegras(novo)),
      () =>
        Effect.sync(() => {
          if (travao === novo) definirTravaoDasRegras(undefined);
        }),
    );
  }),
);

/** The brake on each tool call, and what limits an assistant's turn before it starts. */
export const layerTravao = Layer.merge(layerDasRegras, Politica.layer);
