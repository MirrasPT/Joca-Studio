// JOCA: COFRE-SRV — pagamentos com um cartão do cofre; o modelo pede e nunca vê o cartão. Ordem
// (contrato §1.7): regra «pagar» → limites → preparar a página → aviso urgente (15 min). Aprovar
// exige a assinatura de um aparelho inscrito sobre um desafio de uso único; os limites correm outra
// vez. Nenhum resultado, aviso, registo ou log leva número, titular ou CVC.
import {
  type JocaLogEntry,
  type JocaLogOrigin,
  type JocaPaymentView,
  type JocaPayResult,
  type JocaVaultCard,
  JocaVaultError,
  type ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../../config.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import {
  JOCA_REG_PAUSA_EXPIRY_MS,
  JocaLimites,
  JocaRegisto,
  JocaRegras,
} from "../../assistente/reg/tipos.ts";
import * as JocaAvisos from "../../assistente/rotinas/avisos/JocaAvisos.ts";
import * as Guardados from "../../copias/guardados.ts";
import { desafio, novoNonce, verificarAssinatura } from "../aprovacao.ts";
import { gravarPagamentos, lerPagamentos, podarPagamentos } from "../armazem.ts";
import { procurarCartao, resumoDoCartao } from "../cartoes.ts";
import { maosDoCofre } from "../ligacoes.ts";
import {
  JOCA_COFRE_DIR,
  JOCA_PAGAMENTO_EXPIRA_MS,
  JocaCofre,
  JocaPagamentos,
  type PagamentoGuardado,
  type PreparacaoDoCheckout,
} from "../tipos.ts";
import { formatarValor, paraMinor } from "./valor.ts";

type Estado = PagamentoGuardado["estado"];
type Precisa = FileSystem.FileSystem | Path.Path | SecureRandom.SecureRandom;

const ESPERA_DA_PAGINA = "30 seconds";

const ESTADO_NO_REGISTO: Record<Estado, NonNullable<JocaLogEntry["payment"]>["state"]> = {
  aberto: "asked",
  pausado: "paused",
  aprovado: "approved",
  "a-entrar": "approved",
  submetido: "paid",
  incerto: "uncertain",
  falhou: "failed",
  recusado: "declined",
  expirou: "expired",
  "recusado-limites": "refused",
};
const RESULTADO_NO_REGISTO: Record<Estado, JocaLogEntry["result"]> = {
  aberto: "asked",
  pausado: "paused",
  aprovado: "approved",
  "a-entrar": "approved",
  submetido: "ok",
  incerto: "failed",
  falhou: "failed",
  recusado: "declined",
  expirou: "expired",
  "recusado-limites": "refused",
};

const NO_ARRANQUE = {
  aEntrar: "o servidor reiniciou enquanto o cartão entrava",
  aprovado: "o servidor reiniciou antes de escrever o cartão",
};

const recusa = (reason: string): JocaPayResult => ({
  status: "refused",
  reason: reason.slice(0, 400),
});
const erro = (reason: JocaVaultError["reason"], detail: string) =>
  new JocaVaultError({ reason, detail });
/** Whatever the browser said, never a card number. */
const semNumeros = (texto: string) => texto.replace(/\d(?:[ .-]?\d){11,18}/g, "[cartão]");

const anfitriao = (origem: string | undefined): string => {
  if (origem === undefined) return "?";
  try {
    return new URL(origem).host;
  } catch {
    return "?";
  }
};

interface Resumo {
  readonly paymentId: string;
  readonly threadId: ThreadId;
  readonly cardId: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly host: string;
}

export const makeComFundo = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const contexto = yield* Effect.context<Precisa>();
  const comContexto = <A, E>(effect: Effect.Effect<A, E, Precisa>) =>
    Effect.provideContext(effect, contexto);
  const random = yield* SecureRandom.SecureRandom;
  const cofre = yield* JocaCofre;
  const regras = yield* JocaRegras;
  const limites = yield* JocaLimites;
  const registo = yield* JocaRegisto;
  const avisos = yield* JocaAvisos.JocaAvisos;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);
  const escopo = yield* Effect.scope;
  const pasta = path.join(config.stateDir, JOCA_COFRE_DIR);
  const cadeado = yield* Semaphore.make(1);
  const novoId = random.uuidV4().pipe(Effect.orDie);
  const emFundo = new Map<string, Fiber.Fiber<void>>();

  let pagamentos: ReadonlyArray<PagamentoGuardado> = yield* comContexto(lerPagamentos(pasta));

  const gravar = Effect.fn("JocaPagamentos.gravar")(function* (
    novos: ReadonlyArray<PagamentoGuardado>,
  ) {
    const podados = podarPagamentos(novos, yield* Clock.currentTimeMillis);
    yield* comContexto(gravarPagamentos(pasta, podados));
    pagamentos = podados;
  });

  /** Replaces or adds one request; the file is written whole. */
  const guardar = (pagamento: PagamentoGuardado) =>
    gravar(
      pagamentos.some((atual) => atual.id === pagamento.id)
        ? pagamentos.map((atual) => (atual.id === pagamento.id ? pagamento : atual))
        : [...pagamentos, pagamento],
    ).pipe(cadeado.withPermits(1));

  const obter = (paymentId: string) =>
    Effect.suspend(() => {
      const pagamento = pagamentos.find((atual) => atual.id === paymentId);
      return pagamento === undefined
        ? Effect.fail(erro("not-found", "Unknown payment."))
        : Effect.succeed(pagamento);
    });

  const cartaoVisivel = (cardId: string) =>
    cofre.cartoes.pipe(
      Effect.map((cartoes) => cartoes.find((cartao) => cartao.id === cardId)),
      Effect.orElseSucceed((): JocaVaultCard | undefined => undefined),
    );
  const textoDoCartao = (cartao: JocaVaultCard | undefined) =>
    cartao === undefined ? "um cartão que já não está no cofre" : resumoDoCartao(cartao);

  const resumoDe = (pagamento: PagamentoGuardado): Resumo => ({
    paymentId: pagamento.id,
    threadId: pagamento.threadId,
    cardId: pagamento.cardId,
    amountMinor: pagamento.amountMinor,
    currency: pagamento.currency,
    host:
      anfitriao(pagamento.preparacao?.pageOrigin ?? undefined) === "?"
        ? pagamento.merchant || "?"
        : anfitriao(pagamento.preparacao?.pageOrigin),
  });

  const registar = (
    resumo: Resumo,
    estado: Estado,
    origin: JocaLogOrigin,
    detail?: string,
    result?: JocaLogEntry["result"],
  ) =>
    registo.registar({
      origin,
      kind: "payment",
      action: `pagar ${formatarValor(resumo.amountMinor, resumo.currency)} em ${resumo.host}`,
      actionKind: "pay",
      result: result ?? RESULTADO_NO_REGISTO[estado],
      ...(detail === undefined ? {} : { detail: semNumeros(detail).slice(0, 300) }),
      threadId: resumo.threadId,
      payment: {
        paymentId: resumo.paymentId,
        cardId: resumo.cardId,
        amountMinor: resumo.amountMinor,
        currency: resumo.currency,
        state: ESTADO_NO_REGISTO[estado],
      },
    });
  const doSistema: JocaLogOrigin = { type: "system" };
  const doDono: JocaLogOrigin = { type: "owner" };
  const doChat = (threadId: ThreadId): JocaLogOrigin => ({ type: "chat", threadId, title: "" });

  const dizerAoFio = Effect.fn("JocaPagamentos.dizerAoFio")(function* (
    threadId: ThreadId,
    texto: string,
  ) {
    const id = `joca-cofre:${yield* novoId}`;
    yield* Guardados.dizerAoFio(sql, threads, { threadId, id, texto });
  });

  const fecharAviso = (pagamento: PagamentoGuardado, status: "approved" | "declined" | "expired") =>
    pagamento.noticeId === null
      ? Effect.void
      : avisos
          .atualizar(pagamento.noticeId, (aviso) =>
            aviso.status === "open" ? { ...aviso, status } : aviso,
          )
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning("JOCA could not close a payment notice", { detail: error.detail }),
            ),
          );

  const avisoFeito = (pagamento: PagamentoGuardado, title: string, body: string) =>
    avisos
      .criar({
        kind: "done",
        title: semNumeros(title).slice(0, 120),
        body: semNumeros(body),
        urgent: false,
        source: { type: "payment" },
        target: { environmentId: null, threadId: pagamento.threadId },
      })
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("JOCA could not create a payment notice", { detail: error.detail }),
        ),
      );

  const mudarEstado = (pagamento: PagamentoGuardado, estado: Estado, detalhe?: string) => {
    const novo: PagamentoGuardado = {
      ...pagamento,
      estado,
      ...(detalhe === undefined ? {} : { detalhe: semNumeros(detalhe).slice(0, 300) }),
    };
    return guardar(novo).pipe(Effect.as(novo));
  };

  /** Ends a request that will not be paid now, and tells the thread why. */
  const falhar = Effect.fn("JocaPagamentos.falhar")(function* (
    pagamento: PagamentoGuardado,
    estado: "falhou" | "recusado-limites",
    motivo: string,
  ) {
    const novo = yield* mudarEstado(pagamento, estado, motivo);
    const resumo = resumoDe(novo);
    yield* registar(resumo, estado, doSistema, motivo);
    yield* avisoFeito(
      novo,
      `Pagamento não feito: ${motivo}`,
      `${formatarValor(novo.amountMinor, novo.currency)} em ${resumo.host}: ${motivo}.`,
    );
    yield* dizerAoFio(
      novo.threadId,
      `[Joca Studio] O pagamento não foi feito: ${semNumeros(motivo)}. Nada foi escrito na página. Pede outra vez se ainda fizer sentido.`,
    );
  });

  const destinos = (preparacao: PreparacaoDoCheckout | null) =>
    preparacao === null
      ? []
      : [
          ...new Set(
            Object.values(preparacao.campos)
              .filter((campo) => campo !== undefined)
              .map((campo) => campo.origin),
          ),
        ];

  const desafioDe = (pagamento: PagamentoGuardado, cartao: JocaVaultCard | undefined) =>
    desafio({
      tipo: "pagamento",
      id: pagamento.id,
      resumo: `${formatarValor(pagamento.amountMinor, pagamento.currency)} em ${resumoDe(pagamento).host} com ${
        cartao === undefined ? "?" : `${cartao.brand} ••${cartao.last4}`
      }`,
      nonce: pagamento.nonce,
    });

  const vista = (
    pagamento: PagamentoGuardado,
    cartao: JocaVaultCard | undefined,
    agoraMs: number,
  ): JocaPaymentView => ({
    paymentId: pagamento.id,
    state: ESTADO_NO_REGISTO[pagamento.estado],
    threadId: pagamento.threadId,
    amountMinor: pagamento.amountMinor,
    currency: pagamento.currency,
    amountText: formatarValor(pagamento.amountMinor, pagamento.currency),
    pageHost: anfitriao(pagamento.preparacao?.pageOrigin),
    merchant: pagamento.merchant,
    card: {
      id: pagamento.cardId,
      label: cartao?.label ?? "",
      brand: cartao?.brand ?? "",
      last4: cartao?.last4 ?? "",
    },
    destinations: destinos(pagamento.preparacao),
    createdAt: pagamento.criadoEm,
    expiresAt: pagamento.expiraEm,
    challenge:
      pagamento.estado === "aberto" && Date.parse(pagamento.expiraEm) > agoraMs
        ? desafioDe(pagamento, cartao)
        : null,
  });

  const preparar = Effect.fn("JocaPagamentos.preparar")(function* (
    pagamento: Pick<PagamentoGuardado, "threadId" | "tabId" | "refs">,
  ) {
    const maos = maosDoCofre();
    if (maos === undefined) return { erro: "The browser is not ready." } as const;
    return yield* Effect.tryPromise({
      try: () =>
        maos.preparar({
          threadId: pagamento.threadId,
          tabId: pagamento.tabId,
          fields: pagamento.refs.fields,
          submit: pagamento.refs.submit,
        }),
      catch: () => "page" as const,
    }).pipe(
      Effect.timeoutOrElse({
        duration: ESPERA_DA_PAGINA,
        orElse: () => Effect.succeed({ erro: "The page did not answer in time." } as const),
      }),
      Effect.orElseSucceed(() => ({ erro: "The page could not be read." }) as const),
    );
  });

  /** Saves the request as open, asks the owner (urgent, 15 min) and logs it. */
  const abrirPedido = Effect.fn("JocaPagamentos.abrirPedido")(function* (
    pagamento: PagamentoGuardado,
    preparacao: PreparacaoDoCheckout,
  ) {
    const agora = yield* Clock.currentTimeMillis;
    const expiraEm = DateTime.formatIso(DateTime.makeUnsafe(agora + JOCA_PAGAMENTO_EXPIRA_MS));
    const base: PagamentoGuardado = {
      ...pagamento,
      preparacao,
      nonce: novoNonce(),
      estado: "aberto",
      expiraEm,
    };
    const cartao = yield* cartaoVisivel(base.cardId);
    const resumo = resumoDe(base);
    const valor = formatarValor(base.amountMinor, base.currency);
    const aviso = yield* avisos.criar({
      kind: "needsYou",
      title: `Aprovar pagamento: ${valor} em ${resumo.host}`,
      body: [
        `Cartão: ${textoDoCartao(cartao)}`,
        `Os dados do cartão vão para: ${destinos(preparacao).join(", ")}`,
        ...(base.merchant === "" ? [] : [`Loja indicada pelo assistente: ${base.merchant}`]),
      ].join("\n"),
      urgent: true,
      source: { type: "payment" },
      target: { environmentId: null, threadId: base.threadId },
      action: { type: "payment", paymentId: base.id },
      expiresAt: expiraEm,
    });
    const aberto: PagamentoGuardado = { ...base, noticeId: aviso.id };
    yield* guardar(aberto);
    yield* registar(resumo, "aberto", doChat(base.threadId));
    return aberto;
  });

  const pedir: JocaPagamentos["Service"]["pedir"] = Effect.fn("JocaPagamentos.pedir")(
    function* (input) {
      const status = yield* cofre.estado;
      if (status.state !== "open" || status.host !== null) {
        return recusa("Payments run only on the vault machine, with the vault open.");
      }
      const { tabId, amount, currency, fields, submit, threadId } = input;
      if (
        tabId === undefined ||
        amount === undefined ||
        currency === undefined ||
        fields === undefined ||
        submit === undefined
      ) {
        return recusa("joca_pay needs tabId, amount, currency, fields.number and submit.");
      }
      if (
        fields.expiry === undefined &&
        (fields.expiryMonth === undefined || fields.expiryYear === undefined)
      ) {
        return recusa("joca_pay needs fields.expiry, or fields.expiryMonth and fields.expiryYear.");
      }
      const amountMinor = paraMinor(amount, currency);
      if (amountMinor === null || amountMinor === 0) {
        return recusa(`The amount is not a valid ${currency} amount.`);
      }
      const lista = yield* cofre.cartoes.pipe(Effect.orElseSucceed(() => []));
      const procura = procurarCartao(lista, input.card ?? "");
      if (!procura.ok) return recusa(`Say which card to use. Saved cards: ${procura.lista}.`);
      const cartao = procura.cartao;
      const cardRev = yield* cofre.revDoCartao(cartao.id).pipe(Effect.orElseSucceed(() => null));
      if (cardRev === null) return recusa("The card is not available.");
      const merchant = input.merchant ?? "";
      const paymentId = yield* novoId;
      const resumo: Resumo = {
        paymentId,
        threadId,
        cardId: cartao.id,
        amountMinor,
        currency,
        host: merchant || "?",
      };
      if ((yield* regras.regraPara("pay")) === "block") {
        yield* registar(
          resumo,
          "recusado-limites",
          doChat(threadId),
          "regra «pagar»: bloquear",
          "blocked",
        );
        return recusa("The owner blocked payments in JOCA's rules.");
      }
      const avaliacao = yield* limites.avaliarPagamento({
        paymentId,
        cardId: cartao.id,
        amountMinor,
        currency,
        merchant: merchant || "?",
        threadId,
      });
      if (avaliacao._tag === "Recusar") {
        yield* registar(resumo, "recusado-limites", doChat(threadId), avaliacao.motivo);
        return recusa(avaliacao.motivo);
      }
      const agora = yield* Clock.currentTimeMillis;
      const pagamento: PagamentoGuardado = {
        id: paymentId,
        threadId,
        tabId,
        cardId: cartao.id,
        cardRev,
        amountMinor,
        currency,
        merchant,
        preparacao: null,
        refs: { fields, submit },
        nonce: "",
        estado: "pausado",
        noticeId: null,
        criadoEm: DateTime.formatIso(DateTime.makeUnsafe(agora)),
        expiraEm: DateTime.formatIso(DateTime.makeUnsafe(agora + JOCA_PAGAMENTO_EXPIRA_MS)),
      };
      if (avaliacao._tag === "Pausar") {
        yield* guardar(pagamento);
        yield* registar(resumo, "pausado", doChat(threadId), avaliacao.motivo);
        return {
          status: "paused",
          paymentId,
          reason:
            "Paused: over this card's monthly limit. The owner was asked to raise it; don't retry.",
        } satisfies JocaPayResult;
      }
      const preparada = yield* preparar(pagamento);
      if ("erro" in preparada) {
        yield* registar(resumo, "falhou", doChat(threadId), preparada.erro, "refused");
        return recusa(preparada.erro);
      }
      const aberto = yield* abrirPedido(pagamento, preparada).pipe(
        Effect.catch((error) =>
          Effect.logWarning("JOCA could not ask the owner about a payment", {
            reason: error._tag,
          }).pipe(Effect.as(null)),
        ),
      );
      if (aberto === null) return recusa("Could not ask the owner; try again later.");
      return {
        status: "waiting_owner",
        paymentId,
        reason:
          "Waiting for the owner's approval in Joca Studio (biometric). Don't submit the checkout; you'll get a message.",
      } satisfies JocaPayResult;
    },
    (effect) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("JOCA could not ask for a payment", { cause }).pipe(
            Effect.as(recusa("The payment request failed; try again later.")),
          ),
        ),
      ),
  );

  const ler: JocaPagamentos["Service"]["ler"] = Effect.fn("JocaPagamentos.ler")(
    function* (paymentId) {
      const pagamento = yield* obter(paymentId);
      return vista(
        pagamento,
        yield* cartaoVisivel(pagamento.cardId),
        yield* Clock.currentTimeMillis,
      );
    },
  );

  const expirar = Effect.fn("JocaPagamentos.expirar")(function* (pagamento: PagamentoGuardado) {
    const novo = yield* mudarEstado(pagamento, "expirou");
    yield* fecharAviso(novo, "expired");
    yield* registar(resumoDe(novo), "expirou", doSistema);
    yield* dizerAoFio(
      novo.threadId,
      "[Joca Studio] O dono não aprovou em 15 minutos; o pagamento não foi feito.",
    );
  });

  const entrar = Effect.fn("JocaPagamentos.entrar")(function* (
    pagamento: PagamentoGuardado,
    cartao: { number: string; cvc: string; holder: string; expMonth: number; expYear: number },
    visivel: JocaVaultCard | undefined,
  ) {
    const maos = maosDoCofre();
    const preparacao = pagamento.preparacao;
    if (maos === undefined || preparacao === null) {
      return yield* falhar(pagamento, "falhou", "o browser não está pronto");
    }
    const aEntrar = yield* mudarEstado(pagamento, "a-entrar");
    const resultado = yield* Effect.tryPromise({
      try: () =>
        maos.entrar({ threadId: aEntrar.threadId, tabId: aEntrar.tabId, preparacao, cartao }),
      catch: () => "browser" as const,
    }).pipe(
      Effect.orElseSucceed(() => ({
        _tag: "Incerto" as const,
        motivo: "a operação do browser falhou",
      })),
    );
    const resumo = resumoDe(aEntrar);
    const valor = formatarValor(aEntrar.amountMinor, aEntrar.currency);
    if (resultado._tag === "NaoEntrou") return yield* falhar(aEntrar, "falhou", resultado.motivo);
    if (resultado._tag === "Incerto") {
      const novo = yield* mudarEstado(aEntrar, "incerto", resultado.motivo);
      yield* registar(resumo, "incerto", doSistema, resultado.motivo);
      yield* avisoFeito(
        novo,
        `Pagamento incerto: ${valor} em ${resumo.host}`,
        "Verifica a encomenda; não repitas.",
      );
      yield* dizerAoFio(
        novo.threadId,
        `[Joca Studio] A operação do cartão não terminou. O cartão ou o pagamento podem ter chegado a ${resumo.host}. Verifica a encomenda; não repitas.`,
      );
      return;
    }
    const novo = yield* mudarEstado(aEntrar, "submetido");
    yield* registar(resumo, "submetido", doSistema, "cartão submetido; a loja confirma na página");
    yield* avisoFeito(
      novo,
      `Pagamento submetido: ${valor} em ${resumo.host}`,
      `Cartão ${textoDoCartao(visivel)}. A loja confirma na página.`,
    );
    yield* dizerAoFio(
      novo.threadId,
      `[Joca Studio] O dono aprovou. Escrevi o cartão ${visivel === undefined ? "" : `${visivel.brand} ••${visivel.last4} `}para ${valor} em ${resumo.host} e carreguei em «${preparacao.submit.nome}». Lê a página para ver se a loja aceitou; não submetas outra vez. Se o banco pedir confirmação, chama joca_pay com action "bank_wait" e paymentId "${novo.id}" e espera; nunca leias SMS nem códigos.`,
    );
  });

  const decidir: JocaPagamentos["Service"]["decidir"] = Effect.fn("JocaPagamentos.decidir")(
    function* (input) {
      const agora = yield* Clock.currentTimeMillis;
      const atual = yield* obter(input.paymentId);
      const visivel = yield* cartaoVisivel(atual.cardId);
      // The request leaves "aberto" under the lock: one proof, one use.
      const tomado = yield* cadeado.withPermits(1)(
        Effect.gen(function* () {
          const pagamento = yield* obter(input.paymentId);
          if (pagamento.estado === "expirou") {
            return yield* erro("expired", "This payment request expired.");
          }
          if (pagamento.estado !== "aberto") {
            return yield* erro("conflict", "This payment was already decided.");
          }
          if (Date.parse(pagamento.expiraEm) <= agora) return { expirou: pagamento } as const;
          if (input.decision === "decline") {
            const novo: PagamentoGuardado = { ...pagamento, estado: "recusado" };
            yield* gravar(pagamentos.map((p) => (p.id === novo.id ? novo : p)));
            return { recusado: novo } as const;
          }
          const prova = input.proof;
          const aprovador =
            prova === undefined
              ? undefined
              : (yield* cofre.aprovadores).find((candidato) => candidato.id === prova.deviceId);
          if (
            prova === undefined ||
            aprovador === undefined ||
            !verificarAssinatura(
              aprovador.publicKeyJwk,
              desafioDe(pagamento, visivel),
              prova.signature,
            )
          ) {
            return yield* erro(
              "biometric",
              "Approve in the desktop app or on the phone, with biometrics.",
            );
          }
          const novo: PagamentoGuardado = {
            ...pagamento,
            estado: "aprovado",
            decididoPor: aprovador.id,
          };
          yield* gravar(pagamentos.map((p) => (p.id === novo.id ? novo : p)));
          return { aprovado: novo } as const;
        }),
      );
      if ("expirou" in tomado) {
        yield* expirar(tomado.expirou);
        return yield* erro("expired", "This payment request expired.");
      }
      if ("recusado" in tomado) {
        const novo = tomado.recusado;
        const resumo = resumoDe(novo);
        yield* fecharAviso(novo, "declined");
        yield* registar(resumo, "recusado", doDono);
        yield* dizerAoFio(
          novo.threadId,
          `[Joca Studio] O dono recusou o pagamento de ${formatarValor(novo.amountMinor, novo.currency)} em ${resumo.host}. Não tentes por outra via.`,
        );
        return vista(novo, visivel, agora);
      }
      const aprovado = tomado.aprovado;
      yield* fecharAviso(aprovado, "approved");
      const avaliacao = yield* limites.avaliarPagamento({
        paymentId: aprovado.id,
        cardId: aprovado.cardId,
        amountMinor: aprovado.amountMinor,
        currency: aprovado.currency,
        merchant: aprovado.merchant || resumoDe(aprovado).host,
        threadId: aprovado.threadId,
      });
      if (avaliacao._tag === "Pausar") {
        const novo = yield* mudarEstado(aprovado, "pausado", avaliacao.motivo);
        yield* registar(resumoDe(novo), "pausado", doSistema, avaliacao.motivo);
        return vista(novo, visivel, agora);
      }
      if (avaliacao._tag === "Recusar") {
        yield* falhar(aprovado, "recusado-limites", avaliacao.motivo);
        return vista({ ...aprovado, estado: "recusado-limites" }, visivel, agora);
      }
      const cartao = yield* cofre
        .cartaoParaEntrar(aprovado.cardId, aprovado.cardRev)
        .pipe(Effect.orElseSucceed(() => null));
      if (cartao === null) {
        yield* falhar(aprovado, "falhou", "o cartão mudou depois do pedido");
        return vista({ ...aprovado, estado: "falhou" }, visivel, agora);
      }
      yield* registar(resumoDe(aprovado), "aprovado", doDono);
      const fiber = yield* entrar(
        aprovado,
        {
          number: cartao.number,
          cvc: cartao.cvc,
          holder: cartao.holder,
          expMonth: cartao.expMonth,
          expYear: cartao.expYear,
        },
        visivel,
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("JOCA could not finish a card entry", {
            paymentId: aprovado.id,
            cause,
          }),
        ),
        Effect.forkIn(escopo),
      );
      emFundo.set(aprovado.id, fiber);
      return vista(aprovado, visivel, agora);
    },
  );

  const esperarBanco: JocaPagamentos["Service"]["esperarBanco"] = Effect.fn(
    "JocaPagamentos.esperarBanco",
  )(function* ({ paymentId, threadId }) {
    const pagamento = pagamentos.find((atual) => atual.id === paymentId);
    if (pagamento === undefined || pagamento.threadId !== threadId) {
      return recusa("Unknown paymentId for this chat.");
    }
    const resumo = resumoDe(pagamento);
    const cartao = yield* cartaoVisivel(pagamento.cardId);
    yield* avisos
      .criar({
        kind: "needsYou",
        title: "O banco pediu confirmação: confirma na app do banco",
        body: `${formatarValor(pagamento.amountMinor, pagamento.currency)} em ${resumo.host} com ${textoDoCartao(cartao)}.`,
        urgent: true,
        source: { type: "payment" },
        target: { environmentId: null, threadId },
      })
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("JOCA could not create a bank notice", { detail: error.detail }),
        ),
      );
    yield* registar(
      resumo,
      pagamento.estado,
      doChat(threadId),
      "o banco pediu confirmação",
      "notified",
    );
    return {
      status: "bank_wait",
      paymentId,
      reason:
        "The owner was asked to confirm in the bank's app. Wait, then read the page; never read SMS or codes.",
    } satisfies JocaPayResult;
  });

  const retomar: JocaPagamentos["Service"]["retomar"] = Effect.fn("JocaPagamentos.retomar")(
    function* (pausa) {
      const pagamento = pagamentos.find(
        (atual) => atual.id === pausa.paymentId && atual.estado === "pausado",
      );
      if (pagamento === undefined) return;
      const preparada = yield* preparar(pagamento);
      if ("erro" in preparada) return yield* falhar(pagamento, "falhou", preparada.erro);
      yield* abrirPedido(pagamento, preparada);
    },
    (effect, pausa) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("JOCA could not resume a paused payment", {
            paymentId: pausa.paymentId,
            cause,
          }),
        ),
      ),
  );

  const varrer: JocaPagamentos["Service"]["varrer"] = Effect.gen(function* () {
    const agora = yield* Clock.currentTimeMillis;
    for (const pagamento of pagamentos) {
      if (pagamento.estado === "aberto" && Date.parse(pagamento.expiraEm) <= agora) {
        yield* expirar(pagamento);
      }
    }
    for (const pagamento of pagamentos) {
      // The spending limits drop a pause after 7 days without telling anyone: close it here too.
      if (
        pagamento.estado === "pausado" &&
        agora - Date.parse(pagamento.criadoEm) > JOCA_REG_PAUSA_EXPIRY_MS
      ) {
        const novo = yield* mudarEstado(pagamento, "expirou", "7 dias em pausa");
        yield* registar(resumoDe(novo), "expirou", doSistema, "7 dias em pausa");
      }
    }
    const podados = podarPagamentos(pagamentos, agora);
    if (podados.length !== pagamentos.length) yield* gravar(podados).pipe(cadeado.withPermits(1));
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("JOCA could not sweep payments", { cause })),
  );

  const arrancar: JocaPagamentos["Service"]["arrancar"] = Effect.gen(function* () {
    for (const pagamento of pagamentos) {
      if (pagamento.estado === "a-entrar") {
        const novo = yield* mudarEstado(pagamento, "incerto", NO_ARRANQUE.aEntrar);
        const resumo = resumoDe(novo);
        yield* registar(resumo, "incerto", doSistema, NO_ARRANQUE.aEntrar);
        yield* dizerAoFio(
          novo.threadId,
          `[Joca Studio] A operação do cartão não terminou. O cartão ou o pagamento podem ter chegado a ${resumo.host}. Verifica a encomenda; não repitas.`,
        );
      } else if (pagamento.estado === "aprovado") {
        yield* falhar(pagamento, "falhou", NO_ARRANQUE.aprovado);
      }
    }
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("JOCA could not recover payments at start", { cause }),
    ),
  );

  const servico = JocaPagamentos.of({
    pedir,
    ler,
    decidir,
    esperarBanco,
    retomar,
    varrer,
    arrancar,
  });
  return { servico, emFundo };
});

export const layer = Layer.effect(
  JocaPagamentos,
  makeComFundo.pipe(Effect.map(({ servico }) => servico)),
);

export type ComFundo = Effect.Success<typeof makeComFundo>;
