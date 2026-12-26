// JOCA: COFRE-SRV
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { vi } from "vite-plus/test";

vi.mock("electron", () => ({}));

import {
  assinarDepoisDaBiometria,
  biometriaDisponivel,
  type Dependencias,
  esquecerDisponibilidade,
  lerDesafio,
} from "./biometria.ts";

const NONCE = "A".repeat(43);
const DESAFIO = `joca-cofre-aprovacao-v1\npagamento\npay-1\n12,50 EUR em loja.pt com Visa ••4242\n${NONCE}`;

const falsas = (saida: string | Error, touchId = { pode: true, aceita: true }) => {
  const chamadas: Array<{ args: ReadonlyArray<string>; env: Record<string, string | undefined> }> =
    [];
  const pedidosTouchId: Array<string> = [];
  const deps: Dependencias = {
    executar: async (ficheiro, args, opcoes) => {
      assert.strictEqual(ficheiro, "powershell.exe");
      assert.isTrue(opcoes.windowsHide);
      assert.strictEqual(opcoes.timeout, 120_000);
      chamadas.push({ args, env: opcoes.env });
      if (saida instanceof Error) throw saida;
      return saida;
    },
    touchId: {
      pode: () => touchId.pode,
      pedir: async (motivo) => {
        pedidosTouchId.push(motivo);
        if (!touchId.aceita) throw new Error("cancelado");
      },
    },
  };
  return { deps, chamadas, pedidosTouchId };
};

const tentar = (platform: NodeJS.Platform, deps: Dependencias, desafio = DESAFIO) => {
  const assinadas: Array<string> = [];
  return assinarDepoisDaBiometria({
    desafio,
    platform,
    janela: "4242",
    deps,
    assinar: (texto) =>
      Effect.sync(() => {
        assinadas.push(texto);
        return { deviceId: "pc", signature: "sig" };
      }),
  }).pipe(
    Effect.result,
    Effect.map((resultado) => ({ resultado, assinadas })),
  );
};

describe("lerDesafio", () => {
  it("lê as 5 linhas do servidor e recusa outro formato", () => {
    assert.deepStrictEqual(lerDesafio(DESAFIO), {
      tipo: "pagamento",
      id: "pay-1",
      resumo: "12,50 EUR em loja.pt com Visa ••4242",
    });
    assert.isNull(lerDesafio(DESAFIO.replace("joca-cofre-aprovacao-v1", "outro-v1")));
    assert.isNull(lerDesafio(DESAFIO.replace("pagamento", "transferencia")));
    assert.isNull(lerDesafio(`${DESAFIO}\nmais`));
    assert.isNull(lerDesafio(DESAFIO.replace(NONCE, "curto")));
  });
});

describe("assinarDepoisDaBiometria", () => {
  it.effect("Windows: só `Verified` assina, com o resumo e a janela no pedido", () =>
    Effect.gen(function* () {
      const { deps, chamadas } = falsas("Verified\r\n");
      const { resultado, assinadas } = yield* tentar("win32", deps);
      assert.isTrue(resultado._tag === "Success");
      assert.deepStrictEqual(assinadas, [DESAFIO]);
      const [chamada] = chamadas;
      assert.deepStrictEqual(chamada!.args.slice(0, 5), [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
      ]);
      assert.strictEqual(
        Buffer.from(chamada!.env.JOCA_HELLO_MSG!, "base64").toString("utf8"),
        "aprovar: 12,50 EUR em loja.pt com Visa ••4242",
      );
      assert.strictEqual(chamada!.env.JOCA_HELLO_HWND, "4242");
      // O desafio (com o nonce) nunca vai para o PowerShell.
      assert.notInclude(JSON.stringify(chamada), NONCE);
    }),
  );

  it.effect.each([
    { saida: "NotConfiguredForUser" },
    { saida: "DeviceNotPresent" },
    { saida: "DisabledByPolicy" },
  ])("Windows sem biometria ($saida) → indisponivel, sem assinar", ({ saida }) =>
    Effect.gen(function* () {
      const { resultado, assinadas } = yield* tentar("win32", falsas(saida).deps);
      assert.isTrue(resultado._tag === "Failure" && resultado.failure.motivo === "indisponivel");
      assert.deepStrictEqual(assinadas, []);
    }),
  );

  it.effect.each([
    { caso: "Canceled", saida: "Canceled" as string | Error },
    { caso: "RetriesExhausted", saida: "RetriesExhausted" },
    { caso: "DeviceBusy", saida: "DeviceBusy" },
    { caso: "Error", saida: "Error" },
    { caso: "saída vazia", saida: "" },
    { caso: "tempo esgotado", saida: new Error("ETIMEDOUT") },
  ])("Windows com $caso → recusa, sem assinar", ({ saida }) =>
    Effect.gen(function* () {
      const { resultado, assinadas } = yield* tentar("win32", falsas(saida).deps);
      assert.isTrue(resultado._tag === "Failure" && resultado.failure.motivo === "cancelado");
      assert.deepStrictEqual(assinadas, []);
    }),
  );

  it.effect("desafio com outro prefixo → invalida, sem pedir biometria", () =>
    Effect.gen(function* () {
      const { deps, chamadas, pedidosTouchId } = falsas("Verified");
      const outro = DESAFIO.replace("joca-cofre-aprovacao-v1", "joca-outra-coisa");
      for (const platform of ["win32", "darwin"] as const) {
        const { resultado, assinadas } = yield* tentar(platform, deps, outro);
        assert.isTrue(resultado._tag === "Failure" && resultado.failure.motivo === "invalida");
        assert.deepStrictEqual(assinadas, []);
      }
      assert.deepStrictEqual(chamadas, []);
      assert.deepStrictEqual(pedidosTouchId, []);
    }),
  );

  it.effect("macOS: Touch ID aceite assina; cancelado ou sem Touch ID não", () =>
    Effect.gen(function* () {
      const aceite = falsas("", { pode: true, aceita: true });
      const ok = yield* tentar("darwin", aceite.deps);
      assert.isTrue(ok.resultado._tag === "Success");
      assert.deepStrictEqual(aceite.pedidosTouchId, [
        "aprovar: 12,50 EUR em loja.pt com Visa ••4242",
      ]);
      const cancelado = yield* tentar("darwin", falsas("", { pode: true, aceita: false }).deps);
      assert.deepStrictEqual(cancelado.assinadas, []);
      const semTouchId = yield* tentar("darwin", falsas("", { pode: false, aceita: true }).deps);
      assert.isTrue(
        semTouchId.resultado._tag === "Failure" &&
          semTouchId.resultado.failure.motivo === "indisponivel",
      );
    }),
  );

  it.effect("Linux não tem biometria: não assina", () =>
    Effect.gen(function* () {
      const { deps, chamadas } = falsas("Verified");
      const { resultado, assinadas } = yield* tentar("linux", deps);
      assert.isTrue(resultado._tag === "Failure" && resultado.failure.motivo === "indisponivel");
      assert.deepStrictEqual(assinadas, []);
      assert.deepStrictEqual(chamadas, []);
    }),
  );
});

describe("biometriaDisponivel", () => {
  it("Linux → indisponível; Windows só com `Available`; macOS pelo Touch ID", async () => {
    esquecerDisponibilidade();
    assert.deepStrictEqual(await biometriaDisponivel("linux", falsas("Available").deps), {
      available: false,
      kind: null,
    });
    const semHello = falsas("NotConfiguredForUser");
    assert.deepStrictEqual(await biometriaDisponivel("win32", semHello.deps, 0), {
      available: false,
      kind: null,
    });
    assert.strictEqual(semHello.chamadas[0]!.env.JOCA_HELLO_ACAO, "verificar");
    const comHello = falsas("Available");
    assert.deepStrictEqual(await biometriaDisponivel("win32", comHello.deps, 0), {
      available: true,
      kind: "windowsHello",
    });
    // O «sim» fica 5 min em cache.
    await biometriaDisponivel("win32", comHello.deps, 1_000);
    assert.strictEqual(comHello.chamadas.length, 1);
    assert.deepStrictEqual(await biometriaDisponivel("darwin", falsas("").deps), {
      available: true,
      kind: "touchId",
    });
    esquecerDisponibilidade();
  });
});
