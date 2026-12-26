// JOCA: ROT — o modelo de decisão das rotinas: o fornecedor escolhido nas Definições, ou o plano.
// Sem chave no ServerSecretStore, ou com erro do externo, cai no modelo do plano; nunca falha.
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ServerSecretStore from "../../../../auth/ServerSecretStore.ts";
import * as ServerSettings from "../../../../serverSettings.ts";
import { abrirConta } from "../../../gasto/conta.ts";
import * as JocaGasto from "../../../gasto/JocaGasto.ts";
import {
  JOCA_SECRET_NAMES,
  type FonteDeDecisao,
  type PedidoDeDecisao,
  type RespostaDeDecisao,
} from "../tipos.ts";
import { decidirComGemini, GEMINI_MODELO } from "./gemini.ts";
import { decidirComJev, JEV_MODELO } from "./jev.ts";
import { decidirComOpenAi, OPENAI_MODELO } from "./openai.ts";
import { decidirPeloPlano } from "./plano.ts";

export class ModeloDeDecisao extends Context.Service<
  ModeloDeDecisao,
  {
    readonly decidir: (pedido: PedidoDeDecisao) => Effect.Effect<RespostaDeDecisao>;
    readonly efetivo: Effect.Effect<FonteDeDecisao>;
  }
  // oxlint-disable-next-line effecttsgo/deterministic-keys -- o id é o literal do contrato ROT.
>()("t3/joca/assistente/rotinas/ModeloDeDecisao") {}

const EXTERNOS = {
  jev: { perguntar: decidirComJev, modelo: JEV_MODELO },
  openai: { perguntar: decidirComOpenAi, modelo: OPENAI_MODELO },
  gemini: { perguntar: decidirComGemini, modelo: GEMINI_MODELO },
};
type Externo = keyof typeof EXTERNOS;

const make = Effect.gen(function* () {
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const gasto = yield* JocaGasto.JocaGasto;
  const random = yield* SecureRandom.SecureRandom;
  const contexto = yield* Effect.context<
    | Effect.Services<ReturnType<typeof decidirComJev>>
    | Effect.Services<ReturnType<typeof decidirPeloPlano>>
  >();

  const escolhaExterna: Effect.Effect<{ readonly fonte: Externo; readonly chave: string } | null> =
    Effect.gen(function* () {
      const settings = yield* settingsService.getSettings;
      const escolhido = settings.jocaDecisionProvider;
      if (escolhido === "plan") return null;
      const guardado = yield* secrets.get(JOCA_SECRET_NAMES[escolhido]);
      if (Option.isNone(guardado)) return null;
      const chave = new TextDecoder().decode(guardado.value).trim();
      return chave.length === 0 ? null : { fonte: escolhido, chave };
    }).pipe(Effect.orElseSucceed(() => null));

  /** Null when the cap, or the chosen provider, sends this decision to the plan's model. */
  const decidirFora = Effect.fn("ModeloDeDecisao.decidirFora")(function* (
    pedido: PedidoDeDecisao,
    { fonte, chave }: { readonly fonte: Externo; readonly chave: string },
  ) {
    const { perguntar, modelo } = EXTERNOS[fonte];
    const usageId = `decision:${fonte}:${yield* random.uuidV4().pipe(Effect.orDie)}`;
    const conta = yield* abrirConta(gasto, {
      usageId,
      feature: "decision",
      billing: "paid",
      provider: fonte,
      model: modelo,
      ...(pedido.routineId === undefined ? {} : { routineId: pedido.routineId }),
    }).pipe(Effect.result);
    if (conta._tag === "Failure") {
      return conta.failure.fallbackToFree
        ? null
        : ({ _tag: "Falhou", detalhe: "Monthly spend budget reached.", fonte } as const);
    }
    // Cancelled from here on, the provider may still charge for it.
    conta.success.anotar({ units: {} });
    const resposta = yield* perguntar(pedido, chave).pipe(
      Effect.provideContext(contexto),
      Effect.result,
    );
    const usado = resposta._tag === "Success" ? resposta.success.gasto : resposta.failure.gasto;
    conta.success.anotar(usado === undefined ? null : { model: usado.modelo, units: usado.units });
    if (resposta._tag === "Success") {
      return { _tag: "Ok", respostas: resposta.success.respostas, fonte } as const;
    }
    yield* Effect.logWarning("JOCA decision provider failed; using the plan's model", {
      fonte,
      motivo: resposta.failure.motivo,
      estado: resposta.failure.estado,
    });
    return null;
  }, Effect.scoped);

  const decidir = Effect.fn("ModeloDeDecisao.decidir")(function* (pedido: PedidoDeDecisao) {
    const externo = yield* escolhaExterna;
    const fora = externo === null ? null : yield* decidirFora(pedido, externo);
    if (fora !== null) return fora;
    const plano = yield* decidirPeloPlano(pedido).pipe(
      Effect.provideContext(contexto),
      Effect.result,
    );
    if (plano._tag === "Failure") {
      return { _tag: "Falhou", detalhe: plano.failure.message, fonte: "plano" } as const;
    }
    return { _tag: "Ok", respostas: plano.success, fonte: "plano" } as const;
  });

  return ModeloDeDecisao.of({
    decidir,
    efetivo: escolhaExterna.pipe(Effect.map((externo) => externo?.fonte ?? "plano")),
  });
});

export const layer = Layer.effect(ModeloDeDecisao, make);
