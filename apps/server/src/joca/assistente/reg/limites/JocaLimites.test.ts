// JOCA: REG
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { JocaLogEntry } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../../../config.ts";
import * as ServerSettings from "../../../../serverSettings.ts";
import * as JocaAvisos from "../../rotinas/avisos/JocaAvisos.ts";
import type { AvisoNovo } from "../../rotinas/tipos.ts";
import { type EntradaNova, JocaLimites, JocaRegisto, type PagamentoEmPausa } from "../tipos.ts";
import * as JocaLimitesLayer from "./JocaLimites.ts";
import { definirFonteDeCartoes, definirRetomaDePagamentos } from "./ligacoes.ts";

const AGORA = Date.parse("2026-11-15T12:00:00Z");
const CARTAO = { id: "c1", label: "Cartão pessoal", last4: "4242" };
const EUR = (perPaymentMinor: number, perMonthMinor: number) => ({
  currency: "EUR",
  perPaymentMinor,
  perMonthMinor,
});
const pedido = (amountMinor: number, currency = "EUR") => ({
  paymentId: `p-${amountMinor}-${currency}`,
  cardId: CARTAO.id,
  amountMinor,
  currency,
  merchant: "Loja",
});

const montar = (options: { readonly gastoPago?: number; readonly lingua?: string } = {}) => {
  const registadas: Array<EntradaNova> = [];
  const avisos: Array<AvisoNovo> = [];
  const noRegisto = (): ReadonlyArray<JocaLogEntry> => [
    ...(options.gastoPago === undefined
      ? []
      : [
          {
            id: "pago",
            at: "2026-11-10T10:00:00.000Z",
            origin: { type: "system" },
            kind: "payment",
            action: "pagou",
            actionKind: "pay",
            result: "ok",
            payment: {
              paymentId: "antigo",
              cardId: CARTAO.id,
              amountMinor: options.gastoPago,
              currency: "EUR",
              state: "paid",
            },
          } as const,
        ]),
    ...registadas.map((entrada, index) => ({
      ...entrada,
      id: `e${index}`,
      at: entrada.at ?? "2026-11-15T12:00:00.000Z",
    })),
  ];
  const correr = <A, E>(body: Effect.Effect<A, E, JocaLimites>) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-limites-test-" });
      yield* TestClock.setTime(AGORA);
      const layer = JocaLimitesLayer.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            ServerConfig.layerTest(baseDir, baseDir),
            SecureRandom.layerWebCrypto,
            ServerSettings.layerTest({
              jocaPerson: {
                language: {
                  value: JSON.stringify(options.lingua ?? "en"),
                  revision: 1,
                  updatedAt: "2026-11-01T00:00:00.000Z",
                },
              },
            }),
            Layer.mock(JocaRegisto)({
              registar: (entrada) => Effect.sync(() => void registadas.push(entrada)),
              desde: () => Effect.sync(noRegisto),
            }),
            Layer.mock(JocaAvisos.JocaAvisos)({
              criar: (novo) =>
                Effect.sync(() => {
                  avisos.push(novo);
                  return { id: `aviso-${avisos.length}` } as never;
                }),
              abertosComPedido: () => Effect.succeed([]),
            }),
          ),
        ),
      );
      return yield* body.pipe(Effect.provide(layer));
    }).pipe(
      Effect.scoped,
      Effect.provide(NodeServices.layer),
      Effect.ensuring(
        Effect.sync(() => {
          definirFonteDeCartoes(undefined);
          definirRetomaDePagamentos(undefined);
        }),
      ),
    );
  return { registadas, avisos, correr };
};

const comCartao = () => definirFonteDeCartoes(() => Effect.succeed([CARTAO]));

it.effect("refuses over the per-payment limit and in another currency, without a notice", () => {
  const { registadas, avisos, correr } = montar();
  return correr(
    Effect.gen(function* () {
      comCartao();
      const limites = yield* JocaLimites;
      yield* limites.definir({ cardId: CARTAO.id, limits: EUR(5000, 10_000) });
      registadas.length = 0;
      const acima = yield* limites.avaliarPagamento(pedido(6000));
      assert.deepInclude(acima, { _tag: "Recusar", razao: "perPayment" });
      const moeda = yield* limites.avaliarPagamento(pedido(100, "USD"));
      assert.deepInclude(moeda, { _tag: "Recusar", razao: "currency" });
      assert.deepStrictEqual(avisos, []);
      assert.deepStrictEqual(
        registadas.map((entrada) => [entrada.kind, entrada.result, entrada.payment?.state]),
        [
          ["limit", "refused", "refused"],
          ["limit", "refused", "refused"],
        ],
      );
      assert.deepStrictEqual(yield* limites.avaliarPagamento(pedido(1000)), { _tag: "Seguir" });
    }),
  );
});

it.effect("pauses over the monthly cap, then resumes when the owner raises it", () => {
  const { registadas, avisos, correr } = montar({ gastoPago: 9000 });
  const retomados: Array<PagamentoEmPausa> = [];
  return correr(
    Effect.gen(function* () {
      comCartao();
      definirRetomaDePagamentos((pausa) => Effect.sync(() => void retomados.push(pausa)));
      const limites = yield* JocaLimites;
      yield* limites.definir({ cardId: CARTAO.id, limits: EUR(5000, 10_000) });
      const resultado = yield* limites.avaliarPagamento(pedido(2000));
      assert.strictEqual(resultado._tag, "Pausar");
      assert.deepStrictEqual(
        avisos.map((aviso) => [aviso.kind, aviso.urgent, aviso.source.type, aviso.action]),
        [["needsYou", true, "spend", { type: "spendLimit", cardId: CARTAO.id }]],
      );
      assert.strictEqual(avisos[0]?.title, "Teto do mês atingido");
      const antes = yield* limites.ler;
      assert.deepInclude(antes.cards[0], {
        active: true,
        spentThisMonthMinor: 9000,
        pausedCount: 1,
      });
      assert.deepStrictEqual(retomados, []);
      const depois = yield* limites.definir({ cardId: CARTAO.id, limits: EUR(5000, 20_000) });
      assert.deepStrictEqual(
        retomados.map((pausa) => pausa.amountMinor),
        [2000],
      );
      assert.strictEqual(depois.cards[0]?.pausedCount, 0);
      assert.isTrue(registadas.some((entrada) => entrada.result === "resumed"));
    }),
  );
});

it.effect("keeps a pause without a way to resume, and expires it after 7 days", () => {
  const { registadas, avisos, correr } = montar({ gastoPago: 9000 });
  return correr(
    Effect.gen(function* () {
      comCartao();
      const limites = yield* JocaLimites;
      yield* limites.definir({ cardId: CARTAO.id, limits: EUR(5000, 10_000) });
      yield* limites.avaliarPagamento(pedido(2000));
      const subiu = yield* limites.definir({ cardId: CARTAO.id, limits: EUR(5000, 20_000) });
      assert.strictEqual(subiu.cards[0]?.pausedCount, 1);
      yield* limites.varrer;
      assert.strictEqual((yield* limites.ler).cards[0]?.pausedCount, 1);
      yield* TestClock.adjust("8 days");
      yield* limites.varrer;
      assert.strictEqual((yield* limites.ler).cards[0]?.pausedCount, 0);
      assert.strictEqual(avisos.at(-1)?.title, "Expirou: pagamento em pausa");
      assert.strictEqual(registadas.at(-1)?.result, "expired");
    }),
  );
});

it.effect("refuses limits in a currency that does not exist", () => {
  const { registadas, correr } = montar({ lingua: "pt-PT" });
  return correr(
    Effect.gen(function* () {
      comCartao();
      const limites = yield* JocaLimites;
      const erro = yield* limites
        .definir({ cardId: CARTAO.id, limits: { ...EUR(1000, 2000), currency: "ZZZ" } })
        .pipe(Effect.flip);
      assert.strictEqual(erro.reason, "invalid");
      assert.strictEqual(erro.detail, "A moeda ZZZ não existe. Usa um código como EUR ou USD.");
      assert.strictEqual((yield* limites.ler).cards[0]?.limits, null);
      assert.deepStrictEqual(registadas, []);
    }),
  );
});

it.effect("keeps a card without limits inactive", () => {
  const { correr } = montar();
  return correr(
    Effect.gen(function* () {
      comCartao();
      const limites = yield* JocaLimites;
      const inicio = yield* limites.ler;
      assert.isTrue(inicio.cardsAvailable);
      assert.deepInclude(inicio.cards[0], { active: false, limits: null, last4: "4242" });
      assert.deepInclude(yield* limites.avaliarPagamento(pedido(100)), {
        _tag: "Recusar",
        razao: "inactive",
      });
      yield* limites.definir({ cardId: CARTAO.id, limits: EUR(5000, 10_000) });
      const tirado = yield* limites.definir({ cardId: CARTAO.id, limits: null });
      assert.deepInclude(tirado.cards[0], { active: false, limits: null });
    }),
  );
});

it.effect("refuses to set limits without cards, for an unknown card or upside down", () => {
  const { correr } = montar();
  return correr(
    Effect.gen(function* () {
      const limites = yield* JocaLimites;
      assert.isFalse((yield* limites.ler).cardsAvailable);
      const semFonte = yield* limites
        .definir({ cardId: CARTAO.id, limits: EUR(5000, 10_000) })
        .pipe(Effect.flip);
      assert.strictEqual(semFonte.reason, "unavailable");
      comCartao();
      const desconhecido = yield* limites
        .definir({ cardId: "outro", limits: EUR(5000, 10_000) })
        .pipe(Effect.flip);
      assert.strictEqual(desconhecido.reason, "not-found");
      const invertido = yield* limites
        .definir({ cardId: CARTAO.id, limits: EUR(20_000, 10_000) })
        .pipe(Effect.flip);
      assert.strictEqual(invertido.reason, "invalid");
    }),
  );
});
