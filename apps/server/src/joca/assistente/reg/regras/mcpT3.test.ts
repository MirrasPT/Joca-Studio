// JOCA: REG
import { afterEach, assert, describe, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { McpSchema } from "effect/ai";
import * as Effect from "effect/Effect";

import * as McpInvocationContext from "../../../../mcp/McpInvocationContext.ts";
import { type ChamadaObservada, definirRegistoDoChefe } from "../../chefe/registo.ts";
import type { PedidoAoTravao, VereditoDoTravao } from "../tipos.ts";
import { comRegrasDoJoca } from "./mcpT3.ts";
import { definirTravaoDasRegras } from "./travaoRegisto.ts";

const threadId = ThreadId.make("thread:joca");
const scope = (thread: boolean): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment"),
  requestNamespace: "thread:joca",
  thread: thread
    ? {
        threadId,
        providerSessionId: "sessao",
        providerInstanceId: ProviderInstanceId.make("codex"),
      }
    : undefined,
  client: undefined,
  capabilities: new Set(),
  issuedAt: 0,
});

const montar = (veredito: VereditoDoTravao) => {
  const pedidos: Array<PedidoAoTravao> = [];
  const observados: Array<unknown> = [];
  definirTravaoDasRegras({
    decidir: (pedido) => {
      pedidos.push(pedido);
      return Promise.resolve(veredito);
    },
    observar: (_pedido, resultado) => void observados.push(resultado),
    pedirAoDono: () => Promise.resolve({ _tag: "Permitir" }),
    acabou: () => Promise.resolve(),
  });
  let chamadas = 0;
  const handle = (payload: { readonly title: string }) =>
    Effect.sync(() => {
      chamadas += 1;
      return `criado ${payload.title}`;
    });
  return { pedidos, observados, handle, chamadas: () => chamadas };
};

afterEach(() => {
  definirTravaoDasRegras(undefined);
  definirRegistoDoChefe(undefined);
});

describe("comRegrasDoJoca", () => {
  it.effect.each([
    { _tag: "Pedir", motivo: "Precisa do OK do dono.", noticeId: "n1" } as const,
    { _tag: "Bloquear", motivo: "O dono bloqueou." } as const,
  ])("answers $_tag with a tool error and never runs the handler", (veredito) => {
    const { handle, chamadas, pedidos } = montar(veredito);
    return Effect.gen(function* () {
      const resultado = yield* comRegrasDoJoca("pull_request_create", handle)({ title: "x" });
      assert.strictEqual(chamadas(), 0);
      assert.instanceOf(resultado, McpSchema.CallToolResult);
      const erro = resultado as McpSchema.CallToolResult;
      assert.isTrue(erro.isError);
      assert.deepStrictEqual(erro.content, [{ type: "text", text: veredito.motivo }]);
      assert.deepStrictEqual(pedidos, [
        {
          threadId,
          superficie: "t3",
          ferramenta: "pull_request_create",
          argumentos: { title: "x" },
        },
      ]);
    }).pipe(Effect.provideService(McpInvocationContext.McpInvocationContext, scope(true)));
  });

  it.effect("runs the handler once on Permitir and shows snapshots to the rules", () => {
    const { handle, chamadas, observados } = montar({ _tag: "Permitir" });
    return Effect.gen(function* () {
      assert.strictEqual(
        yield* comRegrasDoJoca("pull_request_create", handle)({ title: "x" }),
        "criado x",
      );
      assert.strictEqual(chamadas(), 1);
      assert.deepStrictEqual(observados, []);
      yield* comRegrasDoJoca("preview_snapshot", handle)({ title: "s" });
      assert.deepStrictEqual(observados, ["criado s"]);
    }).pipe(Effect.provideService(McpInvocationContext.McpInvocationContext, scope(true)));
  });

  it.effect("changes nothing without a brake or without a calling thread", () => {
    const { handle, chamadas, pedidos } = montar({ _tag: "Bloquear", motivo: "não" });
    return Effect.gen(function* () {
      yield* comRegrasDoJoca(
        "pull_request_create",
        handle,
      )({ title: "x" }).pipe(
        Effect.provideService(McpInvocationContext.McpInvocationContext, scope(false)),
      );
      definirTravaoDasRegras(undefined);
      yield* comRegrasDoJoca(
        "pull_request_create",
        handle,
      )({ title: "x" }).pipe(
        Effect.provideService(McpInvocationContext.McpInvocationContext, scope(true)),
      );
      assert.strictEqual(chamadas(), 2);
      assert.strictEqual(pedidos.length, 0);
    });
  });
});

// JOCA: JOCA-CHEFE
describe("JOCA's workers", () => {
  const chamadas: Array<ChamadaObservada> = [];
  const espiar = () => {
    chamadas.length = 0;
    definirRegistoDoChefe({ registar: (chamada) => void chamadas.push(chamada) });
  };
  const chatDoJoca = (extra: Partial<McpInvocationContext.McpInvocationScope> = {}) => ({
    ...scope(true),
    joca: true,
    ...extra,
  });
  const lancar =
    <A, E>(resultado: Effect.Effect<A, E>) =>
    () =>
      resultado;
  const sucesso = { threadId: "thread:trabalhador", projectId: "project:loja" };

  it.effect("records a launch from JOCA's main chat, also without the brake", () => {
    espiar();
    return Effect.gen(function* () {
      yield* comRegrasDoJoca("t3_thread_launch", lancar(Effect.succeed(sucesso)))({ title: "x" });
      definirTravaoDasRegras({
        decidir: () => Promise.resolve({ _tag: "Permitir" }),
        observar: () => undefined,
        pedirAoDono: () => Promise.resolve({ _tag: "Permitir" }),
        acabou: () => Promise.resolve(),
      });
      yield* comRegrasDoJoca("t3_thread_send", lancar(Effect.succeed(sucesso)))({ message: "y" });
      assert.deepStrictEqual(
        chamadas.map((chamada) => [chamada.ferramenta, chamada.jocaThreadId, chamada.argumentos]),
        [
          ["t3_thread_launch", threadId, { title: "x" }],
          ["t3_thread_send", threadId, { message: "y" }],
        ],
      );
      assert.strictEqual(chamadas[0]!.ambienteLocal, EnvironmentId.make("environment"));
    }).pipe(Effect.provideService(McpInvocationContext.McpInvocationContext, chatDoJoca()));
  });

  it.effect("records nothing on failure, from routines, subagents, other chats or tools", () => {
    espiar();
    const correr = (scopeDaChamada: McpInvocationContext.McpInvocationScope, nome: string) =>
      comRegrasDoJoca(
        nome,
        lancar(Effect.succeed(sucesso)),
      )({}).pipe(Effect.provideService(McpInvocationContext.McpInvocationContext, scopeDaChamada));
    return Effect.gen(function* () {
      yield* comRegrasDoJoca(
        "t3_thread_launch",
        lancar(Effect.fail("falhou")),
      )({}).pipe(
        Effect.flip,
        Effect.provideService(McpInvocationContext.McpInvocationContext, chatDoJoca()),
      );
      yield* correr(chatDoJoca({ jocaRotina: true }), "t3_thread_launch");
      yield* correr(
        chatDoJoca({ thread: { ...scope(true).thread!, subagent: true } }),
        "t3_thread_launch",
      );
      yield* correr(scope(true), "t3_thread_launch");
      yield* correr(chatDoJoca(), "t3_thread_read");
      assert.deepStrictEqual(chamadas, []);
    });
  });
});
