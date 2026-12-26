// JOCA: ROT — OpenAI Responses com saída estruturada, o modelo mais barato.
// verificado 2026-12-23: https://developers.openai.com/api/docs/models/gpt-6-luna, que substitui o
// gpt-5-nano, desligado a 2026-12-11 (https://developers.openai.com/api/docs/deprecations).
// https://developers.openai.com/api/reference/resources/responses/methods/create (store: false).
import * as Effect from "effect/Effect";
import { HttpClientRequest } from "effect/http";

import type { PedidoDeDecisao } from "../tipos.ts";
import {
  campo,
  comGasto,
  contagem,
  erroDoAdaptador,
  esquemaJson,
  lerRespostasDeTexto,
  pedirJson,
  respostasOuFalha,
  textoParaLlm,
  unidades,
} from "./pedido.ts";

export const OPENAI_URL = "https://api.openai.com/v1/responses";
export const OPENAI_MODELO = "gpt-6-luna";

const corpoOpenAi = (pedido: PedidoDeDecisao) => ({
  model: OPENAI_MODELO,
  input: [
    { role: "system", content: "You make one small decision for an assistant. Reply only JSON." },
    { role: "user", content: textoParaLlm(pedido) },
  ],
  text: {
    format: {
      type: "json_schema",
      name: "joca_decision",
      strict: true,
      schema: esquemaJson(pedido.perguntas),
    },
  },
  store: false,
});

/** The text of the first `message` output; a refusal is a failure. */
function textoDaOpenAi(json: unknown): { texto: string } | { falha: "recusa" | "forma" } {
  const output = campo(json, "output");
  if (!Array.isArray(output)) return { falha: "forma" };
  const mensagem = output.find((item) => campo(item, "type") === "message");
  const conteudo = campo(mensagem, "content");
  if (!Array.isArray(conteudo)) return { falha: "forma" };
  if (conteudo.some((parte) => campo(parte, "type") === "refusal")) return { falha: "recusa" };
  const texto = campo(
    conteudo.find((parte) => campo(parte, "type") === "output_text"),
    "text",
  );
  return typeof texto === "string" ? { texto } : { falha: "forma" };
}

function gastoDaOpenAi(json: unknown) {
  const uso = campo(json, "usage");
  return {
    modelo: OPENAI_MODELO,
    units: unidades({
      entrada: contagem(uso, "input_tokens"),
      cache: contagem(campo(uso, "input_tokens_details"), "cached_tokens"),
      saida: contagem(uso, "output_tokens"),
    }),
  };
}

export const decidirComOpenAi = (pedido: PedidoDeDecisao, chave: string) =>
  pedirJson(
    "openai",
    OPENAI_MODELO,
    HttpClientRequest.post(OPENAI_URL).pipe(
      HttpClientRequest.bearerToken(chave),
      HttpClientRequest.bodyJsonUnsafe(corpoOpenAi(pedido)),
    ),
  ).pipe(
    Effect.flatMap((json) => {
      const lido = textoDaOpenAi(json);
      return comGasto(gastoDaOpenAi(json))(
        "falha" in lido
          ? Effect.fail(erroDoAdaptador("openai", lido.falha))
          : respostasOuFalha("openai", lerRespostasDeTexto(pedido.perguntas, lido.texto)),
      );
    }),
  );
