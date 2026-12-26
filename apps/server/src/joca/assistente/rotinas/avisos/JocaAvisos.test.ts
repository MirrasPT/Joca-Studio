// oxlint-disable effecttsgo/node-builtin-import -- the push signs its token with a real RSA key.
// JOCA: ROT
import * as NodeCrypto from "node:crypto";

import { assert, it } from "@effect/vitest";
import {
  AssistantId,
  EnvironmentId,
  type JocaNotice,
  type JocaRoutineError,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSecretStore from "../../../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../../../config.ts";
import * as SqlitePersistence from "../../../../persistence/Sqlite.ts";
import * as ServerSettings from "../../../../serverSettings.ts";
import { botoesDoAviso, botoesDoCartao, NO_AVISO_DO_TELEMOVEL } from "@t3tools/shared/jocaAvisos";
import { vigiarChats } from "../../../avisos/chats.ts";
import { registarDonoDoFio } from "../../../avisos/dono.ts";
import {
  definirLeituraDaMaquina,
  esquecerLigacao,
  esquecerPresenca,
  registarUso,
} from "../../../avisos/presenca.ts";
import type { AvisoNovo } from "../tipos.ts";
import { esquecerTokenOAuth } from "./push.ts";
import {
  avisosDaVigia,
  compararTrabalhadores,
  type TrabalhadorLido,
} from "../verificacoes/trabalhadores.ts";
import * as JocaAvisos from "./JocaAvisos.ts";

// Quiet all day but one minute, so the test does not depend on the machine's zone.
const QUASE_SEMPRE = { start: "00:00", end: "23:59" };
const NO_SILENCIO = Date.parse("2026-11-30T12:00:00Z");

const feito: AvisoNovo = {
  kind: "done",
  title: "Rotina «Página»",
  body: "Mudou.",
  urgent: false,
  source: { type: "routine" },
};

const contaFirebase = new TextEncoder().encode(
  JSON.stringify({
    project_id: "projeto-teste",
    client_email: "push@projeto-teste.iam.gserviceaccount.test",
    private_key: NodeCrypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    }).privateKey,
  }),
);

const comAvisos = <A, E>(
  body: (
    pedidos: { count: number },
    /** Runs on a new service over the same files, as after a restart. */
    reabrir: <B, F>(depois: Effect.Effect<B, F, JocaAvisos.JocaAvisos>) => Effect.Effect<B, F>,
  ) => Effect.Effect<A, E, JocaAvisos.JocaAvisos>,
  /** What the person chooses while the test runs, over the choices below. */
  escolhas: Record<string, unknown> = {},
  /** With it the server has a Firebase account, and each push sent lands here. */
  pushes?: Queue.Queue<Record<string, string>>,
  /** Counts the reads of the notices file. */
  leituras?: { count: number },
) => {
  const pedidos = { count: 0 };
  return Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-avisos-test-" });
    const contado = Layer.effect(
      FileSystem.FileSystem,
      Effect.map(FileSystem.FileSystem, (real) => ({
        ...real,
        readFileString: (ficheiro: string, encoding?: string) => {
          if (leituras !== undefined && ficheiro.endsWith("avisos.json")) leituras.count++;
          return real.readFileString(ficheiro, encoding);
        },
      })),
    );
    const layer = JocaAvisos.layer.pipe(
      Layer.provide(contado),
      Layer.provide(
        Layer.mergeAll(
          ServerConfig.layerTest(baseDir, baseDir),
          SecureRandom.layerWebCrypto,
          Layer.mock(ServerSettings.ServerSettingsService)({
            getSettings: Effect.sync(
              () =>
                ({
                  jocaPerson: {
                    jocaQuietHours: {
                      value: JSON.stringify(QUASE_SEMPRE),
                      revision: 1,
                      updatedAt: "2026-11-30T12:00:00.000Z",
                    },
                    jocaMutedProjects: {
                      value: '["calado"]',
                      revision: 1,
                      updatedAt: "2026-11-30T12:00:00.000Z",
                    },
                    ...escolhas,
                  },
                }) as never,
            ),
          }),
          // No Firebase account: the computer still gets every notice.
          Layer.mock(ServerSecretStore.ServerSecretStore)({
            get: () =>
              pushes === undefined ? Effect.succeedNone : Effect.succeedSome(contaFirebase),
          }),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) => {
              pedidos.count++;
              if (pushes === undefined) return Effect.die("no HTTP without Firebase");
              const responder = (corpo: unknown) =>
                HttpClientResponse.fromWeb(request, Response.json(corpo));
              if (request.url.includes("oauth2")) {
                return Effect.succeed(responder({ access_token: "t", expires_in: 3600 }));
              }
              const { message } = JSON.parse(
                request.body._tag === "Uint8Array"
                  ? new TextDecoder().decode(request.body.body)
                  : "",
              ) as { message: { data: Record<string, string> } };
              return Queue.offer(pushes, message.data).pipe(Effect.as(responder({})));
            }),
          ),
        ),
      ),
    );
    const reaberta = Layer.fresh(layer).pipe(Layer.provide(NodeServices.layer), Layer.orDie);
    const reabrir = <B, F>(depois: Effect.Effect<B, F, JocaAvisos.JocaAvisos>) =>
      depois.pipe(Effect.provide(reaberta, { local: true }));
    return yield* body(pedidos, reabrir).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
};

it.effect("keeps done notices quiet during quiet hours but not what needs the owner", () =>
  comAvisos((pedidos) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NO_SILENCIO);
      const avisos = yield* JocaAvisos.JocaAvisos;
      const silencioso = yield* avisos.criar(feito);
      const urgente = yield* avisos.criar({ ...feito, kind: "needsYou", urgent: true });
      const manha = yield* avisos.criar({ ...feito, ignorarSilencio: true });
      assert.isTrue(silencioso.quiet);
      assert.isFalse(urgente.quiet);
      assert.isFalse(manha.quiet);
      assert.isFalse("ignorarSilencio" in manha);
      const snapshot = yield* avisos.ler;
      assert.strictEqual(snapshot.openCount, 3);
      assert.deepStrictEqual(
        snapshot.notices.map((aviso) => aviso.id),
        [manha.id, urgente.id, silencioso.id],
      );
      yield* Effect.yieldNow;
      assert.strictEqual(pedidos.count, 0);
    }),
  ),
);

const pedirEnvio = (requestId: string) => ({
  type: "permission" as const,
  requestId,
  assistantId: AssistantId.make("a1"),
  canAlways: false,
});
const enviar: AvisoNovo = {
  kind: "needsYou",
  title: "A Bia quer enviar um email",
  body: "um",
  urgent: true,
  source: { type: "rule" },
  action: pedirEnvio("p1"),
  chave: "permission:p1",
};

it.effect("calls again when a shared notice moves on to its next request", () =>
  Effect.gen(function* () {
    esquecerTokenOAuth();
    const pushes = yield* Queue.unbounded<Record<string, string>>();
    yield* comAvisos(
      () =>
        Effect.gen(function* () {
          const avisos = yield* JocaAvisos.JocaAvisos;
          yield* avisos.registarAparelho({ token: "t", platform: "android", label: "Pixel" });
          const { id } = yield* avisos.criar(enviar);
          assert.strictEqual((yield* Queue.take(pushes)).visto, "p1");
          const seguinte = yield* avisos.atualizar(id, (aviso) => ({
            ...aviso,
            body: "dois",
            action: pedirEnvio("p2"),
          }));
          assert.include(yield* Queue.take(pushes), { aviso_id: id, visto: "p2" });
          assert.isDefined(seguinte.calledAt);
          // The same request in other words calls nobody: the next push is the close.
          yield* avisos.atualizar(id, (aviso) => ({ ...aviso, body: "dois, com mais" }));
          yield* avisos.atualizar(id, (aviso) => ({ ...aviso, status: "approved" }));
          assert.strictEqual((yield* Queue.take(pushes)).fechados, id);
        }),
      {},
      pushes,
    );
  }),
);

it.effect("a next request that falls in the quiet hours only takes the answered one away", () =>
  Effect.gen(function* () {
    esquecerTokenOAuth();
    const pushes = yield* Queue.unbounded<Record<string, string>>();
    const semExcecoes = {
      jocaQuietExceptions: { value: "[]", revision: 1, updatedAt: "2026-11-30T12:00:00.000Z" },
    };
    yield* comAvisos(
      () =>
        Effect.gen(function* () {
          const avisos = yield* JocaAvisos.JocaAvisos;
          yield* avisos.registarAparelho({ token: "t", platform: "android", label: "Pixel" });
          yield* TestClock.setTime(NO_SILENCIO);
          // The first one called, as it would have before the quiet hours began.
          const { id } = yield* avisos.criar({ ...enviar, ignorarSilencio: true });
          assert.strictEqual((yield* Queue.take(pushes)).visto, "p1");
          const seguinte = yield* avisos.atualizar(id, (aviso) => ({
            ...aviso,
            action: pedirEnvio("p2"),
          }));
          assert.isTrue(seguinte.quiet);
          assert.strictEqual((yield* Queue.take(pushes)).fechados, id);
        }),
      semExcecoes,
      pushes,
    );
  }),
);

// JOCA: COFRE-SRV
it.effect("pushes an urgent card payment during quiet hours (COFRE-SRV)", () =>
  comAvisos(() =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NO_SILENCIO);
      const avisos = yield* JocaAvisos.JocaAvisos;
      const pagamento = yield* avisos.criar({
        kind: "needsYou",
        title: "Aprovar pagamento: 12,50 EUR em loja.test",
        body: "Cartão: Visa ••4242 (Pessoal)",
        urgent: true,
        source: { type: "payment" },
        action: { type: "payment", paymentId: "p1" },
      });
      const feitoDoPagamento = yield* avisos.criar({ ...feito, source: { type: "payment" } });
      assert.isFalse(pagamento.quiet);
      assert.isTrue(feitoDoPagamento.quiet);
    }),
  ),
);

it.effect("keeps to the bell what comes from a project the person muted on any machine", () =>
  comAvisos(() =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NO_SILENCIO);
      const avisos = yield* JocaAvisos.JocaAvisos;
      // Only muting is looked at here: the quiet hours would take every finished notice.
      const acabou = { ...feito, ignorarSilencio: true };
      const calado = yield* avisos.criar({ ...acabou, projectId: ProjectId.make("calado") });
      const outro = yield* avisos.criar({ ...acabou, projectId: ProjectId.make("outro") });
      const pedido = yield* avisos.criar({
        ...feito,
        kind: "needsYou",
        projectId: ProjectId.make("calado"),
      });
      assert.isTrue(calado.quiet);
      assert.isFalse(outro.quiet);
      assert.isFalse(pedido.quiet);
    }),
  ),
);

/** What the workers watch builds when a chat it saw running ends. */
const acabouNaVigia = (projeto: string): AvisoNovo => {
  const agora = DateTime.toDateUtc(DateTime.makeUnsafe(NO_SILENCIO));
  const fio: TrabalhadorLido = {
    environmentId: null,
    maquina: null,
    threadId: ThreadId.make(`fio-${projeto}`),
    projectId: ProjectId.make(projeto),
    titulo: "Corrigir o login",
    status: "running",
    runId: "run-1",
    pedido: null,
    classeDoErro: null,
    paragemPedida: false,
    atualizadoEm: NO_SILENCIO,
  };
  const antes = compararTrabalhadores(null, [fio], agora, 30).estado;
  const acabado = { ...fio, status: "completed" as const };
  return avisosDaVigia(compararTrabalhadores(antes, [acabado], agora, 30).mudancas)[0]!;
};

it.effect("mutes what the workers watch tells about a muted project or assistant", () =>
  comAvisos(
    () =>
      Effect.acquireUseRelease(
        Effect.sync(() =>
          registarDonoDoFio((threadId) =>
            Effect.succeed(
              threadId === "fio-da-ana" ? { assistantId: AssistantId.make("ana") } : {},
            ),
          ),
        ),
        () =>
          Effect.gen(function* () {
            yield* TestClock.setTime(NO_SILENCIO);
            const avisos = yield* JocaAvisos.JocaAvisos;
            const calado = yield* avisos.criar(acabouNaVigia("calado"));
            const daAna = yield* avisos.criar(acabouNaVigia("da-ana"));
            const outro = yield* avisos.criar(acabouNaVigia("outro"));
            assert.deepStrictEqual(
              [calado, daAna, outro].map(({ projectId, assistantId, quiet }) => [
                projectId,
                assistantId,
                quiet,
              ]),
              [
                ["calado", undefined, true],
                ["da-ana", "ana", true],
                ["outro", undefined, false],
              ],
            );
          }),
        (tirar) => Effect.sync(tirar),
      ),
    {
      jocaQuietHours: undefined,
      jocaMutedAssistants: {
        value: '["ana"]',
        revision: 1,
        updatedAt: "2026-11-30T12:00:00.000Z",
      },
    },
  ),
);

it.effect("calls once what the quiet hours kept and still waits for an answer", () => {
  const pessoa: Record<string, { value: string; revision: number; updatedAt: string }> = {};
  const escolher = (chave: string, valor: unknown) => {
    pessoa[chave] = {
      value: JSON.stringify(valor),
      revision: 1,
      updatedAt: "2026-11-30T12:00:00.000Z",
    };
  };
  escolher("jocaQuietHours", QUASE_SEMPRE);
  escolher("jocaQuietExceptions", []);
  return comAvisos(
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NO_SILENCIO);
        const avisos = yield* JocaAvisos.JocaAvisos;
        const pedido = yield* avisos.criar({ ...feito, kind: "needsYou" });
        const acabado = yield* avisos.criar(feito);
        assert.isTrue(pedido.quiet);

        yield* avisos.chamarAdiados();
        assert.isTrue((yield* avisos.obter(pedido.id)).quiet);

        escolher("jocaQuietHours", null);
        yield* TestClock.adjust("1 hour");
        yield* avisos.chamarAdiados();
        const chamado = yield* avisos.obter(pedido.id);
        assert.isFalse(chamado.quiet);
        assert.strictEqual(chamado.calledAt, "2026-11-30T13:00:00.000Z");
        // What only had something to tell stays in the bell.
        assert.isTrue((yield* avisos.obter(acabado.id)).quiet);

        yield* TestClock.adjust("1 hour");
        yield* avisos.chamarAdiados();
        assert.strictEqual((yield* avisos.obter(pedido.id)).calledAt, chamado.calledAt);
      }),
    pessoa,
  );
});

// Each shape is the one its producer builds: watch, alarm, card payment, spending limit, rule.
const PEDIDOS: Record<string, AvisoNovo> = {
  aprovacao: { ...feito, kind: "needsYou", source: { type: "workers" } },
  alarme: { ...feito, kind: "alarm" },
  pagamento: {
    ...feito,
    kind: "needsYou",
    source: { type: "payment" },
    action: { type: "payment", paymentId: "p1" },
  },
  teto: {
    ...feito,
    kind: "needsYou",
    source: { type: "spend" },
    action: { type: "spendLimit", cardId: "c1" },
  },
  comprar: {
    ...feito,
    kind: "needsYou",
    source: { type: "rule" },
    action: { type: "rule", requestId: "r1", threadId: ThreadId.make("fio"), actionKind: "buy" },
  },
};

it.effect.each([
  { desligada: "alarm", calados: ["alarme"] },
  { desligada: "needsYou", calados: ["aprovacao"] },
  { desligada: "payment", calados: ["pagamento", "teto", "comprar"] },
])(
  "keeps quiet only what the «$desligada» box lets through, once it is off",
  ({ desligada, calados }) =>
    comAvisos(
      () =>
        Effect.gen(function* () {
          yield* TestClock.setTime(NO_SILENCIO);
          const avisos = yield* JocaAvisos.JocaAvisos;
          const criados = yield* Effect.forEach(Object.entries(PEDIDOS), ([nome, pedido]) =>
            avisos.criar(pedido).pipe(Effect.map((aviso) => [nome, aviso.quiet] as const)),
          );
          assert.deepStrictEqual(
            criados.flatMap(([nome, quiet]) => (quiet ? [nome] : [])),
            calados,
          );
        }),
      {
        jocaQuietExceptions: {
          value: JSON.stringify(
            ["alarm", "needsYou", "payment"].filter((caixa) => caixa !== desligada),
          ),
          revision: 1,
          updatedAt: "2026-11-30T12:00:00.000Z",
        },
      },
    ),
);

const relato = (
  clientKind: "desktop-renderer" | "web" | "mobile",
  idleMs = 0,
): Parameters<typeof registarUso>[1] => ({
  clientKind,
  visible: true,
  recentlyInteracted: true,
  idleMs,
  ttlMs: 120_000,
  canNotify: true,
});
/** The window open and renewing, with nobody touching it. */
const parado = (clientKind: "desktop-renderer" | "web") => ({
  ...relato(clientKind),
  recentlyInteracted: false,
});
const usar = (ligacao: string, dados: ReturnType<typeof relato>, daMaquina = false) =>
  Effect.map(DateTime.now, (agora) =>
    registarUso(ligacao, dados, DateTime.toEpochMillis(agora), daMaquina),
  );
const maquina = (idleSeconds: number, locked: "true" | "false") =>
  definirLeituraDaMaquina(Effect.succeed({ idleSeconds, locked, stale: false }));

/** A registered phone and no quiet hours; each test says who was touched where. */
const comPresenca = <E>(
  body: Effect.Effect<void, E, JocaAvisos.JocaAvisos>,
  pushes: Queue.Queue<Record<string, string>>,
) =>
  comAvisos(
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NO_SILENCIO);
        const avisos = yield* JocaAvisos.JocaAvisos;
        yield* avisos.registarAparelho({ token: "tok", platform: "android", label: "Pixel" });
        yield* body;
      }),
    { jocaQuietHours: { value: "null", revision: 1, updatedAt: "2026-11-30T12:00:00.000Z" } },
    pushes,
  );
const doPresenca = <E>(nome: string, body: Effect.Effect<void, E, JocaAvisos.JocaAvisos>) =>
  it.effect(nome, () =>
    Effect.gen(function* () {
      esquecerPresenca();
      yield* comPresenca(body, yield* Queue.unbounded<Record<string, string>>());
    }).pipe(Effect.ensuring(Effect.sync(esquecerPresenca))),
  );
const ondeAcaba = Effect.gen(function* () {
  const avisos = yield* JocaAvisos.JocaAvisos;
  return (yield* avisos.criar(feito)).onlyOn;
});

it.effect("calls a finished work only where the person is, when it can get there", () =>
  Effect.gen(function* () {
    esquecerPresenca();
    const pushes = yield* Queue.unbounded<Record<string, string>>();
    yield* comAvisos(
      () =>
        Effect.gen(function* () {
          yield* TestClock.setTime(NO_SILENCIO);
          const avisos = yield* JocaAvisos.JocaAvisos;

          // Nothing known yet: everywhere.
          assert.isUndefined(yield* ondeAcaba);

          // The phone was used last but has no way to be reached once closed: everywhere.
          yield* usar("telemovel", relato("mobile"));
          esquecerLigacao("telemovel");
          yield* TestClock.adjust("150 seconds");
          assert.isUndefined(yield* ondeAcaba);

          yield* avisos.registarAparelho({ token: "tok", platform: "android", label: "Pixel" });
          assert.strictEqual(yield* ondeAcaba, "phone");
          assert.strictEqual((yield* Queue.take(pushes))["joca_kind"], "aviso");

          yield* usar("computador", relato("desktop-renderer"));
          assert.strictEqual(yield* ondeAcaba, "computer");
          // What needs a yes still calls both, and it is the first push after the finished one.
          const pedido = yield* avisos.criar({ ...feito, kind: "needsYou" });
          assert.isUndefined(pedido.onlyOn);
          assert.strictEqual((yield* Queue.take(pushes))["aviso_id"], pedido.id);

          // The phone is picked up: the computer's next heartbeat carries how long it sat idle.
          yield* TestClock.adjust("10 seconds");
          yield* usar("telemovel", relato("mobile"));
          yield* TestClock.adjust("1 minute");
          yield* usar("computador", relato("desktop-renderer", 70_000));
          assert.strictEqual(yield* ondeAcaba, "phone");

          // The computer that was used last went away: everywhere else it was used before.
          yield* TestClock.adjust("1 second");
          yield* usar("computador", relato("desktop-renderer"));
          esquecerLigacao("computador");
          assert.strictEqual(yield* ondeAcaba, "phone");

          // Hours with no touch, the window still open and renewing: nobody is there.
          yield* usar("computador", relato("desktop-renderer"));
          yield* TestClock.adjust("2 hours");
          yield* usar("computador", parado("desktop-renderer"));
          assert.isUndefined(yield* ondeAcaba);

          // The same for a phone used hours ago, which may be off by now.
          yield* usar("telemovel", relato("mobile"));
          yield* TestClock.adjust("2 hours");
          assert.isUndefined(yield* ondeAcaba);
        }),
      { jocaQuietHours: { value: "null", revision: 1, updatedAt: "2026-11-30T12:00:00.000Z" } },
      pushes,
    );
  }).pipe(Effect.ensuring(Effect.sync(esquecerPresenca))),
);

doPresenca(
  "calls only the computer in use, also while the person works in another app on it",
  Effect.gen(function* () {
    maquina(3, "false");
    yield* usar("computador", parado("desktop-renderer"), true);
    assert.strictEqual(yield* ondeAcaba, "computer");
    // A browser in use on another computer, allowed to notify.
    maquina(3_600, "false");
    yield* usar("browser", relato("web"));
    assert.strictEqual(yield* ondeAcaba, "computer");
  }),
);

doPresenca(
  "reads the lock as it decides, without waiting for the next report",
  Effect.gen(function* () {
    maquina(1, "false");
    yield* usar("computador", relato("desktop-renderer"), true);
    assert.strictEqual(yield* ondeAcaba, "computer");
    maquina(1, "true");
    assert.isUndefined(yield* ondeAcaba);
  }),
);

doPresenca(
  "does not credit this computer's idle time to a window on another one",
  Effect.gen(function* () {
    maquina(2, "false");
    yield* usar("outro", parado("desktop-renderer"));
    assert.isUndefined(yield* ondeAcaba);
  }),
);

doPresenca(
  "calls everywhere when a browser that cannot notify was touched at the same instant",
  Effect.gen(function* () {
    yield* usar("computador", relato("desktop-renderer"));
    yield* usar("browser", { ...relato("web"), canNotify: false });
    assert.isUndefined(yield* ondeAcaba);
  }),
);

doPresenca(
  "does not let a touch on a browser that cannot notify pick another computer",
  Effect.gen(function* () {
    yield* usar("parado", relato("desktop-renderer", 1_200_000));
    yield* usar("browser", { ...relato("web"), canNotify: false });
    assert.isUndefined(yield* ondeAcaba);
    // Nor the phone, used a moment before the browser.
    yield* usar("telemovel", relato("mobile", 30_000));
    assert.isUndefined(yield* ondeAcaba);
  }),
);

doPresenca(
  "does not rely on a client that does not say it can notify",
  Effect.gen(function* () {
    const { canNotify: _, ...antigo } = relato("web");
    yield* usar("browser-antigo", antigo);
    assert.isUndefined(yield* ondeAcaba);
    const { canNotify: __, ...telemovelAntigo } = relato("mobile");
    yield* usar("telemovel-antigo", telemovelAntigo);
    assert.isUndefined(yield* ondeAcaba);
  }),
);

it.effect("streams the current notices, then each change", () =>
  comAvisos(() =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-30T12:00:00Z"));
      const avisos = yield* JocaAvisos.JocaAvisos;
      const recebidos = yield* avisos.mudancas.pipe(
        Stream.take(2),
        Stream.runCollect,
        Effect.forkChild,
      );
      // The first snapshot is the current one, so wait for it before changing anything.
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      const criado = yield* avisos.criar(feito);
      const lista = yield* Fiber.join(recebidos);
      assert.strictEqual(lista[0]!.notices.length, 0);
      assert.strictEqual(lista[1]!.notices[0]!.id, criado.id);
    }),
  ),
);

it.effect("marks seen only what has nothing to decide", () =>
  comAvisos(() =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-30T12:00:00Z"));
      const avisos = yield* JocaAvisos.JocaAvisos;
      const simples = yield* avisos.criar(feito);
      const proposta = yield* avisos.criar({
        ...feito,
        kind: "needsYou",
        action: {
          type: "proposal",
          proposal: {
            operation: "delete",
            routineId: null,
            draft: null,
            before: null,
            threadId: null,
          },
        },
      });
      const snapshot = yield* avisos.marcarVistos([simples.id, proposta.id]);
      assert.deepStrictEqual(
        snapshot.notices.map((aviso) => [aviso.id, aviso.status]),
        [
          [proposta.id, "open"],
          [simples.id, "seen"],
        ],
      );
      assert.deepStrictEqual(
        (yield* avisos.abertosComPedido()).map((aviso) => aviso.id),
        [proposta.id],
      );
      assert.deepStrictEqual(
        yield* avisos.registarAparelho({ token: "t", platform: "android", label: "Pixel" }),
        { firebase: false },
      );
      assert.strictEqual(yield* avisos.contarAparelhos, 1);
    }),
  ),
);

it.effect("never marks a rule request or a long run seen: they wait for the owner's decision", () =>
  comAvisos(() =>
    Effect.gen(function* () {
      const avisos = yield* JocaAvisos.JocaAvisos;
      const regra = yield* avisos.criar({
        ...feito,
        kind: "needsYou",
        urgent: true,
        source: { type: "rule" },
        action: { type: "rule", requestId: "r1", threadId: "t1" as never, actionKind: "send" },
      });
      const longa = yield* avisos.criar({
        ...feito,
        kind: "needsYou",
        action: { type: "longRun", threadId: "t1" as never, runId: "run:1" as never },
      });
      const snapshot = yield* avisos.marcarVistos([regra.id, longa.id]);
      assert.deepStrictEqual(
        snapshot.notices.map((aviso) => aviso.status),
        ["open", "open"],
      );
    }),
  ),
);

const REPOSICAO = "2026-11-30T12:00:00.000Z";
const SEM_SILENCIO = {
  jocaQuietHours: { value: "null", revision: 1, updatedAt: REPOSICAO },
};
const pedidoDeAprovacao: AvisoNovo = {
  kind: "needsYou",
  title: "Aprovação necessária",
  body: "git push",
  urgent: true,
  source: { type: "routine" },
  action: {
    type: "approval",
    threadId: ThreadId.make("thread:antigo"),
    requestId: "pedido-da-copia" as never,
  },
};
/** What the restore writes on each notice the copy brought (`copias/assistentes.ts`). */
const marcarDaCopia = (aviso: JocaNotice) => ({ ...aviso, fromCopy: true });
const repor = (sql: SqlClient.SqlClient) =>
  sql`INSERT INTO assistants_control (singleton, suspended_at, suspended_by, updated_at)
    VALUES (1, ${REPOSICAO}, 'restore', ${REPOSICAO})`;
const retomar = (sql: SqlClient.SqlClient) =>
  sql`UPDATE assistants_control SET suspended_at = NULL, suspended_by = NULL`;

it.effect("what a restored copy brought calls once when the person resumes", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const pushes = yield* Queue.unbounded<Record<string, string>>();
    yield* comAvisos(
      (_, reabrir) =>
        Effect.gen(function* () {
          const antes = yield* JocaAvisos.JocaAvisos;
          yield* antes.registarAparelho({ token: "telemovel", platform: "android", label: "a" });
          // As the copy brings it: open and calling, from a computer whose clock ran ahead.
          yield* TestClock.setTime(Date.parse("2026-11-30T12:10:00Z"));
          const trazido = yield* antes.criar(pedidoDeAprovacao);
          assert.isFalse(trazido.quiet);
          yield* Queue.take(pushes);
          yield* antes.atualizar(trazido.id, marcarDaCopia);
          yield* repor(sql);

          // The server starts on the restored files.
          yield* reabrir(
            Effect.gen(function* () {
              const avisos = yield* JocaAvisos.JocaAvisos;
              assert.isTrue((yield* avisos.ler).notices[0]!.quiet);
              yield* avisos.chamarAdiados();
              assert.isTrue((yield* avisos.obter(trazido.id)).quiet);
              // Resumed before the next sweep.
              yield* TestClock.setTime(Date.parse("2026-11-30T12:15:00Z"));
              yield* retomar(sql);
              yield* avisos.chamarAdiados();
              const chamado = yield* avisos.obter(trazido.id);
              assert.isFalse(chamado.quiet);
              assert.strictEqual(chamado.calledAt, "2026-11-30T12:15:00.000Z");
              assert.strictEqual((yield* Queue.take(pushes)).aviso_id, trazido.id);
            }),
          );

          // A restart in the middle calls nobody twice: the next push is the next notice.
          yield* reabrir(
            Effect.gen(function* () {
              const avisos = yield* JocaAvisos.JocaAvisos;
              yield* avisos.chamarAdiados();
              const outro = yield* avisos.criar({ ...pedidoDeAprovacao, chave: "outro" });
              assert.strictEqual((yield* Queue.take(pushes)).aviso_id, outro.id);
            }),
          );
        }),
      SEM_SILENCIO,
      pushes,
    );
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("what is asked after a restore calls at once, even with the clock gone back", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const pushes = yield* Queue.unbounded<Record<string, string>>();
    yield* comAvisos(
      () =>
        Effect.gen(function* () {
          const avisos = yield* JocaAvisos.JocaAvisos;
          yield* avisos.registarAparelho({ token: "telemovel", platform: "android", label: "a" });
          const copiado = yield* avisos.criar({ ...pedidoDeAprovacao, chave: "copiado" });
          yield* Queue.take(pushes);
          yield* avisos.atualizar(copiado.id, marcarDaCopia);
          yield* repor(sql);
          // An hour before the restore, by this computer's clock set right after it.
          yield* TestClock.setTime(Date.parse("2026-11-30T11:00:00Z"));
          const novo = yield* avisos.criar(pedidoDeAprovacao);
          assert.isFalse(novo.quiet);
          assert.strictEqual((yield* Queue.take(pushes)).aviso_id, novo.id);
          yield* avisos.chamarAdiados();
          assert.isFalse((yield* avisos.obter(novo.id)).quiet);

          // A brought notice that moves on asks for work running here: it calls.
          const seguinte = yield* avisos.atualizar(copiado.id, (aviso) => ({
            ...aviso,
            action: {
              type: "approval",
              threadId: ThreadId.make("thread:antigo"),
              requestId: "pedido-seguinte" as never,
            },
          }));
          assert.isFalse(seguinte.quiet);
          assert.isUndefined(seguinte.fromCopy);
          assert.strictEqual((yield* Queue.take(pushes)).aviso_id, copiado.id);
        }),
      SEM_SILENCIO,
      pushes,
    );
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

// JOCA: ROT — the chats' own notices: one per request and one per end, from the server alone.
const CHAT = ThreadId.make("chat-1");
const MARCO = "marco";
const instante = (depois: number) => DateTime.makeUnsafe(NO_SILENCIO + depois);
const fioDoChat = (campos: Record<string, unknown> = {}) =>
  ({
    id: CHAT,
    projectId: ProjectId.make("projeto"),
    title: "Site do cliente",
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: CHAT },
    modelSelection: { model: "modelo" },
    status: "running",
    activityRunStatus: "running",
    settledOverride: null,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    archivedAt: null,
    activeRunId: null,
    latestRunId: RunId.make("run-1"),
    latestRunCompletedAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    lastVisitedAt: null,
    updatedAt: instante(0),
    ...campos,
  }) as unknown as OrchestrationV2ThreadShell;
const aPedir = (criado = 1_000) =>
  fioDoChat({
    pendingRuntimeRequest: {
      id: RuntimeRequestId.make("pedido-1"),
      kind: "command_execution_approval",
      createdAt: instante(criado),
    },
  });
const acabado = (campos: Record<string, unknown> = {}) =>
  fioDoChat({
    status: "completed",
    activityRunStatus: "completed",
    latestRunCompletedAt: instante(2_000),
    ...campos,
  });

/** The watcher over one chat whose state the test sets, with a phone registered. */
const comChat = <E>(
  body: (chat: {
    /** The chat now looks like this, and the server says so (twice, as events do). */
    readonly passa: (fio: OrchestrationV2ThreadShell, tipo: string) => Effect.Effect<void>;
    /** The server starts again over the same files, with the chat as it is now. */
    readonly reinicia: (fio: OrchestrationV2ThreadShell) => Effect.Effect<void>;
    readonly abertos: Effect.Effect<ReadonlyArray<JocaNotice>, JocaRoutineError>;
    /** How many notices rang the phone since the last count. */
    readonly toques: Effect.Effect<number, JocaRoutineError>;
    /** Reads of the notices file, and questions to the routines, so far. */
    readonly gasto: { readonly ficheiro: number; readonly rotinas: number };
  }) => Effect.Effect<void, E, JocaAvisos.JocaAvisos>,
  opcoes: {
    readonly daRotina?: boolean;
    readonly pessoa?: Record<string, unknown>;
    readonly lembrados?: number;
    readonly pedido?: Record<string, unknown>;
  } = {},
) =>
  Effect.gen(function* () {
    esquecerPresenca();
    JocaAvisos.esquecerIndice();
    const pushes = yield* Queue.unbounded<Record<string, string>>();
    const leituras = { count: 0 };
    let rotinas = 0;
    yield* comAvisos(
      () =>
        Effect.gen(function* () {
          yield* TestClock.setTime(NO_SILENCIO);
          const avisos = yield* JocaAvisos.JocaAvisos;
          yield* avisos.registarAparelho({ token: "tok", platform: "android", label: "Pixel" });
          let atual = fioDoChat();
          const vigiar = vigiarChats({
            environmentId: EnvironmentId.make("local"),
            threads: {
              // The chat above a helper is the chat itself, as it was at the start.
              getThreadShell: (id) => Effect.sync(() => (id === atual.id ? atual : fioDoChat())),
              getThreadRecords: () =>
                Effect.succeed({
                  turnItems: opcoes.pedido ? [{ type: "approval_request", ...opcoes.pedido }] : [],
                } as never),
              getShellSnapshot: () => Effect.sync(() => ({ threads: [atual] }) as never),
            },
            avisos,
            settings: {
              getSettings: Effect.succeed({ jocaPerson: opcoes.pessoa ?? {} } as never),
            },
            daRotina: () =>
              Effect.sync(() => {
                rotinas++;
                return opcoes.daRotina === true;
              }),
            ...(opcoes.lembrados === undefined ? {} : { lembrados: opcoes.lembrados }),
          });
          const escopo = yield* Effect.scope;
          let vigia = yield* vigiar;
          const assentar = Effect.gen(function* () {
            yield* TestClock.adjust("5 seconds");
            yield* vigia.assente;
          });
          // Sends go out in the background: a last notice of our own marks where they end.
          let marcos = 0;
          const toques = Effect.gen(function* () {
            const marco = yield* avisos.criar({
              kind: "alarm",
              title: MARCO,
              body: MARCO,
              urgent: true,
              source: { type: "system" },
              chave: `${MARCO}-${(marcos += 1)}`,
            });
            const chegados: Array<Record<string, string>> = [];
            yield* Queue.take(pushes).pipe(
              Effect.tap((dados) => Effect.sync(() => chegados.push(dados))),
              Effect.repeat({ until: (dados) => dados["aviso_id"] === marco.id }),
            );
            // A close carries no notice of its own, and an earlier mark is not the chat's.
            return chegados.filter(
              (dados) => dados["aviso_id"] !== undefined && dados["title"] !== MARCO,
            ).length;
          });
          yield* body({
            passa: (fio, tipo) =>
              Effect.gen(function* () {
                atual = fio;
                const evento = {
                  type: tipo,
                  threadId: fio.id,
                  payload: { id: fio.latestRunId, userMessageId: "mensagem-1" },
                } as unknown as OrchestrationV2DomainEvent;
                yield* vigia.aoEvento(evento);
                yield* vigia.aoEvento(evento);
                yield* assentar;
              }),
            reinicia: (fio) =>
              Effect.gen(function* () {
                atual = fio;
                yield* TestClock.adjust("1 minute");
                JocaAvisos.esquecerIndice();
                vigia = yield* vigiar.pipe(Effect.provideService(Scope.Scope, escopo));
                yield* vigia.arrancar;
                yield* assentar;
              }),
            abertos: Effect.map(avisos.todos, (lista) =>
              lista.filter((aviso) => aviso.status === "open" && aviso.title !== MARCO),
            ),
            toques,
            gasto: {
              get ficheiro() {
                return leituras.count;
              },
              get rotinas() {
                return rotinas;
              },
            },
          });
        }).pipe(Effect.scoped),
      { jocaQuietHours: { value: "null", revision: 1, updatedAt: "2026-11-30T12:00:00.000Z" } },
      pushes,
      leituras,
    );
  }).pipe(Effect.ensuring(Effect.sync(esquecerPresenca)));

it.effect("a chat's notice only approves a whole command", () =>
  Effect.forEach(
    [
      [{ requestKind: "command", prompt: "npm test", wholeCommand: true }, "approve,decline"],
      // What a tool is given is not in its title, and what is written is not in the file's name.
      [{ requestKind: "command", prompt: "Start another agent" }, ""],
      [{ requestKind: "command", reason: "npm test" }, ""],
      [{ requestKind: "file-change", prompt: "update /Users/dev/.zshrc" }, ""],
      [{ requestKind: "file-read", prompt: "/Users/dev/notas.txt" }, ""],
      [{ requestKind: "permission", prompt: "write /Users/dev" }, ""],
      [{ requestKind: "mcp-elicitation", prompt: "Allow create_post?" }, ""],
    ] as const,
    ([pedido, botoes]) =>
      comChat(
        ({ passa, abertos }) =>
          Effect.gen(function* () {
            yield* passa(aPedir(), "runtime-request.updated");
            const [aviso] = yield* abertos;
            assert.isDefined(aviso, JSON.stringify(pedido));
            assert.equal(botoesDoCartao(aviso!).join(","), botoes, JSON.stringify(pedido));
            assert.equal(botoesDoAviso(aviso!, NO_AVISO_DO_TELEMOVEL).join(","), botoes);
          }),
        { pedido },
      ),
    { discard: true },
  ),
);

/** A helper of the chat above, waiting on a card of its own. */
const ajudante = (campos: Record<string, unknown> = {}) =>
  fioDoChat({
    id: ThreadId.make("ajudante-1"),
    creationSource: "agent",
    lineage: { parentThreadId: CHAT, relationshipToParent: "subagent", rootThreadId: CHAT },
    pendingRuntimeRequest: aPedir().pendingRuntimeRequest,
    ...campos,
  });
const marcarVistos = Effect.gen(function* () {
  const avisos = yield* JocaAvisos.JocaAvisos;
  yield* avisos.marcarVistos((yield* avisos.todos).map((aviso) => aviso.id));
});

it.effect("tells a chat's request and its end once each, with computer and phone connected", () =>
  comChat(({ passa, abertos, toques }) =>
    Effect.gen(function* () {
      yield* usar("computador", relato("desktop-renderer"), true);
      yield* usar("telemovel", relato("mobile", 60_000));

      yield* passa(aPedir(), "runtime-request.updated");
      const pedidos = yield* abertos;
      assert.deepStrictEqual(
        pedidos.map((aviso) => [aviso.kind, aviso.title, aviso.action?.type, aviso.onlyOn]),
        [["needsYou", "Site do cliente", "approval", undefined]],
      );
      assert.strictEqual(yield* toques, 1);
      // Said again by a later event: still one.
      yield* passa(aPedir(), "run.updated");
      assert.strictEqual((yield* abertos).length, 1);
      assert.strictEqual(yield* toques, 0);

      // Answered and finished while the computer is the one in use: only there.
      yield* passa(acabado(), "run.updated");
      yield* passa(acabado(), "provider-thread.updated");
      assert.deepStrictEqual(
        (yield* abertos).map((aviso) => [aviso.kind, aviso.body, aviso.onlyOn]),
        [["done", "Acabou.", "computer"]],
      );
      assert.strictEqual(yield* toques, 0);

      // Read in the chat: it leaves the list of every device.
      yield* passa(acabado({ lastVisitedAt: instante(60_000) }), "thread.visited");
      assert.deepStrictEqual(yield* abertos, []);
    }),
  ),
);

it.effect("says nothing about what had already ended, nor about a bot that ended", () =>
  comChat(({ passa, abertos }) =>
    Effect.gen(function* () {
      yield* passa(acabado({ latestRunCompletedAt: instante(-1_000) }), "run.updated");
      assert.deepStrictEqual(yield* abertos, []);

      const bot = { bot: { promotedAt: null } };
      yield* passa(acabado(bot), "run.updated");
      assert.deepStrictEqual(yield* abertos, []);
      // Unless it needs the person.
      yield* passa(fioDoChat({ ...aPedir(), ...bot }), "runtime-request.updated");
      assert.strictEqual((yield* abertos).length, 1);
    }),
  ),
);

it.effect("leaves a routine's chat to the routines", () =>
  comChat(
    ({ passa, abertos }) =>
      Effect.gen(function* () {
        yield* passa(aPedir(), "runtime-request.updated");
        yield* passa(acabado(), "run.updated");
        assert.deepStrictEqual(yield* abertos, []);
      }),
    { daRotina: true },
  ),
);

it.effect("keeps a finished turn in the bell for who is only called when needed", () =>
  comChat(
    ({ passa, abertos, toques }) =>
      Effect.gen(function* () {
        yield* passa(acabado(), "run.updated");
        assert.deepStrictEqual(
          (yield* abertos).map((aviso) => [aviso.kind, aviso.quiet]),
          [["done", true]],
        );
        assert.strictEqual(yield* toques, 0);
        yield* passa(
          acabado({ status: "failed", activityRunStatus: "failed", latestRunId: "run-2" }),
          "run.updated",
        );
        assert.strictEqual(yield* toques, 1);
      }),
    {
      pessoa: {
        notificationsOnlyWhenNeeded: {
          value: "true",
          revision: 1,
          updatedAt: "2026-11-30T12:00:00.000Z",
        },
      },
    },
  ),
);

it.effect("calls once, after a restart, for a request that never had a notice", () =>
  comChat(({ passa, reinicia, abertos, toques }) =>
    Effect.gen(function* () {
      // Asked before this server started.
      yield* passa(aPedir(-1_000), "runtime-request.updated");
      assert.strictEqual((yield* abertos).length, 1);
      assert.strictEqual(yield* toques, 1);
      // Read in the bell, still unanswered: neither a restart nor a later event calls again.
      yield* marcarVistos;
      yield* reinicia(aPedir(-1_000));
      yield* passa(aPedir(-1_000), "runtime-request.updated");
      assert.deepStrictEqual(yield* abertos, []);
      assert.strictEqual(yield* toques, 0);
      // Another, asked while the server was off.
      const outro = fioDoChat({
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make("pedido-2"),
          kind: "user_input",
          createdAt: instante(2_000),
        },
      });
      yield* reinicia(outro);
      assert.strictEqual((yield* abertos).length, 1);
      assert.strictEqual(yield* toques, 1);
    }),
  ),
);

it.effect("closes, after a restart, a request that went away with nobody watching", () =>
  comChat(({ passa, reinicia, abertos }) =>
    Effect.gen(function* () {
      yield* passa(aPedir(-1_000), "runtime-request.updated");
      assert.strictEqual((yield* abertos).length, 1);
      yield* reinicia(fioDoChat());
      assert.deepStrictEqual(yield* abertos, []);
    }),
  ),
);

it.effect("does not call again, after a restart, for a helper's request already told", () =>
  comChat(({ passa, reinicia, abertos, toques }) =>
    Effect.gen(function* () {
      yield* passa(ajudante(), "runtime-request.updated");
      assert.strictEqual(yield* toques, 1);
      yield* marcarVistos;
      yield* reinicia(ajudante());
      yield* passa(ajudante(), "runtime-request.updated");
      assert.deepStrictEqual(yield* abertos, []);
      assert.strictEqual(yield* toques, 0);
    }),
  ),
);

it.effect("closes, after a restart, a helper's request that went away with nobody watching", () =>
  comChat(({ passa, reinicia, abertos }) =>
    Effect.gen(function* () {
      yield* passa(ajudante(), "runtime-request.updated");
      assert.strictEqual((yield* abertos).length, 1);
      yield* reinicia(ajudante({ pendingRuntimeRequest: null }));
      assert.deepStrictEqual(yield* abertos, []);
    }),
  ),
);

it.effect("leaves a routine's helper asking on a card to the routines", () =>
  comChat(
    ({ passa, abertos }) =>
      Effect.gen(function* () {
        yield* passa(ajudante(), "runtime-request.updated");
        assert.deepStrictEqual(yield* abertos, []);
      }),
    { daRotina: true },
  ),
);

it.effect("reads no file and asks the routines once while a chat has nothing open", () =>
  comChat(({ passa, gasto }) =>
    Effect.gen(function* () {
      yield* passa(acabado(), "run.updated");
      yield* marcarVistos;
      // The first look after the write fills the memory.
      yield* passa(acabado(), "run.updated");
      const antes = { ficheiro: gasto.ficheiro, rotinas: gasto.rotinas };
      yield* passa(acabado(), "provider-thread.updated");
      yield* passa(acabado(), "thread.visited");
      assert.deepStrictEqual({ ficheiro: gasto.ficheiro, rotinas: gasto.rotinas }, antes);
    }),
  ),
);

it.effect("never calls again for what it had to forget", () =>
  comChat(
    ({ passa, abertos }) =>
      Effect.gen(function* () {
        yield* passa(acabado(), "run.updated");
        yield* passa(
          acabado({ id: ThreadId.make("chat-2"), latestRunCompletedAt: instante(3_000) }),
          "run.updated",
        );
        yield* marcarVistos;
        yield* passa(acabado(), "provider-thread.updated");
        assert.deepStrictEqual(yield* abertos, []);
        // A new wait of a helper's still calls.
        const espera = ajudante({
          pendingRuntimeRequest: null,
          pendingBackgroundTasks: [
            {
              taskId: "tarefa",
              needsUserAction: true,
              needsUserActionAt: DateTime.formatIso(instante(60_000)),
            },
          ],
        });
        yield* passa(espera, "provider-thread.updated");
        assert.strictEqual((yield* abertos).length, 1);
      }),
    { lembrados: 1 },
  ),
);

it.effect("makes no notice for an end the person read before it was born", () =>
  comChat(({ passa, abertos, toques }) =>
    Effect.gen(function* () {
      yield* passa(acabado({ lastVisitedAt: instante(3_000) }), "run.updated");
      assert.deepStrictEqual(yield* abertos, []);
      // Marked unread again later: it was told on the screen then.
      yield* passa(acabado({ lastVisitedAt: instante(1_999) }), "thread.visited");
      assert.deepStrictEqual(yield* abertos, []);
      assert.strictEqual(yield* toques, 0);
    }),
  ),
);

it.effect("closes what an archived chat had open, its helpers' requests too", () =>
  comChat(({ passa, abertos }) =>
    Effect.gen(function* () {
      yield* passa(acabado(), "run.updated");
      yield* passa(ajudante(), "runtime-request.updated");
      assert.strictEqual((yield* abertos).length, 2);
      yield* passa(acabado({ archivedAt: instante(10_000) }), "thread.archived");
      assert.deepStrictEqual(yield* abertos, []);
    }),
  ),
);

it.effect("says that an end was a failure", () =>
  comChat(({ passa, abertos }) =>
    Effect.gen(function* () {
      yield* passa(acabado({ status: "failed", activityRunStatus: "failed" }), "run.updated");
      assert.deepStrictEqual(
        (yield* abertos).map((aviso) => [aviso.body, aviso.failed]),
        [["Falhou.", true]],
      );
    }),
  ),
);
