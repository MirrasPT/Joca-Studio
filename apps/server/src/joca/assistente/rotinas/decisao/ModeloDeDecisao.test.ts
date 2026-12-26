import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  type JocaDecisionProvider,
  type JocaMonthlyBudget,
  ProviderInstanceId,
  ScheduledTaskId,
  TextGenerationError,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ServerSecretStore from "../../../../auth/ServerSecretStore.ts";
import { runMigrations } from "../../../../persistence/Migrations.ts";
import * as ProviderRegistry from "../../../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../../../serverSettings.ts";
import * as TextGeneration from "../../../../textGeneration/TextGeneration.ts";
import * as JocaGasto from "../../../gasto/JocaGasto.ts";
import * as JocaAvisos from "../avisos/JocaAvisos.ts";
import { JOCA_SECRET_NAMES } from "../tipos.ts";
import { layer, ModeloDeDecisao } from "./ModeloDeDecisao.ts";
import { layerPrices } from "../../../../../testkit/JocaGastoLedger.ts";

const CHAVE = "sk-TESTE-123";
const claude = {
  instanceId: ProviderInstanceId.make("claude-casa"),
  driver: "claudeAgent",
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
};
const textGenerationSelection = { instanceId: ProviderInstanceId.make("codex"), model: "luna" };
const pedido = {
  estado: "A page changed.",
  perguntas: { camada: { pergunta: "What now?", opcoes: { nada: "Skip.", avisar: "Tell." } } },
};

interface Cenario {
  readonly escolhido: JocaDecisionProvider;
  readonly segredos?: Readonly<Record<string, string>>;
  /** "never": it is still thinking when the person gives up. */
  readonly http?: () => Response | "never";
  readonly providers?: ReadonlyArray<unknown>;
  readonly teto?: JocaMonthlyBudget;
  readonly plano?: () => Effect.Effect<{ transcription: string }, TextGenerationError>;
}

const montar = (cenario: Cenario) => {
  const pensa = Deferred.makeUnsafe<void>();
  const chamadas = { http: 0, plano: [] as TextGeneration.TranscriptionPostProcessingInput[] };
  const camada = layer.pipe(
    Layer.provideMerge(JocaGasto.layer),
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(JocaAvisos.JocaAvisos, {
          criar: () => Effect.void,
        } as unknown as JocaAvisos.JocaAvisos["Service"]),
        Layer.effectDiscard(runMigrations()),
        layerPrices(),
      ),
    ),
    Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
    Layer.provide(
      Layer.mergeAll(
        ServerSettings.layerTest({
          jocaDecisionProvider: cenario.escolhido,
          textGenerationModelSelection: textGenerationSelection,
          ...(cenario.teto === undefined
            ? {}
            : {
                jocaPerson: {
                  jocaMonthlyBudget: {
                    value: JSON.stringify(cenario.teto),
                    revision: 1,
                    updatedAt: "2026-12-01T00:00:00.000Z",
                  },
                },
              }),
        }),
        Layer.succeed(ServerSecretStore.ServerSecretStore, {
          get: (nome: string) =>
            Effect.succeed(
              cenario.segredos?.[nome] === undefined
                ? Option.none()
                : Option.some(new TextEncoder().encode(cenario.segredos[nome])),
            ),
        } as unknown as ServerSecretStore.ServerSecretStore["Service"]),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) => {
            chamadas.http += 1;
            const resposta = cenario.http?.() ?? new Response("down", { status: 500 });
            return resposta === "never"
              ? Effect.andThen(Deferred.succeed(pensa, undefined), Effect.never)
              : Effect.succeed(HttpClientResponse.fromWeb(request, resposta));
          }),
        ),
        Layer.succeed(TextGeneration.TextGeneration, {
          generateTranscriptionPostProcessing: (
            input: TextGeneration.TranscriptionPostProcessingInput,
          ) => {
            chamadas.plano.push(input);
            return cenario.plano?.() ?? Effect.succeed({ transcription: '{"camada":"nada"}' });
          },
        } as unknown as TextGeneration.TextGeneration["Service"]),
        Layer.succeed(ProviderRegistry.ProviderRegistry, {
          getProviders: Effect.succeed(cenario.providers ?? [claude]),
        } as unknown as ProviderRegistry.ProviderRegistry["Service"]),
        NodeServices.layer,
        SecureRandom.layerWebCrypto,
      ),
    ),
  );
  return { camada, chamadas, pensa };
};

const correr = (cenario: Cenario) => {
  const { camada, chamadas } = montar(cenario);
  return ModeloDeDecisao.use((modelo) =>
    Effect.all({ resposta: modelo.decidir(pedido), efetivo: modelo.efetivo }),
  ).pipe(
    Effect.provide(camada),
    Effect.map((resultado) => ({ ...resultado, chamadas })),
  );
};

describe("ModeloDeDecisao", () => {
  it.effect("without an OpenAI key falls back to Haiku on the plan, never calling out", () =>
    Effect.gen(function* () {
      const { resposta, efetivo, chamadas } = yield* correr({ escolhido: "openai" });
      assert.deepStrictEqual(resposta, {
        _tag: "Ok",
        respostas: { camada: "nada" },
        fonte: "plano",
      });
      assert.strictEqual(efetivo, "plano");
      assert.strictEqual(chamadas.http, 0);
      assert.deepStrictEqual(chamadas.plano[0]!.modelSelection, {
        instanceId: claude.instanceId,
        model: "claude-haiku-5-5",
      });
    }),
  );

  it.effect("uses the chosen provider when its key is saved", () =>
    Effect.gen(function* () {
      const { resposta, efetivo, chamadas } = yield* correr({
        escolhido: "jev",
        segredos: { [JOCA_SECRET_NAMES.jev]: CHAVE },
        http: () => Response.json({ answers: { camada: { choice: "avisar" } } }),
      });
      assert.deepStrictEqual(resposta, {
        _tag: "Ok",
        respostas: { camada: "avisar" },
        fonte: "jev",
      });
      assert.strictEqual(efetivo, "jev");
      assert.strictEqual(chamadas.plano.length, 0);
    }),
  );

  it.effect("a 500 from the external provider falls back to the plan", () =>
    Effect.gen(function* () {
      const { resposta, chamadas } = yield* correr({
        escolhido: "openai",
        segredos: { [JOCA_SECRET_NAMES.openai]: CHAVE },
      });
      assert.strictEqual(chamadas.http, 1);
      assert.deepStrictEqual(resposta, {
        _tag: "Ok",
        respostas: { camada: "nada" },
        fonte: "plano",
      });
    }),
  );

  it.effect("without Claude, the plan uses the settings' text generation model", () =>
    Effect.gen(function* () {
      const { chamadas } = yield* correr({ escolhido: "plan", providers: [] });
      assert.deepInclude(chamadas.plano[0]!.modelSelection, textGenerationSelection);
    }),
  );

  it.effect("when the plan fails too, it answers Falhou without the key", () =>
    Effect.gen(function* () {
      const { resposta } = yield* correr({
        escolhido: "gemini",
        segredos: { [JOCA_SECRET_NAMES.gemini]: CHAVE },
        http: () => new Response(`bad key ${CHAVE}`, { status: 401 }),
        plano: () =>
          Effect.fail(
            new TextGenerationError({
              operation: "generateTranscriptionPostProcessing",
              detail: "down",
            }),
          ),
      });
      assert.strictEqual(resposta._tag, "Falhou");
      assert.notInclude(JSON.stringify(resposta), CHAVE);
    }),
  );

  it.effect("the tokens of a paid answer reach the cap, which then stops the next one", () => {
    const { camada, chamadas } = montar({
      escolhido: "openai",
      segredos: { [JOCA_SECRET_NAMES.openai]: CHAVE },
      http: () =>
        Response.json({
          output: [
            { type: "message", content: [{ type: "output_text", text: '{"camada":"avisar"}' }] },
          ],
          usage: { input_tokens: 80_000, output_tokens: 4_000 },
        }),
      teto: { currency: "USD", minorUnits: 1, action: "fallback" },
    });
    return Effect.gen(function* () {
      const modelo = yield* ModeloDeDecisao;
      const gasto = yield* JocaGasto.JocaGasto;
      const routineId = ScheduledTaskId.make("routine-1");
      const primeira = yield* modelo.decidir({ ...pedido, routineId });
      const segunda = yield* modelo.decidir({ ...pedido, routineId });
      assert.strictEqual(primeira.fonte, "openai");
      assert.strictEqual(segunda.fonte, "plano");
      assert.strictEqual(chamadas.http, 1);
      const { budget, buckets, paid } = yield* gasto.summary({ groupBy: "routine" });
      assert.strictEqual(budget.currentMonthSpentMinorUnits, 1);
      assert.isTrue(budget.reached);
      assert.strictEqual(paid.unknownCostRecords, 0);
      assert.deepStrictEqual(
        buckets.map((bucket) => bucket.key),
        [routineId],
      );
    }).pipe(Effect.provide(camada));
  });

  it.effect("a decision cancelled halfway stays in the ledger, at an unknown cost", () => {
    const { camada, pensa } = montar({
      escolhido: "openai",
      segredos: { [JOCA_SECRET_NAMES.openai]: CHAVE },
      http: () => "never",
    });
    return Effect.gen(function* () {
      const decisao = yield* Effect.forkChild((yield* ModeloDeDecisao).decidir(pedido));
      yield* Deferred.await(pensa);
      yield* Fiber.interrupt(decisao);
      const { paid } = yield* (yield* JocaGasto.JocaGasto).summary({});
      assert.strictEqual(paid.unknownCostRecords, 1);
    }).pipe(Effect.provide(camada));
  });

  it.effect("an answer that cannot be read was paid for all the same", () => {
    const { camada } = montar({
      escolhido: "openai",
      segredos: { [JOCA_SECRET_NAMES.openai]: CHAVE },
      http: () =>
        Response.json({
          output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }],
          usage: { input_tokens: 1_000_000, output_tokens: 0 },
        }),
    });
    return Effect.gen(function* () {
      yield* (yield* ModeloDeDecisao).decidir(pedido);
      const { paid } = yield* (yield* JocaGasto.JocaGasto).summary({});
      assert.deepStrictEqual(paid.byCurrency, [{ currency: "USD", minorUnits: 10 }]);
    }).pipe(Effect.provide(camada));
  });
});
