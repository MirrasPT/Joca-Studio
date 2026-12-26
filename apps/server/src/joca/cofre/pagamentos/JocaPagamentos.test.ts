// JOCA: COFRE-SRV
import * as NodeUtil from "node:util";

import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EnvironmentId,
  type JocaLogEntry,
  type JocaNotice,
  JocaPaymentView,
  JocaPayResult,
  JocaRoutineError,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../../config.ts";
import type * as McpInvocationContext from "../../../mcp/McpInvocationContext.ts";
import { liveThreadShell } from "../../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import {
  type AvaliacaoDoPagamento,
  type EntradaNova,
  JocaLimites,
  JocaRegisto,
  JocaRegras,
} from "../../assistente/reg/tipos.ts";
import * as JocaRegistoLayer from "../../assistente/reg/registo/JocaRegisto.ts";
import * as JocaAvisos from "../../assistente/rotinas/avisos/JocaAvisos.ts";
import { gravarMaquina, gravarPagamentos } from "../armazem.ts";
import * as JocaCofreLayer from "../JocaCofre.ts";
import { definirMaosDoCofre } from "../ligacoes.ts";
import {
  CARTAO_DE_TESTE,
  chaveDeTeste,
  parDeTeste,
  SEGREDOS_DE_TESTE,
  semIds,
} from "../testkit.ts";
import {
  JocaCofre,
  type MaosDoCofre,
  type PagamentoGuardado,
  type PreparacaoDoCheckout,
  type ResultadoDaEntrada,
} from "../tipos.ts";
import { podePagarAqui } from "./ferramenta.ts";
import * as JocaPagamentosLayer from "./JocaPagamentos.ts";

const AGORA = Date.parse("2026-12-01T10:00:00.000Z");
const iso = (millis: number) => DateTime.formatIso(DateTime.makeUnsafe(millis));
const threadId = ThreadId.make("thread:joca");
const computador = parDeTeste();
const preparacao: PreparacaoDoCheckout = {
  pageOrigin: "https://loja.test",
  documento: "doc-1",
  campos: {
    number: { selector: "aria-ref=e1", origin: "https://js.pagamentos.test" },
    expiry: { selector: "aria-ref=e2", origin: "https://js.pagamentos.test", format: "MM/YY" },
  },
  submit: { selector: "aria-ref=e9", origin: "https://loja.test", nome: "Pagar" },
};
const pedido = {
  tabId: "tab-1",
  amount: "12.50",
  currency: "EUR",
  merchant: "Loja Teste",
  card: "4242",
  fields: {
    number: "aria-ref=e1",
    expiry: { ref: "aria-ref=e2", format: "MM/YY" as const },
    cvc: "aria-ref=e3",
  },
  submit: "aria-ref=e9",
  threadId,
};

const semSegredos = (texto: string) => {
  for (const segredo of SEGREDOS_DE_TESTE) assert.notInclude(semIds(texto), segredo);
};

/** A second Visa, so a hint like "visa" is ambiguous. */
const OUTRO_CARTAO = {
  ...CARTAO_DE_TESTE,
  label: "Trabalho",
  number: "4000 0566 5566 5556",
  cvc: "321",
} as const;

const chatPrincipal = {
  thread: { threadId, providerSessionId: "s", providerInstanceId: ProviderInstanceId.make("x") },
  joca: true,
} as unknown as McpInvocationContext.McpInvocationScope;

/** The payment states of the REG log file's payment lines, in order. */
const estadosNoFicheiro = (texto: string) =>
  texto
    .split("\n")
    .filter((linha) => linha !== "")
    .map((linha) => JSON.parse(linha) as JocaLogEntry)
    .filter((entrada) => entrada.kind === "payment")
    .map((entrada) => entrada.payment?.state);

const montar = (opcoes: { readonly host?: EnvironmentId } = {}) => {
  const ordem: Array<string> = [];
  const avisos: Array<JocaNotice> = [];
  const registos: Array<EntradaNova> = [];
  const mensagens: Array<string> = [];
  const entradas: Array<{ readonly number: string; readonly cvc: string }> = [];
  const logs: Array<string> = [];
  const estado = {
    regra: "ask" as "ask" | "block",
    limites: [] as Array<AvaliacaoDoPagamento>,
    entrar: { _tag: "Submetido" } as ResultadoDaEntrada,
    avisoFalha: false,
  };
  const maos: MaosDoCofre = {
    preparar: async () => {
      ordem.push("preparar");
      return preparacao;
    },
    entrar: async (input) => {
      ordem.push("entrar");
      entradas.push({ number: input.cartao.number, cvc: input.cartao.cvc });
      return estado.entrar;
    },
    preencherItem: async () => ({ erro: "not used" }),
  };
  const servicos = (baseDir: string) => {
    const base = Layer.mergeAll(
      Layer.effect(
        ServerConfig.ServerConfig,
        Effect.gen(function* () {
          const config = yield* Effect.service(ServerConfig.ServerConfig).pipe(
            Effect.provide(ServerConfig.layerTest(baseDir, baseDir)),
          );
          return {
            ...config,
            jocaCofre: {
              chave: Redacted.make(chaveDeTeste()),
              aprovador: { id: "pc", publicKeyJwk: computador.jwk },
            },
          };
        }),
      ),
      SecureRandom.layerWebCrypto,
    );
    // The REG's real log writes its JSONL file; every entry is also kept here for the asserts.
    const registoReal = Layer.effect(
      JocaRegisto,
      Effect.gen(function* () {
        const real = yield* JocaRegisto;
        return JocaRegisto.of({
          ...real,
          registar: (entrada) =>
            Effect.sync(() => void registos.push(entrada)).pipe(
              Effect.andThen(real.registar(entrada)),
            ),
        });
      }),
    ).pipe(Layer.provide(JocaRegistoLayer.layer), Layer.provide(base));
    return Layer.mergeAll(
      base,
      registoReal,
      Layer.mock(JocaAvisos.JocaAvisos)({
        criar: (novo) =>
          Effect.suspend(() => {
            if (estado.avisoFalha) {
              return Effect.fail(new JocaRoutineError({ reason: "io", detail: "disco cheio" }));
            }
            const { ignorarSilencio: _ignorar, ...resto } = novo;
            const aviso: JocaNotice = {
              ...resto,
              id: `aviso-${avisos.length + 1}`,
              status: "open",
              createdAt: iso(AGORA),
              quiet: false,
            };
            avisos.push(aviso);
            return Effect.succeed(aviso);
          }),
        atualizar: (id, mudar) =>
          Effect.sync(() => {
            const indice = avisos.findIndex((aviso) => aviso.id === id);
            avisos[indice] = mudar(avisos[indice]!);
            return avisos[indice]!;
          }),
      }),
      Layer.mock(JocaRegras)({
        regraPara: () =>
          Effect.sync(() => {
            ordem.push("regras");
            return estado.regra;
          }),
      }),
      Layer.mock(JocaLimites)({
        avaliarPagamento: () =>
          Effect.sync(() => {
            ordem.push("limites");
            return estado.limites.shift() ?? { _tag: "Seguir" as const };
          }),
      }),
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
        sendToThread: (input) =>
          Effect.sync(() => {
            mensagens.push(input.text);
            return {} as never;
          }),
      }),
    );
  };
  const correr = <A, E>(
    body: (ctx: {
      readonly pagamentos: JocaPagamentosLayer.ComFundo["servico"];
      readonly emFundo: JocaPagamentosLayer.ComFundo["emFundo"];
      readonly cofre: JocaCofre["Service"];
      readonly cardId: string;
      readonly pasta: string;
      /** The REG's JSONL files, once the background writer has every entry logged so far. */
      readonly ficheiroDoRegisto: Effect.Effect<string, never, Scope.Scope>;
      readonly reconstruir: Effect.Effect<
        JocaPagamentosLayer.ComFundo,
        never,
        FileSystem.FileSystem | Path.Path | Scope.Scope
      >;
    }) => Effect.Effect<
      A,
      E,
      FileSystem.FileSystem | Path.Path | SecureRandom.SecureRandom | Scope.Scope
    >,
  ) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-pagamentos-" });
      const stateDir = path.join(baseDir, "userdata");
      const pasta = path.join(stateDir, "joca-cofre");
      yield* TestClock.setTime(AGORA);
      if (opcoes.host !== undefined) {
        yield* gravarMaquina(pasta, opcoes.host).pipe(
          Effect.provide(SecureRandom.layerWebCrypto),
          Effect.orDie,
        );
      }
      yield* Effect.acquireRelease(
        Effect.sync(() => definirMaosDoCofre(maos)),
        () => Effect.sync(() => definirMaosDoCofre(undefined)),
      );
      const contexto = yield* Layer.build(
        JocaCofreLayer.layer.pipe(Layer.provideMerge(servicos(baseDir))),
      );
      const reconstruir = JocaPagamentosLayer.makeComFundo.pipe(
        Effect.provide(contexto),
        Effect.orDie,
      );
      const { servico, emFundo } = yield* reconstruir;
      const cofre = yield* Effect.service(JocaCofre).pipe(Effect.provide(contexto));
      const registo = yield* Effect.service(JocaRegisto).pipe(Effect.provide(contexto));
      const cardId =
        opcoes.host === undefined
          ? (yield* cofre.juntarCartao(CARTAO_DE_TESTE).pipe(Effect.orDie)).id
          : "";
      const ficheiroDoRegisto = Effect.gen(function* () {
        const gravadas = registo.recentes(500).pipe(Effect.map((lista) => lista.length));
        const espera = yield* registo.mudancas.pipe(
          Stream.mapEffect(() => gravadas),
          Stream.takeUntil((quantas) => quantas >= registos.length),
          Stream.runDrain,
          Effect.forkScoped,
        );
        yield* Effect.yieldNow;
        if ((yield* gravadas) >= registos.length) yield* Fiber.interrupt(espera);
        else yield* Fiber.join(espera);
        const dir = path.join(stateDir, "joca-reg", "registo");
        let texto = "";
        for (const nome of yield* fileSystem.readDirectory(dir).pipe(Effect.orDie)) {
          texto += yield* fileSystem.readFileString(path.join(dir, nome)).pipe(Effect.orDie);
        }
        return texto;
      });
      return yield* body({
        pagamentos: servico,
        emFundo,
        cofre,
        cardId,
        pasta,
        ficheiroDoRegisto,
        reconstruir,
      }).pipe(Effect.provide(SecureRandom.layerWebCrypto));
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(
          Logger.layer(
            [Logger.make(({ message }) => void logs.push(NodeUtil.inspect(message, { depth: 8 })))],
            { mergeWithExisting: false },
          ),
          NodeServices.layer,
        ),
      ),
    );
  const tudoSemSegredos = (resultados: ReadonlyArray<unknown>) => {
    semSegredos(JSON.stringify(resultados));
    semSegredos(JSON.stringify(avisos));
    semSegredos(JSON.stringify(registos));
    semSegredos(mensagens.join("\n"));
    semSegredos(logs.join("\n"));
  };
  return { ordem, avisos, registos, mensagens, entradas, estado, maos, correr, tudoSemSegredos };
};

const encodeResultado = Schema.encodeSync(JocaPayResult);
const encodeVista = Schema.encodeSync(JocaPaymentView);

it.effect("asks after the rules and limits, and pays once with a signed approval", () => {
  const { ordem, avisos, registos, mensagens, entradas, correr, tudoSemSegredos } = montar();
  return correr(({ pagamentos, emFundo, ficheiroDoRegisto }) =>
    Effect.gen(function* () {
      const pedido1 = yield* pagamentos.pedir(pedido);
      assert.strictEqual(pedido1.status, "waiting_owner");
      assert.deepStrictEqual(ordem, ["regras", "limites", "preparar"]);
      const aviso = avisos[0]!;
      assert.strictEqual(aviso.title, "Aprovar pagamento: 12,50 EUR em loja.test");
      assert.isTrue(aviso.urgent);
      assert.deepStrictEqual(aviso.source, { type: "payment" });
      assert.deepStrictEqual(aviso.action, { type: "payment", paymentId: pedido1.paymentId! });
      assert.strictEqual(aviso.expiresAt, iso(AGORA + 15 * 60_000));
      assert.include(aviso.body, "Visa ••4242 (Pessoal)");
      assert.include(aviso.body, "https://js.pagamentos.test");
      assert.include(aviso.body, "Loja indicada pelo assistente: Loja Teste");
      const paymentId = pedido1.paymentId!;
      const vista = yield* pagamentos.ler(paymentId);
      const desafio = vista.challenge!;
      assert.strictEqual(desafio.split("\n").length, 5);
      assert.include(desafio, "12,50 EUR em loja.test com Visa ••4242");

      const semProva = yield* pagamentos
        .decidir({ paymentId, decision: "approve" })
        .pipe(Effect.flip);
      assert.strictEqual(semProva.reason, "biometric");
      assert.strictEqual((yield* pagamentos.ler(paymentId)).state, "asked");
      const desconhecido = yield* pagamentos
        .decidir({
          paymentId,
          decision: "approve",
          proof: { deviceId: "outro", signature: computador.assinar(desafio) },
        })
        .pipe(Effect.flip);
      assert.strictEqual(desconhecido.reason, "biometric");

      const prova = { deviceId: "pc", signature: computador.assinar(desafio) };
      const aprovado = yield* pagamentos.decidir({ paymentId, decision: "approve", proof: prova });
      assert.strictEqual(aprovado.state, "approved");
      yield* Fiber.join(emFundo.get(paymentId)!);
      assert.deepStrictEqual(ordem, ["regras", "limites", "preparar", "limites", "entrar"]);
      assert.deepStrictEqual(entradas, [{ number: "4242424242424242", cvc: "987" }]);
      assert.strictEqual((yield* pagamentos.ler(paymentId)).state, "paid");
      assert.include(mensagens.at(-1)!, "••4242");
      assert.include(mensagens.at(-1)!, "não submetas outra vez");
      assert.isTrue(
        avisos.some((item) => item.title === "Pagamento submetido: 12,50 EUR em loja.test"),
      );
      const outraVez = yield* pagamentos
        .decidir({ paymentId, decision: "approve", proof: prova })
        .pipe(Effect.flip);
      assert.strictEqual(outraVez.reason, "conflict");
      assert.deepStrictEqual(
        registos.filter((entrada) => entrada.kind === "payment").map((e) => e.payment?.state),
        ["asked", "approved", "paid"],
      );
      tudoSemSegredos([
        encodeResultado(pedido1),
        encodeVista(yield* pagamentos.ler(paymentId)),
        semProva.detail,
      ]);
      const ficheiro = yield* ficheiroDoRegisto;
      semSegredos(ficheiro);
      assert.deepStrictEqual(estadosNoFicheiro(ficheiro), ["asked", "approved", "paid"]);
    }),
  );
});

it.effect("a rule block or the limits refuse before the page is prepared", () => {
  const { ordem, avisos, registos, estado, correr, tudoSemSegredos } = montar();
  return correr(({ pagamentos }) =>
    Effect.gen(function* () {
      estado.regra = "block";
      const bloqueado = yield* pagamentos.pedir(pedido);
      assert.strictEqual(bloqueado.status, "refused");
      assert.deepStrictEqual(ordem, ["regras"]);
      estado.regra = "ask";
      estado.limites.push({ _tag: "Recusar", razao: "perPayment", motivo: "Passa o máximo." });
      const recusado = yield* pagamentos.pedir(pedido);
      assert.deepStrictEqual(recusado, { status: "refused", reason: "Passa o máximo." });
      assert.strictEqual(avisos.length, 0);
      assert.notInclude(ordem, "preparar");
      assert.deepStrictEqual(
        registos.filter((entrada) => entrada.kind === "payment").map((e) => e.payment?.state),
        ["refused", "refused"],
      );
      tudoSemSegredos([bloqueado, recusado]);
    }),
  );
});

it.effect("pauses over the monthly limit and resumes by preparing the page again", () => {
  const { ordem, avisos, estado, correr, tudoSemSegredos } = montar();
  return correr(({ pagamentos, ficheiroDoRegisto }) =>
    Effect.gen(function* () {
      estado.limites.push({ _tag: "Pausar", pausaId: "pausa-1", motivo: "Teto." });
      const pausado = yield* pagamentos.pedir(pedido);
      assert.strictEqual(pausado.status, "paused");
      assert.strictEqual(avisos.length, 0);
      assert.strictEqual((yield* pagamentos.ler(pausado.paymentId!)).state, "paused");
      yield* pagamentos.retomar({
        paymentId: pausado.paymentId!,
        cardId: "c",
        amountMinor: 1250,
        currency: "EUR",
        merchant: "Loja Teste",
        threadId,
        pausaId: "pausa-1",
        criadoEm: "",
        expiraEm: "",
      });
      assert.deepStrictEqual(ordem, ["regras", "limites", "preparar"]);
      assert.strictEqual(avisos[0]?.action?.type, "payment");
      assert.strictEqual((yield* pagamentos.ler(pausado.paymentId!)).state, "asked");
      const ficheiro = yield* ficheiroDoRegisto;
      semSegredos(ficheiro);
      assert.deepStrictEqual(estadosNoFicheiro(ficheiro), ["paused", "asked"]);
      tudoSemSegredos([encodeResultado(pausado)]);
    }),
  );
});

it.effect("checks the limits again on approval and refuses without entering the card", () => {
  const { ordem, estado, correr } = montar();
  return correr(({ pagamentos }) =>
    Effect.gen(function* () {
      const { paymentId } = yield* pagamentos.pedir(pedido);
      const desafio = (yield* pagamentos.ler(paymentId!)).challenge!;
      estado.limites.push({ _tag: "Recusar", razao: "perPayment", motivo: "Passa o máximo." });
      const vista = yield* pagamentos.decidir({
        paymentId: paymentId!,
        decision: "approve",
        proof: { deviceId: "pc", signature: computador.assinar(desafio) },
      });
      assert.strictEqual(vista.state, "refused");
      assert.notInclude(ordem, "entrar");
    }),
  );
});

it.effect("expires after 15 minutes and tells the thread", () => {
  const { avisos, registos, mensagens, correr, tudoSemSegredos } = montar();
  return correr(({ pagamentos, ficheiroDoRegisto }) =>
    Effect.gen(function* () {
      const pedido1 = yield* pagamentos.pedir(pedido);
      const { paymentId } = pedido1;
      const desafio = (yield* pagamentos.ler(paymentId!)).challenge!;
      yield* TestClock.adjust("15 minutes");
      yield* TestClock.adjust("1 second");
      yield* pagamentos.varrer;
      assert.strictEqual((yield* pagamentos.ler(paymentId!)).state, "expired");
      assert.strictEqual(avisos[0]?.status, "expired");
      assert.strictEqual(
        mensagens.at(-1),
        "[Joca Studio] O dono não aprovou em 15 minutos; o pagamento não foi feito.",
      );
      assert.strictEqual(registos.at(-1)?.payment?.state, "expired");
      const tarde = yield* pagamentos
        .decidir({
          paymentId: paymentId!,
          decision: "approve",
          proof: { deviceId: "pc", signature: computador.assinar(desafio) },
        })
        .pipe(Effect.flip);
      assert.strictEqual(tarde.reason, "expired");
      const ficheiro = yield* ficheiroDoRegisto;
      semSegredos(ficheiro);
      assert.deepStrictEqual(estadosNoFicheiro(ficheiro), ["asked", "expired"]);
      tudoSemSegredos([
        encodeResultado(pedido1),
        encodeVista(yield* pagamentos.ler(paymentId!)),
        tarde.detail,
      ]);
    }),
  );
});

it.effect("a declined, failed or uncertain entry and a changed card each end clearly", () => {
  const { ordem, mensagens, estado, correr, tudoSemSegredos } = montar();
  return correr(({ pagamentos, emFundo, cofre, cardId, ficheiroDoRegisto }) =>
    Effect.gen(function* () {
      const aprovar = (paymentId: string) =>
        pagamentos.ler(paymentId).pipe(
          Effect.flatMap((vista) =>
            pagamentos.decidir({
              paymentId,
              decision: "approve",
              proof: { deviceId: "pc", signature: computador.assinar(vista.challenge!) },
            }),
          ),
        );
      const recusado = (yield* pagamentos.pedir(pedido)).paymentId!;
      yield* pagamentos.decidir({ paymentId: recusado, decision: "decline" });
      assert.strictEqual((yield* pagamentos.ler(recusado)).state, "declined");
      assert.include(mensagens.at(-1)!, "O dono recusou o pagamento de 12,50 EUR em loja.test");

      estado.entrar = { _tag: "NaoEntrou", motivo: "o botão continuou desativado" };
      const falhou = (yield* pagamentos.pedir(pedido)).paymentId!;
      yield* aprovar(falhou);
      yield* Fiber.join(emFundo.get(falhou)!);
      assert.strictEqual((yield* pagamentos.ler(falhou)).state, "failed");
      assert.include(mensagens.at(-1)!, "Nada foi escrito na página");

      estado.entrar = { _tag: "Incerto", motivo: "a página fechou" };
      const incerto = (yield* pagamentos.pedir(pedido)).paymentId!;
      yield* aprovar(incerto);
      yield* Fiber.join(emFundo.get(incerto)!);
      assert.strictEqual((yield* pagamentos.ler(incerto)).state, "uncertain");
      assert.include(mensagens.at(-1)!, "não repitas");

      const mudou = (yield* pagamentos.pedir(pedido)).paymentId!;
      yield* cofre.mudarCartao({ id: cardId, cvc: "123" });
      const entradasAntes = ordem.filter((passo) => passo === "entrar").length;
      const vista = yield* aprovar(mudou);
      assert.strictEqual(vista.state, "failed");
      assert.strictEqual(ordem.filter((passo) => passo === "entrar").length, entradasAntes);
      const ficheiro = yield* ficheiroDoRegisto;
      semSegredos(ficheiro);
      const estados = estadosNoFicheiro(ficheiro);
      assert.includeMembers(estados, ["declined", "failed", "uncertain"]);
      assert.strictEqual(
        estados.filter((estadoNoRegisto) => estadoNoRegisto === "failed").length,
        2,
      );
      const vistas: Array<unknown> = [];
      for (const id of [recusado, falhou, incerto, mudou]) {
        vistas.push(encodeVista(yield* pagamentos.ler(id)));
      }
      tudoSemSegredos(vistas);
    }),
  );
});

it.effect("asks the owner to confirm in the bank's app, with nothing to decide", () => {
  const { avisos, correr, tudoSemSegredos } = montar();
  return correr(({ pagamentos, ficheiroDoRegisto }) =>
    Effect.gen(function* () {
      const { paymentId } = yield* pagamentos.pedir(pedido);
      const resultado = yield* pagamentos.esperarBanco({ paymentId: paymentId!, threadId });
      assert.strictEqual(resultado.status, "bank_wait");
      const aviso = avisos.at(-1)!;
      assert.strictEqual(aviso.title, "O banco pediu confirmação: confirma na app do banco");
      assert.isTrue(aviso.urgent);
      assert.isUndefined(aviso.action);
      const outro = yield* pagamentos.esperarBanco({
        paymentId: paymentId!,
        threadId: ThreadId.make("thread:outro"),
      });
      assert.strictEqual(outro.status, "refused");
      const ficheiro = yield* ficheiroDoRegisto;
      semSegredos(ficheiro);
      tudoSemSegredos([encodeResultado(resultado), encodeResultado(outro)]);
    }),
  );
});

it.effect(
  "at start, an entry cut short is uncertain and an approval not started has failed",
  () => {
    const { mensagens, correr } = montar();
    return correr(({ pasta, reconstruir }) =>
      Effect.gen(function* () {
        const base: PagamentoGuardado = {
          id: "p-a",
          threadId,
          tabId: "tab-1",
          cardId: "c1",
          cardRev: 1,
          amountMinor: 1250,
          currency: "EUR",
          merchant: "Loja",
          preparacao,
          refs: { fields: pedido.fields, submit: pedido.submit },
          nonce: "n",
          estado: "a-entrar",
          noticeId: null,
          criadoEm: iso(AGORA),
          expiraEm: iso(AGORA + 900_000),
        };
        yield* gravarPagamentos(pasta, [base, { ...base, id: "p-b", estado: "aprovado" }]).pipe(
          Effect.orDie,
        );
        const { servico } = yield* reconstruir;
        yield* servico.arrancar;
        assert.strictEqual((yield* servico.ler("p-a")).state, "uncertain");
        assert.strictEqual((yield* servico.ler("p-b")).state, "failed");
        assert.strictEqual(mensagens.length, 2);
      }),
    );
  },
);

it.effect("every answer to the model, even a refusal or an error, is free of card data", () => {
  const { estado, maos, avisos, correr, tudoSemSegredos } = montar();
  return correr(({ pagamentos, cofre, ficheiroDoRegisto }) =>
    Effect.gen(function* () {
      yield* cofre.juntarCartao(OUTRO_CARTAO);
      const ambiguo = yield* pagamentos.pedir({ ...pedido, card: "visa" });
      assert.strictEqual(ambiguo.status, "refused");
      assert.include(ambiguo.reason, "Say which card to use. Saved cards:");
      assert.include(ambiguo.reason, "Visa ••5556 (Trabalho)");
      const inexistente = yield* pagamentos.pedir({ ...pedido, card: "9999" });
      assert.strictEqual(inexistente.status, "refused");
      assert.include(inexistente.reason, "Say which card to use.");

      definirMaosDoCofre(undefined);
      const semMaos = yield* pagamentos.pedir(pedido);
      definirMaosDoCofre(maos);
      assert.deepStrictEqual(semMaos, { status: "refused", reason: "The browser is not ready." });

      estado.limites.push({ _tag: "Pausar", pausaId: "pausa-1", motivo: "Teto." });
      const pausado = yield* pagamentos.pedir(pedido);
      assert.strictEqual(pausado.status, "paused");

      const aEsperar = yield* pagamentos.pedir(pedido);
      assert.strictEqual(aEsperar.status, "waiting_owner");
      const banco = yield* pagamentos.esperarBanco({ paymentId: aEsperar.paymentId!, threadId });
      assert.strictEqual(banco.status, "bank_wait");

      estado.avisoFalha = true;
      const avisosAntes = avisos.length;
      const semAviso = yield* pagamentos.pedir(pedido);
      assert.deepStrictEqual(semAviso, {
        status: "refused",
        reason: "Could not ask the owner; try again later.",
      });
      assert.strictEqual(avisos.length, avisosAntes);

      const resultados = [ambiguo, inexistente, semMaos, pausado, aEsperar, banco, semAviso].map(
        (resultado) => encodeResultado(resultado),
      );
      tudoSemSegredos(resultados);
      const ficheiro = yield* ficheiroDoRegisto;
      semSegredos(ficheiro);
      for (const texto of [JSON.stringify(resultados), ficheiro]) {
        assert.notInclude(texto, "4000056655665556");
      }
    }),
  );
});

it.effect("a removed phone can no longer approve, and the request stays open", () => {
  const { correr } = montar();
  const telemovel = parDeTeste();
  return correr(({ pagamentos, emFundo, cofre }) =>
    Effect.gen(function* () {
      const inscricao = yield* cofre.inscrever({
        label: "Pixel 9",
        platform: "android",
        publicKeyJwk: telemovel.jwk,
      });
      const desafioDoAparelho = (yield* cofre.lerInscricao(inscricao.enrollmentId)).challenge!;
      yield* cofre.decidirInscricao({
        enrollmentId: inscricao.enrollmentId,
        decision: "approve",
        proof: { deviceId: "pc", signature: computador.assinar(desafioDoAparelho) },
      });
      const comTelemovel = (paymentId: string) =>
        pagamentos.ler(paymentId).pipe(
          Effect.flatMap((vista) =>
            pagamentos.decidir({
              paymentId,
              decision: "approve",
              proof: {
                deviceId: inscricao.deviceId,
                signature: telemovel.assinar(vista.challenge!),
              },
            }),
          ),
        );
      const antes = (yield* pagamentos.pedir(pedido)).paymentId!;
      assert.strictEqual((yield* comTelemovel(antes)).state, "approved");
      yield* Fiber.join(emFundo.get(antes)!);

      yield* cofre.tirarAprovador(inscricao.deviceId);
      const depois = (yield* pagamentos.pedir(pedido)).paymentId!;
      const recusa = yield* comTelemovel(depois).pipe(Effect.flip);
      assert.strictEqual(recusa.reason, "biometric");
      assert.strictEqual((yield* pagamentos.ler(depois)).state, "asked");
    }),
  );
});

it.effect("on another machine's vault, joca_pay is not offered and refuses", () => {
  const { ordem, avisos, correr } = montar({ host: EnvironmentId.make("env-cofre") });
  return correr(({ pagamentos }) =>
    Effect.gen(function* () {
      assert.isFalse(JocaCofreLayer.pagamentosAqui());
      assert.isFalse(podePagarAqui(chatPrincipal));
      assert.deepStrictEqual(yield* pagamentos.pedir(pedido), {
        status: "refused",
        reason: "Payments run only on the vault machine, with the vault open.",
      });
      assert.deepStrictEqual(ordem, []);
      assert.strictEqual(avisos.length, 0);
    }),
  );
});
