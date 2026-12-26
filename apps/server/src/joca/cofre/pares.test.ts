// JOCA: COFRE-SRV
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The asking side's reply key in the test.
import * as NodeCrypto from "node:crypto";

import { assert, it } from "@effect/vitest";
import {
  type AuthMcpClientAccess,
  EnvironmentId,
  JocaCofreDesktopPedido,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { abrirCom, novaChaveDePares, selarPara } from "./cifra.ts";
import { assinarPedido, fazerVerificador, identidadeDe, novaChaveDeMaquina } from "./pedidos.ts";
import { eLigacao, JocaVaultPeerToolkit } from "./pares.ts";
import * as JocaVaultPeerHandlers from "./paresHandlers.ts";
import { SECCAO_VAZIA } from "./testkit.ts";
import { JocaCofre } from "./tipos.ts";

const par = novaChaveDePares();
const threadId = ThreadId.make("thread:joca");
const COFRE = EnvironmentId.make("environment:cofre");
const AGORA = Date.parse("2026-12-23T10:00:00.000Z");
const verificador = fazerVerificador();
const maria = identidadeDe(novaChaveDeMaquina());
const encodePedido = Schema.encodeSync(Schema.fromJsonString(JocaCofreDesktopPedido));

const ligacao = (access: AuthMcpClientAccess) => ({
  client: { sessionId: "s1", label: "Mac", access, linked: true },
  thread: undefined,
});
const fio = {
  client: undefined,
  thread: {
    threadId,
    providerSessionId: "provider:joca",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
};

const chamar = (
  scope: Pick<McpInvocationContext.McpInvocationScope, "client" | "thread">,
  params: Record<string, unknown>,
) =>
  Effect.gen(function* () {
    const executados: Array<string> = [];
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId: COFRE,
        requestNamespace: "peer:mac",
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
        ...scope,
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
      }),
      Layer.mock(JocaCofre)({
        seccaoDeCopia: SECCAO_VAZIA,
        estado: Effect.succeed({
          state: "open",
          host: null,
          vaultId: "cofre-1",
          logins: 1,
          cards: 0,
          approvers: [],
          payments: true,
        }),
        cumprimentar: () =>
          Effect.succeed({
            session: verificador.sessao,
            now: AGORA,
            publicKey: par.publicaSpki,
            vaultId: "cofre-1",
          }),
        contemCartaoGuardado: () => false,
        abrirPedido: (pedido) =>
          Effect.sync(() =>
            verificador.verificar(
              "signed" in pedido ? pedido.signed : abrirCom(par.privadaPkcs8, pedido.envelope),
              COFRE,
              AGORA,
            ),
          ),
        executarDeFora: (pedido) =>
          Effect.sync(() => {
            executados.push(pedido.op);
            return pedido.op === "paraPreencher"
              ? {
                  ok: true as const,
                  valor: {
                    ok: true,
                    entrada: {
                      origin: pedido.origin,
                      username: "maria",
                      password: "Hunter2-Teste",
                    },
                  },
                }
              : { ok: true as const, valor: { entradas: [], nunca: [] } };
          }),
      }),
    );
    const resultado = yield* Effect.gen(function* () {
      const toolkit = yield* JocaVaultPeerToolkit;
      return yield* toolkit.handle("joca_vault_peer", params as never).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((parts) => parts.at(-1)?.result),
      );
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(JocaVaultPeerHandlers.layer).pipe(
          Layer.provideMerge(dependencies),
        ),
      ),
    );
    return { resultado: resultado as Record<string, unknown>, executados };
  });

const pedidoSelado = (pedido: JocaCofreDesktopPedido) => {
  const resposta = NodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const assinado = assinarPedido(maria, {
    saudacao: { sessao: verificador.sessao, desvioMs: 0 },
    agoraMs: AGORA,
    destino: COFRE,
    tipo: "cofre",
    pedido: encodePedido(pedido),
    cofreId: "cofre-1",
    replyKey: resposta.publicKey.export({ format: "der", type: "spki" }).toString("base64url"),
  });
  return {
    params: { envelope: selarPara(par.publicaSpki, assinado) },
    abrir: (envelope: string) =>
      abrirCom(
        resposta.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url"),
        envelope,
      ),
  };
};

it.effect("is only for linked environments, never for threads", () =>
  Effect.gen(function* () {
    assert.isTrue(eLigacao(ligacao("full-access") as never));
    assert.isFalse(eLigacao(fio as never));
    assert.isFalse(eLigacao({ client: { access: "full-access" }, thread: undefined } as never));
    const { resultado } = yield* chamar(fio, { hello: "vault" });
    assert.deepInclude(resultado, { code: "capability_denied" });
  }),
);

it.effect("answers sealed: the password travels only inside the envelope", () =>
  Effect.gen(function* () {
    const ola = yield* chamar(ligacao("full-access"), { hello: "vault" });
    assert.strictEqual(ola.resultado.publicKey, par.publicaSpki);
    const selado = pedidoSelado({ op: "paraPreencher", origin: "https://loja.test" });
    const { resultado } = yield* chamar(ligacao("full-access"), selado.params);
    const envelope = resultado.envelope as string;
    assert.notInclude(envelope, "Hunter2-Teste");
    assert.include(selado.abrir(envelope), "Hunter2-Teste");
  }),
);

it.effect("a read-only link may list but never take a password or change the vault", () =>
  Effect.gen(function* () {
    const lista = yield* chamar(ligacao("read-only"), pedidoSelado({ op: "listar" }).params);
    assert.isString(lista.resultado.envelope);
    for (const pedido of [
      { op: "paraPreencher", origin: "https://loja.test" },
      { op: "mostrar", id: "l1" },
      { op: "guardar", origin: "https://loja.test", username: "a", password: "b" },
    ] as const) {
      const { resultado, executados } = yield* chamar(
        ligacao("read-only"),
        pedidoSelado(pedido).params,
      );
      assert.deepInclude(resultado, { code: "capability_denied" });
      assert.deepStrictEqual(executados, []);
    }
  }),
);

it("a signed request is good once, in time, for one machine, and only as it was signed", () => {
  const { sessao, verificar } = fazerVerificador();
  const assinar = () =>
    assinarPedido(maria, {
      saudacao: { sessao, desvioMs: 0 },
      agoraMs: AGORA,
      destino: COFRE,
      tipo: "cofre",
      pedido: '{"op":"listar"}',
      cofreId: "cofre-1",
      replyKey: "resposta-da-maria",
    });
  const certo = assinar();
  assert.deepInclude(verificar(certo, COFRE, AGORA), {
    impressao: maria.impressao,
    replyKey: "resposta-da-maria",
  });
  assert.strictEqual(verificar(certo, COFRE, AGORA), "recusado");
  assert.strictEqual(verificar(assinar(), EnvironmentId.make("outra"), AGORA), "recusado");
  // Asked to sign again, and nothing ran: too late, or for a server that has started again since.
  assert.strictEqual(verificar(assinar(), COFRE, AGORA + 10 * 60_000), "renovar");
  assert.strictEqual(fazerVerificador().verificar(assinar(), COFRE, AGORA), "renovar");
  const intruso = identidadeDe(novaChaveDeMaquina());
  for (const [de, para] of [
    ["resposta-da-maria", "resposta-do-intruso"],
    ["listar", "exportar"],
    ["cofre-1", "cofre-2"],
    ['"tipo":"cofre"', '"tipo":"copia"'],
    [String(AGORA).slice(0, 5), String(AGORA + 60_000_000_000).slice(0, 5)],
    [maria.publica, intruso.publica],
  ] as const) {
    const mexido = assinar().replace(de, para);
    assert.include(mexido, para);
    assert.strictEqual(verificar(mexido, COFRE, AGORA), "recusado", `changed ${de}`);
  }
});
