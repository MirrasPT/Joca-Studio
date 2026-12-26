// JOCA: ROT — Gemini Interactions com saída estruturada (verificado 2026-11-30:
// https://aistudio.google.com/docs/structured-output, /docs/interactions e /docs/pricing).
// A forma crua da resposta (output_text / steps) não está documentada: outra forma é falha
// e o modelo de decisão cai no plano.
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

export const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
export const GEMINI_MODELO = "gemini-2.5-flash-lite";

const corpoGemini = (pedido: PedidoDeDecisao) => ({
  model: GEMINI_MODELO,
  input: textoParaLlm(pedido),
  response_format: {
    type: "text",
    mime_type: "application/json",
    schema: esquemaJson(pedido.perguntas),
  },
  store: false,
});

/** `output_text` when present, else the text of the last step that has some. */
function textoDoGemini(json: unknown): string | null {
  const direto = campo(json, "output_text");
  if (typeof direto === "string") return direto;
  const passos = campo(json, "steps");
  if (!Array.isArray(passos)) return null;
  for (const passo of [...passos].reverse()) {
    const conteudo = campo(passo, "content");
    if (!Array.isArray(conteudo)) continue;
    const textos = conteudo
      .map((parte) => campo(parte, "text"))
      .filter((texto): texto is string => typeof texto === "string");
    if (textos.length > 0) return textos.join("");
  }
  return null;
}

/** Thinking comes apart from the answer and costs the same as it. */
function gastoDoGemini(json: unknown) {
  const uso = campo(json, "usage");
  const saida = contagem(uso, "total_output_tokens");
  return {
    modelo: GEMINI_MODELO,
    units: unidades({
      entrada: contagem(uso, "total_input_tokens"),
      cache: contagem(uso, "total_cached_tokens"),
      saida: saida === undefined ? undefined : saida + (contagem(uso, "total_thought_tokens") ?? 0),
    }),
  };
}

export const decidirComGemini = (pedido: PedidoDeDecisao, chave: string) =>
  pedirJson(
    "gemini",
    GEMINI_MODELO,
    HttpClientRequest.post(GEMINI_URL).pipe(
      HttpClientRequest.setHeader("x-goog-api-key", chave),
      HttpClientRequest.bodyJsonUnsafe(corpoGemini(pedido)),
    ),
  ).pipe(
    Effect.flatMap((json) => {
      const texto = textoDoGemini(json);
      return comGasto(gastoDoGemini(json))(
        texto === null
          ? Effect.fail(erroDoAdaptador("gemini", "forma"))
          : respostasOuFalha("gemini", lerRespostasDeTexto(pedido.perguntas, texto)),
      );
    }),
  );
