import type { JocaPaymentView, JocaVaultStatus } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  assinarComBiometria,
  chaveDoAprovador,
  estadoDoAprovador,
  inscreverComBiometria,
  lerAprovadorLocal,
  lerDesafio,
  porqueNaoHaItens,
  textoDoPagamento,
} from "./logica";

const DESAFIO = [
  "joca-cofre-aprovacao-v1",
  "pagamento",
  "pay-1",
  "12,50 EUR em loja.pt com Visa ••4242",
  "bm9uY2U",
].join("\n");

describe("porqueNaoHaItens", () => {
  const casa = { environmentId: "env-1" as never, label: "Escritório" };

  it("says why the list is missing instead of leaving a blank", () => {
    expect(porqueNaoHaItens({ state: "open", host: null })).toBeNull();
    expect(porqueNaoHaItens({ state: "noKey", host: null })).toBe("semChave");
    expect(porqueNaoHaItens({ state: "unreadable", host: null })).toBe("ilegivel");
    expect(porqueNaoHaItens({ state: "remote", host: casa })).toBe("noutraMaquina");
    expect(porqueNaoHaItens({ state: "remoteUnavailable", host: casa })).toBe("semAcesso");
  });
});

describe("lerDesafio", () => {
  it("reads the five lines the server wrote", () => {
    expect(lerDesafio(DESAFIO)).toEqual({
      tipo: "pagamento",
      id: "pay-1",
      resumo: "12,50 EUR em loja.pt com Visa ••4242",
    });
  });

  it("rejects another prefix, a wrong kind and extra or missing lines", () => {
    expect(lerDesafio(DESAFIO.replace("joca-cofre-aprovacao-v1", "joca-cofre-aprovacao-v2"))).toBe(
      null,
    );
    expect(lerDesafio(DESAFIO.replace("pagamento", "outro"))).toBeNull();
    expect(lerDesafio(`${DESAFIO}\nmais`)).toBeNull();
    expect(lerDesafio(DESAFIO.split("\n").slice(0, 4).join("\n"))).toBeNull();
    expect(lerDesafio(DESAFIO.replace("bm9uY2U", ""))).toBeNull();
  });
});

describe("estadoDoAprovador", () => {
  const status = (over: Partial<Record<keyof JocaVaultStatus, unknown>> = {}) =>
    ({ state: "open", host: null, approvers: [], ...over }) as unknown as JocaVaultStatus;
  const agora = Date.parse("2026-12-01T10:00:00.000Z");
  const local = { deviceId: "tel-1", expiresAt: "2026-12-01T10:15:00.000Z" };

  it("is nothing outside the open vault machine", () => {
    expect(estadoDoAprovador(null, local, agora)).toBe("semCofre");
    expect(estadoDoAprovador(status({ state: "noKey" }), local, agora)).toBe("semCofre");
    expect(
      estadoDoAprovador(status({ host: { environmentId: "e", label: "A" } }), local, agora),
    ).toBe("semCofre");
  });

  it("follows the enrolment: inactive, waiting, active, and back to inactive", () => {
    expect(estadoDoAprovador(status(), null, agora)).toBe("inativo");
    expect(estadoDoAprovador(status(), local, agora)).toBe("aEspera");
    expect(
      estadoDoAprovador(
        status({ approvers: [{ id: "tel-1", platform: "android" }] }),
        local,
        agora,
      ),
    ).toBe("ativo");
    // Expirou, foi recusada ou tirada: pode inscrever-se outra vez.
    expect(estadoDoAprovador(status(), local, agora + 16 * 60_000)).toBe("inativo");
  });

  it("reads only well-formed saved ids", () => {
    expect(lerAprovadorLocal(JSON.stringify(local))).toEqual(local);
    expect(lerAprovadorLocal("{")).toBeNull();
    expect(lerAprovadorLocal(null)).toBeNull();
  });
});

describe("inscreverComBiometria", () => {
  const deps = (biometria: boolean) => ({
    biometria: () => biometria,
    gerarChave: vi.fn(async () => ({
      privada: "{}",
      publica: { kty: "EC", crv: "P-256", x: "x", y: "y" } as const,
    })),
    guardarPrivada: vi.fn(async () => {}),
    inscrever: vi.fn(async () => ({
      _tag: "Success" as const,
      value: { deviceId: "tel-1", expiresAt: "2026-12-01T10:15:00.000Z" },
    })),
    guardarId: vi.fn(async () => {}),
  });

  it("without biometrics there is no key and no call to joca.approverEnroll", async () => {
    const d = deps(false);
    const resultado = await inscreverComBiometria(d);
    expect(resultado).toEqual({
      ok: false,
      error: "No biometrics on this device, so it can't approve payments.",
    });
    expect(d.gerarChave).not.toHaveBeenCalled();
    expect(d.guardarPrivada).not.toHaveBeenCalled();
    expect(d.inscrever).not.toHaveBeenCalled();
  });

  it("with biometrics, keeps the private key first and the id after the server agrees", async () => {
    const d = deps(true);
    const resultado = await inscreverComBiometria(d);
    expect(resultado.ok).toBe(true);
    expect(d.guardarPrivada.mock.invocationCallOrder[0]!).toBeLessThan(
      d.inscrever.mock.invocationCallOrder[0]!,
    );
    expect(d.guardarId).toHaveBeenCalledWith({
      deviceId: "tel-1",
      expiresAt: "2026-12-01T10:15:00.000Z",
    });
  });
});

describe("assinarComBiometria", () => {
  const deps = () => ({
    deviceId: vi.fn(async () => "tel-1" as string | null),
    lerPrivada: vi.fn(async (_prompt: string) => "privada" as string | null),
    assinar: vi.fn(async () => "assinatura"),
    esquecer: vi.fn(async () => {}),
  });

  it("asks for the fingerprint with the summary, then signs the whole challenge", async () => {
    const d = deps();
    expect(await assinarComBiometria(DESAFIO, d)).toEqual({
      ok: true,
      proof: { deviceId: "tel-1", signature: "assinatura" },
    });
    expect(d.lerPrivada).toHaveBeenCalledWith("Approve: 12,50 EUR em loja.pt com Visa ••4242");
    expect(d.assinar).toHaveBeenCalledWith("privada", DESAFIO);
  });

  it("another prefix never asks for the fingerprint", async () => {
    const d = deps();
    const resultado = await assinarComBiometria(DESAFIO.replace("v1", "v9"), d);
    expect(resultado.ok).toBe(false);
    expect(d.lerPrivada).not.toHaveBeenCalled();
    expect(d.assinar).not.toHaveBeenCalled();
  });

  it("a cancelled prompt signs nothing; a lost key forgets the device", async () => {
    const cancelado = deps();
    cancelado.lerPrivada.mockRejectedValueOnce(new Error("User canceled"));
    expect((await assinarComBiometria(DESAFIO, cancelado)).ok).toBe(false);
    expect(cancelado.assinar).not.toHaveBeenCalled();

    const perdida = deps();
    perdida.lerPrivada.mockResolvedValueOnce(null);
    expect((await assinarComBiometria(DESAFIO, perdida)).ok).toBe(false);
    expect(perdida.esquecer).toHaveBeenCalled();
  });
});

describe("textoDoPagamento", () => {
  it("shows the server's facts and the shop only as JOCA's word", () => {
    const view = {
      amountText: "12,50 EUR",
      pageHost: "loja.pt",
      merchant: "Loja",
      card: { id: "c", label: "Pessoal", brand: "Visa", last4: "4242" },
      destinations: ["https://loja.pt", "https://js.stripe.com"],
    } as unknown as JocaPaymentView;
    expect(textoDoPagamento(view)).toEqual({
      titulo: "12,50 EUR on loja.pt",
      cartao: "Pessoal · Visa ••4242",
      destinos: "Card details go to: https://loja.pt, https://js.stripe.com",
      loja: "Shop named by the assistant: Loja",
    });
  });
});

describe("chaveDoAprovador", () => {
  it("keeps SecureStore's allowed characters", () => {
    expect(chaveDoAprovador("env:1/a")).toEqual({
      privada: "joca.aprovador.env_1_a",
      id: "joca.aprovador.id.env_1_a",
    });
  });
});
