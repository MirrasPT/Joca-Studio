import { assert, it } from "@effect/vitest";
import { type AuthClientSession, AuthSessionId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { comAcessoRetirado } from "./acessos.ts";
import { definirAcessoRetirado } from "./ligacoes.ts";

const sessao = (id: string, label?: string) =>
  ({
    sessionId: AuthSessionId.make(id),
    client: { deviceType: "desktop", ...(label === undefined ? {} : { label }) },
  }) as AuthClientSession;

it.effect("the vault hears the names of the devices that really lost access", () =>
  Effect.gen(function* () {
    const ouvidos: Array<ReadonlyArray<string>> = [];
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        definirAcessoRetirado((nomes) => {
          ouvidos.push(nomes);
          // The vault's machine may be off: nobody waits for this.
          return new Promise(() => undefined);
        }),
      ),
      () => Effect.sync(() => definirAcessoRetirado(undefined)),
    );
    const eu = AuthSessionId.make("eu");
    let sessoes = [sessao("eu", "PC"), sessao("a", "T3 Code · Mac"), sessao("b")];
    const auth = { listClientSessions: () => Effect.sync(() => sessoes) };
    const retirar = Effect.sync(() => {
      sessoes = sessoes.slice(0, 1);
      return 2;
    });
    assert.strictEqual(yield* retirar.pipe(comAcessoRetirado(auth, eu)), 2);
    yield* Effect.void.pipe(comAcessoRetirado(auth, eu));
    assert.deepStrictEqual(ouvidos, [["Mac"]]);
  }).pipe(Effect.scoped),
);
