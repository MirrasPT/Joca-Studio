// JOCA: ROT — Jev (TypeSafe), o modelo de decisão por omissão.
// verificado 2026-11-30: https://docs.typesafe.ai/introduction/quickstart.md e
// https://docs.typesafe.ai/primitives/choice.md (POST /v1/systemone, Bearer, perguntas «choice»).
import * as Effect from "effect/Effect";
import { HttpClientRequest } from "effect/http";

import type { PedidoDeDecisao } from "../tipos.ts";
import {
  campo,
  comGasto,
  contagem,
  lerRespostas,
  pedirJson,
  respostasOuFalha,
  unidades,
} from "./pedido.ts";

export const JEV_URL = "https://api.typesafe.ai/v1/systemone";
export const JEV_MODELO = "jev-latest";

const corpoJev = (pedido: PedidoDeDecisao) => ({
  model: JEV_MODELO,
  state: pedido.estado,
  questions: Object.fromEntries(
    Object.entries(pedido.perguntas).map(([id, p]) => [
      id,
      { type: "choice", instructions: p.pergunta, criteria: p.opcoes },
    ]),
  ),
});

/** The answer names the model behind «latest», which is the one with a price. */
function gastoDoJev(json: unknown) {
  const uso = campo(json, "usage");
  const modelo = campo(json, "model");
  return {
    modelo: typeof modelo === "string" && modelo.trim() !== "" ? modelo.trim() : JEV_MODELO,
    units: unidades({
      entrada: contagem(uso, "input_tokens"),
      saida: contagem(uso, "output_tokens"),
    }),
  };
}

export const decidirComJev = (pedido: PedidoDeDecisao, chave: string) =>
  pedirJson(
    "jev",
    JEV_MODELO,
    HttpClientRequest.post(JEV_URL).pipe(
      HttpClientRequest.bearerToken(chave),
      HttpClientRequest.bodyJsonUnsafe(corpoJev(pedido)),
    ),
  ).pipe(
    Effect.flatMap((json) => {
      const answers = campo(json, "answers");
      const escolhas = Object.fromEntries(
        Object.keys(pedido.perguntas).map((id) => [id, campo(campo(answers, id), "choice")]),
      );
      return comGasto(gastoDoJev(json))(
        respostasOuFalha("jev", lerRespostas(pedido.perguntas, escolhas)),
      );
    }),
  );
