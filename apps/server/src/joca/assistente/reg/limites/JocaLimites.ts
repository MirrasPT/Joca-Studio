// JOCA: REG — limites de gasto por cartão. Lê `limites.json` uma vez ao arrancar e só o RPC do
// dono o muda. Um pagamento acima do teto do mês fica em pausa (não se cancela) até o dono subir o
// teto ou passarem 7 dias. Os cartões vêm da onda 3 (`ligacoes.ts`); sem eles nada se ativa.
import {
  type JocaCardLimits,
  JocaCardLimits as JocaCardLimitsSchema,
  type JocaCardSpend,
  type JocaLogEntry,
  JocaRegError,
  type JocaSpendLimitsSnapshot,
  NonNegativeInt,
  ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import type * as ServerConfig from "../../../../config.ts";
import * as ServerSettings from "../../../../serverSettings.ts";
import { linguaDaPessoa } from "../../../gasto/frases.ts";
import * as JocaAvisos from "../../rotinas/avisos/JocaAvisos.ts";
import { cadeadoDoReg, diaMenos, gravarJsonReg, lerJsonReg } from "../registo/ficheiros.ts";
import { gastoDoMes } from "../registo/gasto.ts";
import {
  type AvaliacaoDoPagamento,
  type CartaoConhecido,
  JOCA_REG_PAUSA_EXPIRY_MS,
  JocaLimites,
  JocaRegisto,
  type PagamentoEmPausa,
  type PedidoDePagamento,
} from "../tipos.ts";
import { avaliar, formatarValor, podeRetomar } from "./avaliar.ts";
import { fonteDeCartoes, retomaDePagamentos } from "./ligacoes.ts";

const FICHEIRO = "limites.json";
const MAX_CARTOES = 50;
const MAX_PAUSAS = 50;
// Only checked when limits are written: limits already saved keep loading.
const MOEDAS: ReadonlySet<string> = new Set(Intl.supportedValuesOf("currency"));

const Pausa = Schema.Struct({
  paymentId: Schema.String,
  cardId: Schema.String,
  amountMinor: NonNegativeInt,
  currency: Schema.String,
  merchant: Schema.String,
  threadId: Schema.optionalKey(ThreadId),
  pausaId: Schema.String,
  criadoEm: Schema.String,
  expiraEm: Schema.String,
});

const Ficheiro = Schema.Struct({
  versao: Schema.Literal(1),
  cartoes: Schema.Record(Schema.String, JocaCardLimitsSchema),
  pausados: Schema.Array(Pausa),
});
type Ficheiro = typeof Ficheiro.Type;

type Precisa = FileSystem.FileSystem | Path.Path | ServerConfig.ServerConfig;

const VAZIO: Ficheiro = { versao: 1, cartoes: {}, pausados: [] };

/** Server-local month "YYYY-MM" of an instant. */
const mesDe = (instante: DateTime.DateTime) =>
  DateTime.formatIsoZoned(DateTime.setZone(instante, DateTime.zoneMakeLocal())).slice(0, 7);

const make = Effect.gen(function* () {
  const contexto = yield* Effect.context<Precisa>();
  const comContexto = <A, E>(effect: Effect.Effect<A, E, Precisa>) =>
    Effect.provideContext(effect, contexto);
  const registo = yield* JocaRegisto;
  const avisos = yield* JocaAvisos.JocaAvisos;
  const random = yield* SecureRandom.SecureRandom;
  const definicoes = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const lingua = Option.isNone(definicoes)
    ? Effect.succeed("en" as const)
    : definicoes.value.getSettings.pipe(
        Effect.map(linguaDaPessoa),
        Effect.orElseSucceed(() => "en" as const),
      );
  const estado = yield* Ref.make(
    Option.getOrElse(yield* comContexto(lerJsonReg(FICHEIRO, Ficheiro)), () => VAZIO),
  );
  const cadeado = yield* Semaphore.make(1);

  const gravar = (novo: Ficheiro) =>
    cadeadoDoReg
      .withPermits(1)(comContexto(gravarJsonReg(FICHEIRO, Ficheiro, novo)))
      .pipe(Effect.andThen(Ref.set(estado, novo)));

  /** This month's log, in the server's time zone (the log's files are UTC days). */
  const doMes = Effect.gen(function* () {
    const hoje = yield* DateTime.now;
    const mes = mesDe(hoje);
    const inicio = diaMenos(DateTime.formatIso(hoje).slice(0, 10), 32);
    const entradas = yield* registo.desde(inicio);
    return {
      mes,
      entradas: entradas.filter((entrada) => mesDe(DateTime.makeUnsafe(entrada.at)) === mes),
    };
  });

  const pagamento = (
    pedido: PedidoDePagamento,
    state: NonNullable<JocaLogEntry["payment"]>["state"],
  ) => ({
    paymentId: pedido.paymentId,
    cardId: pedido.cardId,
    amountMinor: pedido.amountMinor,
    currency: pedido.currency,
    state,
  });

  const registarLimite = (
    pedido: PedidoDePagamento,
    result: "refused" | "paused" | "resumed" | "expired",
    state: NonNullable<JocaLogEntry["payment"]>["state"],
    detail: string,
  ) =>
    registo.registar({
      origin: { type: "system" },
      kind: "limit",
      action: `${formatarValor(pedido.amountMinor, pedido.currency)} em ${pedido.merchant}`,
      actionKind: "pay",
      result,
      detail,
      ...(pedido.threadId === undefined ? {} : { threadId: pedido.threadId }),
      payment: pagamento(pedido, state),
    });

  const cartoes = Effect.fn("JocaLimites.cartoes")(function* () {
    const fonte = fonteDeCartoes();
    return fonte === undefined ? undefined : yield* fonte();
  });

  const fecharAvisosSemPausas = Effect.fn("JocaLimites.fecharAvisos")(function* (
    cardId: string,
    pausados: ReadonlyArray<PagamentoEmPausa>,
  ) {
    if (pausados.some((pausa) => pausa.cardId === cardId)) return;
    for (const aviso of yield* avisos.abertosComPedido()) {
      if (aviso.action?.type === "spendLimit" && aviso.action.cardId === cardId) {
        yield* avisos
          .atualizar(aviso.id, (atual) => ({ ...atual, status: "seen" }))
          .pipe(Effect.ignore);
      }
    }
  });

  const recusarPorErro: AvaliacaoDoPagamento = {
    _tag: "Recusar",
    razao: "inactive",
    motivo: "Os limites de gasto do JOCA não responderam; tenta mais tarde.",
  };

  const avaliarPagamento: JocaLimites["Service"]["avaliarPagamento"] = Effect.fn(
    "JocaLimites.avaliarPagamento",
  )(
    function* (pedido) {
      const atual = yield* Ref.get(estado);
      const { entradas } = yield* doMes;
      const limites = atual.cartoes[pedido.cardId] as JocaCardLimits | undefined;
      const resultado = avaliar(limites, gastoDoMes(entradas, pedido.cardId), pedido);
      if (resultado === "Seguir") return { _tag: "Seguir" } as const;
      if (resultado !== "Pausar") {
        yield* registarLimite(pedido, "refused", "refused", resultado.motivo);
        return resultado;
      }
      if (atual.pausados.length >= MAX_PAUSAS) {
        const motivo =
          "Há demasiados pagamentos em pausa; o dono tem de decidir os que já lá estão.";
        yield* registarLimite(pedido, "refused", "refused", motivo);
        return { _tag: "Recusar", razao: "inactive", motivo } as const;
      }
      const hoje = yield* DateTime.now;
      const pausa: PagamentoEmPausa = {
        ...pedido,
        pausaId: yield* random.uuidV4(),
        criadoEm: DateTime.formatIso(hoje),
        expiraEm: DateTime.formatIso(DateTime.addDuration(hoje, JOCA_REG_PAUSA_EXPIRY_MS)),
      };
      yield* gravar({ ...atual, pausados: [...atual.pausados, pausa] });
      const valor = formatarValor(pedido.amountMinor, pedido.currency);
      const motivo = `${valor} em ${pedido.merchant} passa o teto do mês deste cartão. Fica em pausa até subires o teto (7 dias, no máximo).`;
      yield* avisos
        .criar({
          kind: "needsYou",
          title: "Teto do mês atingido",
          body: motivo,
          urgent: true,
          source: { type: "spend" },
          ...(pedido.threadId === undefined
            ? {}
            : { target: { environmentId: null, threadId: pedido.threadId } }),
          action: { type: "spendLimit", cardId: pedido.cardId },
        })
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning("JOCA could not create a spending-limit notice", {
              detail: error.detail,
            }),
          ),
        );
      yield* registarLimite(pedido, "paused", "paused", motivo);
      return { _tag: "Pausar", pausaId: pausa.pausaId, motivo } as const;
    },
    (effect) =>
      effect.pipe(
        cadeado.withPermits(1),
        Effect.catchCause((cause) =>
          Effect.logWarning("JOCA spending limits failed; refusing the payment", { cause }).pipe(
            Effect.as(recusarPorErro),
          ),
        ),
      ),
  );

  const instantaneo = (
    lista: ReadonlyArray<CartaoConhecido> | undefined,
    atual: Ficheiro,
    mes: string,
    entradas: ReadonlyArray<JocaLogEntry>,
  ): JocaSpendLimitsSnapshot => ({
    cardsAvailable: lista !== undefined,
    month: mes,
    cards: (lista ?? []).map((cartao): JocaCardSpend => {
      const limites = (atual.cartoes[cartao.id] as JocaCardLimits | undefined) ?? null;
      return {
        cardId: cartao.id,
        label: cartao.label.slice(0, 80),
        last4: cartao.last4 !== null && /^\d{4}$/.test(cartao.last4) ? cartao.last4 : null,
        limits: limites,
        active: limites !== null,
        spentThisMonthMinor: gastoDoMes(entradas, cartao.id),
        pausedCount: atual.pausados.filter((pausa) => pausa.cardId === cartao.id).length,
      };
    }),
  });

  const ler: JocaLimites["Service"]["ler"] = Effect.gen(function* () {
    const lista = yield* cartoes();
    const { mes, entradas } = yield* doMes;
    return instantaneo(lista, yield* Ref.get(estado), mes, entradas);
  });

  const definir: JocaLimites["Service"]["definir"] = Effect.fn("JocaLimites.definir")(function* (
    input,
  ) {
    const lista = yield* cartoes();
    if (lista === undefined) {
      return yield* new JocaRegError({
        reason: "unavailable",
        detail: "There are no saved cards yet.",
      });
    }
    const cartao = lista.find((item) => item.id === input.cardId);
    if (cartao === undefined) {
      return yield* new JocaRegError({ reason: "not-found", detail: "Unknown card." });
    }
    const limites = input.limits;
    if (limites !== null && !MOEDAS.has(limites.currency)) {
      return yield* new JocaRegError({
        reason: "invalid",
        detail:
          (yield* lingua) === "pt"
            ? `A moeda ${limites.currency} não existe. Usa um código como EUR ou USD.`
            : `The currency ${limites.currency} doesn't exist. Use a code such as EUR or USD.`,
      });
    }
    if (limites !== null && limites.perPaymentMinor > limites.perMonthMinor) {
      return yield* new JocaRegError({
        reason: "invalid",
        detail: "The per-payment limit cannot be above the monthly limit.",
      });
    }
    const atual = yield* Ref.get(estado);
    const outros: Record<string, JocaCardLimits> = { ...atual.cartoes };
    delete outros[input.cardId];
    if (
      limites !== null &&
      !(input.cardId in atual.cartoes) &&
      Object.keys(outros).length >= MAX_CARTOES
    ) {
      return yield* new JocaRegError({ reason: "invalid", detail: "Too many cards with limits." });
    }
    const cartoesNovos = limites === null ? outros : { ...outros, [input.cardId]: limites };
    yield* gravar({ ...atual, cartoes: cartoesNovos });
    yield* registo.registar({
      origin: { type: "owner" },
      kind: "limit",
      action: `limites do cartão «${cartao.label}»`,
      actionKind: "pay",
      result: "ok",
      detail:
        limites === null
          ? "sem limites: inativo"
          : `${formatarValor(limites.perPaymentMinor, limites.currency)} por pagamento, ${formatarValor(limites.perMonthMinor, limites.currency)} por mês`,
    });

    const retoma = retomaDePagamentos();
    const { mes, entradas } = yield* doMes;
    let gasto = gastoDoMes(entradas, input.cardId);
    const ficam: Array<PagamentoEmPausa> = [];
    for (const pausa of (yield* Ref.get(estado)).pausados) {
      const retomar =
        pausa.cardId === input.cardId &&
        retoma !== undefined &&
        podeRetomar(limites ?? undefined, gasto, pausa);
      if (!retomar) {
        ficam.push(pausa);
        continue;
      }
      const correu = yield* retoma(pausa).pipe(
        Effect.as(true),
        Effect.catchCause((cause) =>
          Effect.logWarning("JOCA could not resume a paused payment", { cause }).pipe(
            Effect.as(false),
          ),
        ),
      );
      if (!correu) {
        ficam.push(pausa);
        continue;
      }
      gasto += pausa.amountMinor;
      yield* registarLimite(pausa, "resumed", "asked", "o dono subiu o teto do mês");
    }
    const depois = yield* Ref.get(estado);
    if (ficam.length !== depois.pausados.length) yield* gravar({ ...depois, pausados: ficam });
    yield* fecharAvisosSemPausas(input.cardId, ficam);
    return instantaneo(lista, yield* Ref.get(estado), mes, entradas);
  }, cadeado.withPermits(1));

  const varrer: JocaLimites["Service"]["varrer"] = Effect.gen(function* () {
    const agoraMs = DateTime.toEpochMillis(yield* DateTime.now);
    const atual = yield* Ref.get(estado);
    const expiradas = atual.pausados.filter((pausa) => Date.parse(pausa.expiraEm) <= agoraMs);
    if (expiradas.length === 0) return;
    const ficam = atual.pausados.filter((pausa) => Date.parse(pausa.expiraEm) > agoraMs);
    yield* gravar({ ...atual, pausados: ficam });
    for (const pausa of expiradas) {
      const valor = formatarValor(pausa.amountMinor, pausa.currency);
      yield* registarLimite(pausa, "expired", "expired", "7 dias em pausa sem o teto subir");
      yield* avisos
        .criar({
          kind: "done",
          title: "Expirou: pagamento em pausa",
          body: `${valor} em ${pausa.merchant} ficou 7 dias em pausa sem o teto subir, por isso não foi pago.`,
          urgent: false,
          source: { type: "spend" },
          ...(pausa.threadId === undefined
            ? {}
            : { target: { environmentId: null, threadId: pausa.threadId } }),
        })
        .pipe(Effect.ignore);
      yield* fecharAvisosSemPausas(pausa.cardId, ficam);
    }
  }).pipe(
    cadeado.withPermits(1),
    Effect.catchCause((cause) =>
      Effect.logWarning("JOCA could not sweep paused payments", { cause }),
    ),
  );

  return JocaLimites.of({ avaliarPagamento, ler, definir, varrer });
});

export const layer = Layer.effect(JocaLimites, make);
