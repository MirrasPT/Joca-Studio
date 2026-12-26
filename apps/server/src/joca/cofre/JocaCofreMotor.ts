// JOCA: COFRE-SRV — o trabalhador do cofre, como reg/JocaRegMotor.ts. Ao arrancar: fecha os
// pagamentos que um reinício deixou a meio, regista as ligações (logins e executor para o
// navegador; cartões, retoma e detetor para o REG) e, a cada 60 s, expira pedidos e inscrições.
import {
  type AuthEnvironmentScope,
  AuthSettingsWriteScope,
  type JocaApproverDecideInput,
  type JocaApproverEnrollInput,
  type JocaApproverReadInput,
  type JocaApproverRemoveInput,
  type JocaPaymentDecideInput,
  type JocaPaymentReadInput,
  type JocaVaultCardAddInput,
  type JocaVaultCardRemoveInput,
  type JocaVaultCardUpdateInput,
  JocaVaultError,
  type JocaVaultHostSetInput,
  type JocaVaultStatus,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";

import { forkParked } from "../../serverActivation.ts";
import * as JocaRegMotor from "../assistente/reg/JocaRegMotor.ts";
import {
  definirDetetorDeCartoes,
  definirFonteDeCartoes,
  definirRetomaDePagamentos,
} from "../assistente/reg/limites/ligacoes.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import { tudoParado } from "../copias/espera.ts";
import * as JocaCopias from "../copias/JocaCopias.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as JocaCofreLayer from "./JocaCofre.ts";
import { fazerEspera } from "./espera.ts";
import {
  definirAcessoRetirado,
  definirEsperaDaCasa,
  definirExecutorDoCofre,
  definirFonteDeLogins,
} from "./ligacoes.ts";
import * as JocaPagamentosLayer from "./pagamentos/JocaPagamentos.ts";
import {
  type ExecutorDoCofre,
  type FonteDeLogins,
  JocaCofre,
  JocaPagamentos,
  type LoginParaPreencher,
} from "./tipos.ts";

const VARREDURA = Duration.seconds(60);

/** The vault and the payments, built once and shared by /mcp, the WebSocket and this worker. */
export const layerServicos = Layer.merge(JocaPagamentosLayer.layer, JocaCopias.layer).pipe(
  Layer.provideMerge(JocaCofreLayer.layer),
  Layer.provide(JocaRegMotor.layerServicos),
  Layer.provide(JocaAvisos.layer),
);

/** The server's vault for a WebSocket connection; a test server without it builds its own. */
export const servicosDaLigacao = Effect.gen(function* () {
  const cofre = yield* Effect.serviceOption(JocaCofre);
  const pagamentos = yield* Effect.serviceOption(JocaPagamentos);
  const copias = yield* Effect.serviceOption(JocaCopias.JocaCopias);
  if (Option.isNone(cofre) || Option.isNone(pagamentos) || Option.isNone(copias)) {
    return layerServicos;
  }
  const partilhados: typeof layerServicos = Layer.mergeAll(
    Layer.succeed(JocaCofre, cofre.value),
    Layer.succeed(JocaPagamentos, pagamentos.value),
    Layer.succeed(JocaCopias.JocaCopias, copias.value),
  );
  return partilhados;
});

const INDISPONIVEL: LoginParaPreencher = { ok: false, reason: "unavailable" };

const SEM_COFRE = new JocaVaultError({
  reason: "unavailable",
  detail: "The vault is not available on this server.",
});

/** The twelve WebSocket methods, thin over the services; without them (a test server) each refuses. */
export const rpcDoCofre = Effect.fn("JocaCofreMotor.rpcDoCofre")(function* (
  scopes: ReadonlyArray<AuthEnvironmentScope>,
) {
  const gere = scopes.includes(AuthSettingsWriteScope);
  /** The list of what to change names entries and sites: only for who may change the vault. */
  const semLista = ({ toChange: _, ...status }: JocaVaultStatus): JocaVaultStatus => status;
  const cofre = Option.getOrUndefined(yield* Effect.serviceOption(JocaCofre));
  const pagamentos = Option.getOrUndefined(yield* Effect.serviceOption(JocaPagamentos));
  const comCofre = <A>(
    run: (servico: JocaCofre["Service"]) => Effect.Effect<A, JocaVaultError>,
  ): Effect.Effect<A, JocaVaultError> =>
    cofre === undefined ? Effect.fail(SEM_COFRE) : run(cofre);
  const comPagamentos = <A>(
    run: (servico: JocaPagamentos["Service"]) => Effect.Effect<A, JocaVaultError>,
  ): Effect.Effect<A, JocaVaultError> =>
    pagamentos === undefined ? Effect.fail(SEM_COFRE) : run(pagamentos);
  return {
    [WS_METHODS.jocaVaultStatus]: () =>
      comCofre((servico) => (gere ? servico.estado : servico.estado.pipe(Effect.map(semLista)))),
    [WS_METHODS.jocaVaultHostSet]: (input: JocaVaultHostSetInput) =>
      comCofre((servico) => servico.definirHost(input.host)),
    // JOCA: JOCA-CASA
    [WS_METHODS.jocaHomeSet]: (input: JocaVaultHostSetInput) =>
      comCofre((servico) => servico.definirCasa(input.host)),
    [WS_METHODS.jocaVaultCardsList]: () =>
      comCofre((servico) => servico.cartoes.pipe(Effect.map((cards) => ({ cards })))),
    [WS_METHODS.jocaVaultCardAdd]: (input: JocaVaultCardAddInput) =>
      comCofre((servico) => servico.juntarCartao(input)),
    [WS_METHODS.jocaVaultCardUpdate]: (input: JocaVaultCardUpdateInput) =>
      comCofre((servico) => servico.mudarCartao(input)),
    [WS_METHODS.jocaVaultCardRemove]: (input: JocaVaultCardRemoveInput) =>
      comCofre((servico) => servico.tirarCartao(input).pipe(Effect.as({}))),
    [WS_METHODS.jocaPaymentRead]: (input: JocaPaymentReadInput) =>
      comPagamentos((servico) => servico.ler(input.paymentId)),
    [WS_METHODS.jocaPaymentDecide]: (input: JocaPaymentDecideInput) =>
      comPagamentos((servico) => servico.decidir(input)),
    [WS_METHODS.jocaApproverEnroll]: (input: JocaApproverEnrollInput) =>
      comCofre((servico) => servico.inscrever(input)),
    [WS_METHODS.jocaApproverRead]: (input: JocaApproverReadInput) =>
      comCofre((servico) => servico.lerInscricao(input.enrollmentId)),
    [WS_METHODS.jocaApproverDecide]: (input: JocaApproverDecideInput) =>
      comCofre((servico) => servico.decidirInscricao(input)),
    [WS_METHODS.jocaApproverRemove]: (input: JocaApproverRemoveInput) =>
      comCofre((servico) => servico.tirarAprovador(input.id)),
  };
});

export const make = Effect.gen(function* () {
  const cofre = yield* JocaCofre;
  const pagamentos = yield* JocaPagamentos;
  const copias = yield* JocaCopias.JocaCopias;
  const espera = fazerEspera(
    cofre,
    yield* JocaAvisos.JocaAvisos,
    yield* ThreadManagementService.ThreadManagementService,
    tudoParado(yield* Effect.serviceOption(SqlClient.SqlClient)),
  );

  const varrer = Effect.all([pagamentos.varrer, cofre.varrerInscricoes, cofre.varrerMudancas], {
    discard: true,
  }).pipe(Effect.catchCause((cause) => Effect.logWarning("JOCA vault sweep failed", { cause })));

  const start = Effect.fn("JocaCofreMotor.start")(function* () {
    yield* pagamentos.arrancar;
    yield* copias.arrancar;
    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
    const executor: ExecutorDoCofre = (pedido) =>
      runPromise(cofre.executar(pedido)).catch(() => ({ ok: false, motivo: "indisponivel" }));
    const fonte: FonteDeLogins = (pedido) =>
      executor({ op: "paraPreencher", ...pedido }).then((resposta) =>
        resposta.ok ? (resposta.valor as LoginParaPreencher) : INDISPONIVEL,
      );
    const cartoes = () =>
      cofre.cartoes.pipe(
        Effect.map((lista) =>
          lista.map((cartao) => ({ id: cartao.id, label: cartao.label, last4: cartao.last4 })),
        ),
        Effect.orElseSucceed(() => []),
      );
    const detetor = (texto: string) => cofre.contemCartaoGuardado(texto);
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        definirExecutorDoCofre(executor);
        definirFonteDeLogins(fonte);
        definirFonteDeCartoes(cartoes);
        definirRetomaDePagamentos(pagamentos.retomar);
        definirDetetorDeCartoes(detetor);
        definirAcessoRetirado((nomes) =>
          runPromise(cofre.acessoRetirado(nomes)).catch(() => undefined),
        );
        definirEsperaDaCasa({
          esperar: (threadId) => runPromise(espera.esperar(threadId)).catch(() => null),
          acabar: (threadId) => runPromise(espera.acabar(threadId)).catch(() => undefined),
        });
      }),
      () =>
        Effect.sync(() => {
          definirExecutorDoCofre(undefined);
          definirFonteDeLogins(undefined);
          definirFonteDeCartoes(undefined);
          definirRetomaDePagamentos(undefined);
          definirDetetorDeCartoes(undefined);
          definirAcessoRetirado(undefined);
          definirEsperaDaCasa(undefined);
        }),
    );
    yield* forkParked(varrer.pipe(Effect.repeat(Schedule.spaced(VARREDURA))));
    // Apart: asking a machine that is off takes as long as the link waits.
    yield* forkParked(espera.varrer.pipe(Effect.repeat(Schedule.spaced(VARREDURA))));
    yield* forkParked(cofre.varrerMaquinas.pipe(Effect.repeat(Schedule.spaced(VARREDURA))));
    // Apart: a big backup takes minutes and payments must still expire meanwhile.
    yield* forkParked(copias.varrer.pipe(Effect.repeat(Schedule.spaced(VARREDURA))));
  });

  return { start, varrer };
});
