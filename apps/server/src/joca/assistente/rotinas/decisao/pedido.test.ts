import { assert, describe, it } from "@effect/vitest";
import * as Result from "effect/Result";

import { esquemaJson, lerRespostas, lerRespostasDeTexto, textoParaLlm } from "./pedido.ts";

const perguntas = {
  camada: {
    pergunta: "What should happen?",
    opcoes: { nada: "Skip.", avisar: "Tell the owner.", joca: "Call the assistant." },
  },
  urgente: { pergunta: "Is it urgent?", opcoes: { sim: "Yes.", nao: "No." } },
};

describe("pedido", () => {
  it("builds a strict schema with one enum per question", () => {
    assert.deepStrictEqual(esquemaJson(perguntas), {
      type: "object",
      properties: {
        camada: { type: "string", enum: ["nada", "avisar", "joca"] },
        urgente: { type: "string", enum: ["sim", "nao"] },
      },
      required: ["camada", "urgente"],
      additionalProperties: false,
    });
  });

  it("names the state, every question and option, and asks for JSON only", () => {
    const texto = textoParaLlm({ estado: "a page changed", perguntas });
    for (const parte of [
      "<state>\na page changed\n</state>",
      "- camada: What should happen?",
      '"avisar": Tell the owner.',
      'Reply only JSON: {"camada": "<option>", "urgente": "<option>"}',
    ]) {
      assert.include(texto, parte);
    }
  });

  it("reads answers that are among the options", () => {
    const lido = lerRespostas(perguntas, { camada: "joca", urgente: "nao" });
    assert.deepStrictEqual(Result.getOrThrow(lido), { camada: "joca", urgente: "nao" });
  });

  it.each([
    ["an answer outside the options", { camada: "aprovar", urgente: "nao" }],
    ["a missing answer", { camada: "nada" }],
    ["an inherited key", { camada: "toString", urgente: "nao" }],
    ["an array", ["nada"]],
  ])("fails on %s", (_rotulo, json) => {
    assert.isTrue(Result.isFailure(lerRespostas(perguntas, json)));
  });

  it("reads JSON inside a code fence and fails on prose", () => {
    const lido = lerRespostasDeTexto(
      perguntas,
      '```json\n{"camada": "nada", "urgente": "sim"}\n```',
    );
    assert.deepStrictEqual(Result.getOrThrow(lido), { camada: "nada", urgente: "sim" });
    assert.isTrue(Result.isFailure(lerRespostasDeTexto(perguntas, "Skip it.")));
  });
});
