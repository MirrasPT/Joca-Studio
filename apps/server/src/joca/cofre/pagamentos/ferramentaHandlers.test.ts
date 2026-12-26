// JOCA: COFRE-SRV
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EnvironmentId,
  type JocaPayResult,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../../config.ts";
import * as McpInvocationContext from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import { JocaRegisto } from "../../assistente/reg/tipos.ts";
import * as JocaAvisos from "../../assistente/rotinas/avisos/JocaAvisos.ts";
import * as JocaCofreLayer from "../JocaCofre.ts";
import { chaveDeTeste } from "../testkit.ts";
import { JocaCofre, JocaPagamentos } from "../tipos.ts";
import { JocaPayToolkit, podePagarAqui } from "./ferramenta.ts";
import * as JocaPayHandlers from "./ferramentaHandlers.ts";

const threadId = ThreadId.make("thread:joca");
const RESULTADOS: ReadonlyArray<JocaPayResult> = [
  { status: "waiting_owner", paymentId: "p1", reason: "Waiting for the owner." },
  { status: "refused", reason: "Say which card to use. Saved cards: Visa ••4242 (Pessoal)." },
  { status: "refused", reason: "The owner blocked payments in JOCA's rules." },
  { status: "refused", reason: "The browser is not ready." },
  { status: "paused", paymentId: "p2", reason: "Paused." },
];

/** Opens a vault with a key, as on the vault machine: `joca_pay` exists only there. */
const abrirCofreAqui = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-pay-" });
  yield* Effect.service(JocaCofre).pipe(
    Effect.provide(
      JocaCofreLayer.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.effect(
              ServerConfig.ServerConfig,
              Effect.service(ServerConfig.ServerConfig).pipe(
                Effect.provide(ServerConfig.layerTest(baseDir, baseDir)),
                Effect.map((base) => ({
                  ...base,
                  jocaCofre: { chave: Redacted.make(chaveDeTeste()) },
                })),
              ),
            ),
            SecureRandom.layerWebCrypto,
            Layer.mock(JocaAvisos.JocaAvisos)({}),
            Layer.mock(JocaRegisto)({ registar: () => Effect.void }),
          ),
        ),
      ),
    ),
  );
}).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const chamar = (
  scope: { readonly joca?: boolean; readonly jocaRotina?: boolean; readonly subagent?: boolean },
  params: Record<string, unknown>,
  resultado: JocaPayResult = RESULTADOS[0]!,
) =>
  Effect.gen(function* () {
    const pedidos: Array<Record<string, unknown>> = [];
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("environment:joca"),
        requestNamespace: "provider:joca",
        thread: {
          threadId,
          providerSessionId: "provider:joca",
          providerInstanceId: ProviderInstanceId.make("codex"),
          ...(scope.subagent === true ? { subagent: true } : {}),
        },
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
        ...(scope.joca === undefined ? {} : { joca: scope.joca }),
        ...(scope.jocaRotina === undefined ? {} : { jocaRotina: scope.jocaRotina }),
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
      }),
      Layer.mock(JocaPagamentos)({
        pedir: (input) =>
          Effect.sync(() => {
            pedidos.push({ ...input });
            return resultado;
          }),
        esperarBanco: (input) =>
          Effect.sync(() => {
            pedidos.push({ ...input });
            return { status: "bank_wait" as const, paymentId: input.paymentId };
          }),
      }),
    );
    const saida = yield* Effect.gen(function* () {
      const toolkit = yield* JocaPayToolkit;
      return yield* toolkit.handle("joca_pay", params as never).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((parts) => parts.at(-1)?.result),
      );
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(JocaPayHandlers.layer).pipe(
          Layer.provideMerge(dependencies),
        ),
      ),
    );
    return { saida: saida as Record<string, unknown>, pedidos };
  });

const pagar = {
  tabId: "tab-1",
  amount: "12.50",
  currency: "EUR",
  merchant: "Loja",
  card: "Pessoal",
  fields: { number: "aria-ref=e1", expiry: { ref: "aria-ref=e2", format: "MM/YY" } },
  submit: "aria-ref=e9",
};

// The service's own answers are checked for card data in JocaPagamentos.test.ts; this only
// proves the handler adds the chat and hands the answer back as it came.
it.effect("passes JOCA's request on with its chat and returns the service's answer as is", () =>
  Effect.gen(function* () {
    yield* abrirCofreAqui;
    for (const resultado of RESULTADOS) {
      const { saida, pedidos } = yield* chamar({ joca: true }, pagar, resultado);
      assert.deepStrictEqual(saida, resultado);
      assert.strictEqual(pedidos[0]?.threadId, threadId);
    }
    const banco = yield* chamar({ joca: true }, { action: "bank_wait", paymentId: "p1" });
    assert.deepStrictEqual(banco.saida, { status: "bank_wait", paymentId: "p1" });
    const semId = yield* chamar({ joca: true }, { action: "bank_wait" });
    assert.deepInclude(semId.saida, { code: "invalid_request" });
  }),
);

it.effect("any owner's chat on the vault machine may pay, never a routine or a subagent", () =>
  Effect.gen(function* () {
    yield* abrirCofreAqui;
    for (const scope of [
      { joca: true, jocaRotina: true },
      { joca: true, subagent: true },
    ]) {
      const { saida, pedidos } = yield* chamar(scope, pagar);
      assert.deepInclude(saida, { code: "capability_denied" });
      assert.strictEqual(pedidos.length, 0);
    }
    assert.isFalse(podePagarAqui(undefined));
    const chat = {
      thread: {
        threadId,
        providerSessionId: "s",
        providerInstanceId: ProviderInstanceId.make("x"),
      },
      joca: true,
    } as unknown as McpInvocationContext.McpInvocationScope;
    assert.isTrue(podePagarAqui(chat));
    assert.isTrue(podePagarAqui({ ...chat, joca: false }));
    assert.isFalse(podePagarAqui({ ...chat, jocaRotina: true }));
  }),
);
