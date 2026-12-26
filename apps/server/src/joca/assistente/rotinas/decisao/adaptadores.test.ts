import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http";

import * as ProviderRegistry from "../../../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../../../serverSettings.ts";
import * as TextGeneration from "../../../../textGeneration/TextGeneration.ts";
import { decidirComGemini, GEMINI_URL } from "./gemini.ts";
import { decidirComJev, JEV_URL } from "./jev.ts";
import { decidirComOpenAi, OPENAI_URL } from "./openai.ts";
import { decidirPeloPlano, JOCA_HAIKU, modeloDoPlano } from "./plano.ts";

const CHAVE = "sk-TESTE-123";
const pedido = {
  estado: "A page changed.",
  perguntas: {
    camada: { pergunta: "What now?", opcoes: { nada: "Skip.", avisar: "Tell the owner." } },
  },
};

interface Pedido {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

const corpo = (request: HttpClientRequest.HttpClientRequest): unknown =>
  request.body._tag === "Uint8Array"
    ? JSON.parse(new TextDecoder().decode(request.body.body))
    : null;

const servidor = (resposta: () => Response, pedidos: Pedido[]) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      pedidos.push({ url: request.url, headers: request.headers, body: corpo(request) });
      return Effect.succeed(HttpClientResponse.fromWeb(request, resposta()));
    }),
  );

const ADAPTADORES = [
  [
    "jev",
    decidirComJev,
    {
      model: "jev-1.16.0",
      answers: { camada: { choice: "avisar", confidence: 0.9 } },
      usage: { input_tokens: 120, output_tokens: 8 },
    },
  ],
  [
    "openai",
    decidirComOpenAi,
    {
      output: [
        { type: "reasoning" },
        { type: "message", content: [{ type: "output_text", text: '{"camada":"avisar"}' }] },
      ],
      usage: {
        input_tokens: 120,
        input_tokens_details: { cached_tokens: 20 },
        output_tokens: 8,
        output_tokens_details: { reasoning_tokens: 3 },
      },
    },
  ],
  ["gemini", decidirComGemini, { output_text: '{"camada":"avisar"}' }],
] as const;

describe("decision adapters", () => {
  it.effect("Jev: posts a choice question with a bearer key and reads answers.<id>.choice", () =>
    Effect.gen(function* () {
      const pedidos: Pedido[] = [];
      const { respostas, gasto } = yield* decidirComJev(pedido, CHAVE).pipe(
        Effect.provide(servidor(() => Response.json(ADAPTADORES[0][2]), pedidos)),
      );
      assert.deepStrictEqual(respostas, { camada: "avisar" });
      assert.deepStrictEqual(gasto, {
        modelo: "jev-1.16.0",
        units: { inputTokens: 120, outputTokens: 8 },
      });
      assert.strictEqual(pedidos[0]!.url, JEV_URL);
      assert.strictEqual(JEV_URL, "https://api.typesafe.ai/v1/systemone");
      assert.strictEqual(pedidos[0]!.headers.authorization, `Bearer ${CHAVE}`);
      assert.deepStrictEqual(pedidos[0]!.body, {
        model: "jev-latest",
        state: "A page changed.",
        questions: {
          camada: {
            type: "choice",
            instructions: "What now?",
            criteria: { nada: "Skip.", avisar: "Tell the owner." },
          },
        },
      });
    }),
  );

  it.effect("OpenAI: Responses with a strict JSON schema and store false", () =>
    Effect.gen(function* () {
      const pedidos: Pedido[] = [];
      const { respostas, gasto } = yield* decidirComOpenAi(pedido, CHAVE).pipe(
        Effect.provide(servidor(() => Response.json(ADAPTADORES[1][2]), pedidos)),
      );
      assert.deepStrictEqual(respostas, { camada: "avisar" });
      assert.deepStrictEqual(gasto, {
        modelo: "gpt-6-luna",
        units: { inputTokens: 120, outputTokens: 8, cachedInputTokens: 20 },
      });
      assert.strictEqual(pedidos[0]!.url, "https://api.openai.com/v1/responses");
      assert.strictEqual(OPENAI_URL, pedidos[0]!.url);
      assert.strictEqual(pedidos[0]!.headers.authorization, `Bearer ${CHAVE}`);
      const body = pedidos[0]!.body as Record<string, unknown>;
      assert.strictEqual(body.model, "gpt-6-luna");
      assert.strictEqual(body.store, false);
      assert.deepStrictEqual(body.text, {
        format: {
          type: "json_schema",
          name: "joca_decision",
          strict: true,
          schema: {
            type: "object",
            properties: { camada: { type: "string", enum: ["nada", "avisar"] } },
            required: ["camada"],
            additionalProperties: false,
          },
        },
      });
    }),
  );

  it.effect("OpenAI: a refusal is a failure", () =>
    Effect.gen(function* () {
      const erro = yield* decidirComOpenAi(pedido, CHAVE).pipe(
        Effect.flip,
        Effect.provide(
          servidor(
            () =>
              Response.json({
                output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }],
              }),
            [],
          ),
        ),
      );
      assert.strictEqual(erro.motivo, "recusa");
    }),
  );

  it.effect("Gemini: Interactions with the key in x-goog-api-key and a JSON response_format", () =>
    Effect.gen(function* () {
      const pedidos: Pedido[] = [];
      const { respostas, gasto } = yield* decidirComGemini(pedido, CHAVE).pipe(
        Effect.provide(
          servidor(
            () =>
              Response.json({
                steps: [
                  { content: [{ text: "thinking" }] },
                  { content: [{ type: "text", text: '{"camada":"nada"}' }] },
                ],
                usage: {
                  total_input_tokens: 120,
                  total_cached_tokens: 20,
                  total_output_tokens: 8,
                  total_thought_tokens: 3,
                },
              }),
            pedidos,
          ),
        ),
      );
      assert.deepStrictEqual(respostas, { camada: "nada" });
      assert.deepStrictEqual(gasto, {
        modelo: "gemini-2.5-flash-lite",
        units: { inputTokens: 120, outputTokens: 11, cachedInputTokens: 20 },
      });
      assert.strictEqual(
        pedidos[0]!.url,
        "https://generativelanguage.googleapis.com/v1beta/interactions",
      );
      assert.strictEqual(GEMINI_URL, pedidos[0]!.url);
      assert.strictEqual(pedidos[0]!.headers["x-goog-api-key"], CHAVE);
      assert.isUndefined(pedidos[0]!.headers.authorization);
      const body = pedidos[0]!.body as Record<string, unknown>;
      assert.strictEqual(body.model, "gemini-2.5-flash-lite");
      assert.strictEqual(body.store, false);
      assert.deepInclude(body.response_format as object, {
        type: "text",
        mime_type: "application/json",
      });
    }),
  );

  it.effect("Gemini: an unknown response shape fails", () =>
    Effect.gen(function* () {
      const erro = yield* decidirComGemini(pedido, CHAVE).pipe(
        Effect.flip,
        Effect.provide(servidor(() => Response.json({ candidates: [] }), [])),
      );
      assert.strictEqual(erro.motivo, "forma");
    }),
  );

  it.effect.each(ADAPTADORES)(
    "%s: the key never goes in the URL, and a 401 echoing it stays out of the error",
    ([, decidir]) =>
      Effect.gen(function* () {
        const pedidos: Pedido[] = [];
        const erro = yield* decidir(pedido, CHAVE).pipe(
          Effect.flip,
          Effect.provide(
            servidor(
              () => new Response(`{"error":"invalid key ${CHAVE}"}`, { status: 401 }),
              pedidos,
            ),
          ),
        );
        assert.notInclude(pedidos[0]!.url, CHAVE);
        assert.strictEqual(erro.motivo, "http");
        assert.strictEqual(erro.estado, 401);
        assert.notInclude(erro.message, CHAVE);
        assert.notInclude(JSON.stringify(erro), CHAVE);
      }),
  );
});

const claude = {
  instanceId: ProviderInstanceId.make("claude-casa"),
  driver: "claudeAgent",
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
};
const textGenerationSelection = { instanceId: ProviderInstanceId.make("codex"), model: "luna" };

describe("plano", () => {
  it("picks Haiku on an enabled Claude, else the settings' text model", () => {
    const providers = [claude] as unknown as Parameters<typeof modeloDoPlano>[0];
    assert.deepStrictEqual(modeloDoPlano(providers, textGenerationSelection), {
      instanceId: claude.instanceId,
      model: JOCA_HAIKU,
    });
    const desligado = [{ ...claude, enabled: false }] as unknown as Parameters<
      typeof modeloDoPlano
    >[0];
    assert.deepStrictEqual(
      modeloDoPlano(desligado, textGenerationSelection),
      textGenerationSelection,
    );
  });

  it.effect("asks claude-haiku-5-5 through the transcription operation and reads the JSON", () =>
    Effect.gen(function* () {
      const pedidos: TextGeneration.TranscriptionPostProcessingInput[] = [];
      const respostas = yield* decidirPeloPlano(pedido).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(TextGeneration.TextGeneration, {
              generateTranscriptionPostProcessing: (
                input: TextGeneration.TranscriptionPostProcessingInput,
              ) =>
                Effect.sync(() => {
                  pedidos.push(input);
                  return { transcription: '{"camada":"nada"}' };
                }),
            } as unknown as TextGeneration.TextGeneration["Service"]),
            Layer.succeed(ProviderRegistry.ProviderRegistry, {
              getProviders: Effect.succeed([claude]),
            } as unknown as ProviderRegistry.ProviderRegistry["Service"]),
            ServerSettings.layerTest({ textGenerationModelSelection: textGenerationSelection }),
            NodeServices.layer,
          ),
        ),
      );
      assert.deepStrictEqual(respostas, { camada: "nada" });
      assert.deepStrictEqual(pedidos[0]!.modelSelection, {
        instanceId: claude.instanceId,
        model: "claude-haiku-5-5",
      });
      assert.include(pedidos[0]!.prompt, "transcription field");
      assert.include(pedidos[0]!.cwd, "joca-decisao-");
    }),
  );
});
