// JOCA: COFRE-SRV
import { assert, it } from "@effect/vitest";
import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  type JocaVaultStatus,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import {
  detetorDeCartoes,
  fonteDeCartoes,
  retomaDePagamentos,
} from "../assistente/reg/limites/ligacoes.ts";
import * as JocaCofreMotor from "./JocaCofreMotor.ts";
import { esperaDaCasa, executorDoCofre, fonteDeLogins } from "./ligacoes.ts";
import { SECCAO_VAZIA } from "./testkit.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import { JocaCopias } from "../copias/JocaCopias.ts";
import { JocaCofre, JocaPagamentos } from "./tipos.ts";

const montar = () => {
  const passos: Array<string> = [];
  const servicos = Layer.mergeAll(
    Layer.mock(JocaCofre)({
      seccaoDeCopia: SECCAO_VAZIA,
      varrerMudancas: Effect.void,
      executar: (pedido) =>
        Effect.sync(() => {
          passos.push(`executar ${pedido.op}`);
          return {
            ok: true as const,
            valor: {
              ok: true,
              entrada: { origin: "https://loja.test", username: "maria", password: "x" },
            },
          };
        }),
      cartoes: Effect.succeed([
        {
          id: "c1",
          label: "Pessoal",
          brand: "Visa",
          last4: "4242",
          expMonth: 8,
          expYear: 2029,
          createdAt: "2026-12-01T10:00:00.000Z",
          updatedAt: "2026-12-01T10:00:00.000Z",
        },
      ]),
      contemCartaoGuardado: (texto) => texto.includes("4242424242424242"),
      varrerInscricoes: Effect.sync(() => void passos.push("inscricoes")),
    }),
    Layer.mock(JocaCopias)({ arrancar: Effect.void, varrer: Effect.void }),
    Layer.mock(JocaPagamentos)({
      arrancar: Effect.sync(() => void passos.push("arrancar")),
      varrer: Effect.sync(() => void passos.push("varrer")),
      retomar: () => Effect.void,
    }),
    Layer.mock(JocaAvisos.JocaAvisos)({ todos: Effect.succeed([]) }),
    Layer.mock(ThreadManagementService.ThreadManagementService)({}),
  );
  return { passos, servicos };
};

it.effect("recovers payments at start, registers its links and clears them on shutdown", () => {
  const { passos, servicos } = montar();
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const motor = yield* JocaCofreMotor.make;
      yield* motor.start();
      assert.strictEqual(passos[0], "arrancar");
      const login = yield* Effect.promise(() => fonteDeLogins()!({ origin: "https://loja.test" }));
      assert.isTrue(login.ok);
      assert.include(passos, "executar paraPreencher");
      const resposta = yield* Effect.promise(() => executorDoCofre()!({ op: "listar" }));
      assert.isTrue(resposta.ok);
      assert.deepStrictEqual(yield* fonteDeCartoes()!(), [
        { id: "c1", label: "Pessoal", last4: "4242" },
      ]);
      assert.isTrue(detetorDeCartoes()!("card 4242424242424242"));
      assert.isDefined(retomaDePagamentos());
      yield* motor.varrer;
      assert.includeMembers(passos, ["varrer", "inscricoes"]);
    }).pipe(Effect.scoped);
    assert.isUndefined(executorDoCofre());
    assert.isUndefined(fonteDeLogins());
    assert.isUndefined(fonteDeCartoes());
    assert.isUndefined(retomaDePagamentos());
    assert.isUndefined(detetorDeCartoes());
    assert.isUndefined(esperaDaCasa());
  }).pipe(Effect.provide(servicos));
});

it.effect("the WebSocket methods refuse cleanly where the server has no vault", () =>
  Effect.gen(function* () {
    const gere = [AuthSettingsWriteScope];
    const rpc = yield* JocaCofreMotor.rpcDoCofre(gere);
    const erro = yield* rpc[WS_METHODS.jocaVaultStatus]().pipe(Effect.flip);
    assert.strictEqual(erro.reason, "unavailable");
    const comCofre = yield* JocaCofreMotor.rpcDoCofre(gere).pipe(Effect.provide(montar().servicos));
    const lista = yield* comCofre[WS_METHODS.jocaVaultCardsList]();
    assert.strictEqual(lista.cards.length, 1);
  }),
);

it.effect("only who may change the vault's settings sees the list of what to change", () => {
  const estado = {
    logins: 0,
    toChange: [{ id: "t1", name: "maria", site: "https://loja.test" }],
  } as unknown as JocaVaultStatus;
  return Effect.gen(function* () {
    const ler = (scopes: Parameters<typeof JocaCofreMotor.rpcDoCofre>[0]) =>
      JocaCofreMotor.rpcDoCofre(scopes).pipe(
        Effect.flatMap((rpc) => rpc[WS_METHODS.jocaVaultStatus]()),
      );
    assert.lengthOf((yield* ler([AuthSettingsWriteScope])).toChange!, 1);
    const soLe = yield* ler([AuthOrchestrationReadScope]);
    assert.isUndefined(soLe.toChange);
    assert.strictEqual(soLe.logins, 0);
  }).pipe(
    Effect.provide(
      Layer.mock(JocaCofre)({
        estado: Effect.succeed(estado),
        contemCartaoGuardado: () => false,
        seccaoDeCopia: SECCAO_VAZIA,
      }),
    ),
  );
});
