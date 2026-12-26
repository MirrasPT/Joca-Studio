import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { ChildProcessSpawner } from "effect/process";
import { vi } from "vite-plus/test";

const { getPassword } = vi.hoisted(() => ({
  getPassword: vi.fn<() => Promise<string | undefined>>(),
}));

vi.mock("@napi-rs/keyring", () => ({
  AsyncEntry: class {
    getPassword = getPassword;
  },
}));

import { resolverChavesRecentes } from "./chaveRecente.ts";

const semProcessos = Layer.succeed(
  ChildProcessSpawner.ChildProcessSpawner,
  ChildProcessSpawner.make(() => Effect.die("must not spawn")),
);

describe("resolverChavesRecentes", () => {
  it.effect(
    "cookies e palavras-passe seguidos pedem a Keychain uma vez; ao fim de 2 min volta a pedir",
    () =>
      Effect.gen(function* () {
        getPassword.mockReset();
        getPassword.mockResolvedValue("macos-secret");
        const pedido = {
          platform: "darwin",
          keychainService: "Teste Safe Storage",
          keychainAccount: "Teste",
          linuxSecretApplication: undefined,
        } as const;

        const cookies = yield* resolverChavesRecentes(pedido);
        const esperada = Buffer.from(cookies.cbcV10!);
        // Quem recebe a chave zera a sua cópia; a guardada não muda.
        cookies.cbcV10!.fill(0);
        const passwords = yield* resolverChavesRecentes(pedido);
        assert.strictEqual(getPassword.mock.calls.length, 1);
        assert.isTrue(passwords.cbcV10!.equals(esperada));

        yield* TestClock.adjust("2 minutes");
        const depois = yield* resolverChavesRecentes(pedido);
        assert.strictEqual(getPassword.mock.calls.length, 2);
        assert.isTrue(depois.cbcV10!.equals(esperada));
      }).pipe(Effect.provide(semProcessos)),
  );

  it.effect("uma recusa da Keychain não fica guardada", () =>
    Effect.gen(function* () {
      getPassword.mockReset();
      getPassword.mockRejectedValueOnce(new Error("User denied access"));
      getPassword.mockResolvedValue("macos-secret");
      const pedido = {
        platform: "darwin",
        keychainService: "Recusa Safe Storage",
        keychainAccount: "Recusa",
        linuxSecretApplication: undefined,
      } as const;
      const erro = yield* resolverChavesRecentes(pedido).pipe(Effect.flip);
      assert.strictEqual(erro.reason, "needsKeychainApproval");
      yield* resolverChavesRecentes(pedido);
      assert.strictEqual(getPassword.mock.calls.length, 2);
    }).pipe(Effect.provide(semProcessos)),
  );
});
