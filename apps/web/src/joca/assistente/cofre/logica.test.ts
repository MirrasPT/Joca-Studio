import type { JocaNotice, JocaVaultStatus } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { aprovarNoComputador } from "./aprovar";
import {
  cartaoCurto,
  contagemDoCofre,
  ehAvisoDoCofre,
  erroDoFormulario,
  numeroSoDigitos,
  podeAprovarAqui,
  podeGerirCartoes,
  rotuloDoEstado,
  rotuloDoPagamento,
  semCartoesPorque,
  validadeTexto,
} from "./logica";

const estado = (over: Partial<Record<keyof JocaVaultStatus, unknown>>): JocaVaultStatus =>
  ({
    state: "open",
    host: null,
    vaultId: "c",
    logins: 0,
    cards: 0,
    approvers: [],
    payments: true,
    ...over,
  }) as unknown as JocaVaultStatus;

const AGORA = new Date("2026-12-01T10:00:00.000Z");

describe("cartaoCurto", () => {
  it("shows brand, last 4 and expiry, nothing more", () => {
    expect(cartaoCurto({ brand: "Visa", last4: "4242", expMonth: 8, expYear: 2029 })).toBe(
      "Visa ••4242 · 08/29",
    );
    expect(validadeTexto(12, 2031)).toBe("12/31");
  });
});

describe("rotuloDoEstado", () => {
  it("names the machine that keeps the vault when it is another one", () => {
    const host = { environmentId: "e", label: "Mac do escritório" };
    expect(rotuloDoEstado(estado({ state: "remote", host }))).toBe("Kept on Mac do escritório");
    expect(rotuloDoEstado(estado({ state: "remoteUnavailable", host }))).toBe(
      "Mac do escritório is not reachable",
    );
    expect(rotuloDoEstado(estado({ state: "unreadable" }))).toBe(
      "Unreadable: the key doesn't match. Nothing was overwritten.",
    );
  });

  it("counts one in the singular", () => {
    expect(contagemDoCofre(estado({ logins: 1, cards: 1 }))).toEqual(["1 password", "1 card"]);
    expect(contagemDoCofre(estado({ logins: 4, cards: 0 }))).toEqual(["4 passwords", "0 cards"]);
  });

  it("never sends the person to another machine when this one cannot read its vault", () => {
    for (const state of ["unreadable", "noKey"]) {
      expect(semCartoesPorque(estado({ state }))).not.toContain("vault machine");
    }
    expect(semCartoesPorque(estado({ state: "unreadable" }))).toContain("Backups and recovery");
    expect(
      semCartoesPorque(estado({ state: "remote", host: { environmentId: "e", label: "A" } })),
    ).toBe("Manage cards on the vault machine.");
  });

  it("only manages cards on the vault machine, open", () => {
    expect(podeGerirCartoes(estado({}))).toBe(true);
    expect(podeGerirCartoes(estado({ state: "noKey" }))).toBe(false);
    expect(
      podeGerirCartoes(estado({ state: "remote", host: { environmentId: "e", label: "A" } })),
    ).toBe(false);
  });
});

describe("podeAprovarAqui", () => {
  it("needs the desktop bridge with signing and biometrics", () => {
    expect(podeAprovarAqui(undefined, true)).toBe(false);
    expect(podeAprovarAqui({ listSavedPasswords: () => {} }, true)).toBe(false);
    expect(podeAprovarAqui({ signJocaApproval: () => {}, jocaBiometrics: () => {} }, true)).toBe(
      true,
    );
  });

  it("never signs on a computer that isn't JOCA's home", () => {
    expect(podeAprovarAqui({ signJocaApproval: () => {}, jocaBiometrics: () => {} }, false)).toBe(
      false,
    );
  });
});

describe("aprovarNoComputador", () => {
  it("without the desktop bridge, says where to approve and signs nothing", async () => {
    expect(await aprovarNoComputador("joca-cofre-aprovacao-v1\n…", undefined)).toEqual({
      ok: false,
      error: "Approve in the desktop app or on the phone.",
    });
  });

  it("passes the bridge's signature on as the proof", async () => {
    const signJocaApproval = vi.fn(async () => ({ deviceId: "pc", signature: "sig" }));
    const ponte = {
      signJocaApproval,
      jocaBiometrics: async () => ({ available: true, kind: null }),
    };
    expect(await aprovarNoComputador("desafio", ponte as never)).toEqual({
      ok: true,
      proof: { deviceId: "pc", signature: "sig" },
    });
    expect(signJocaApproval).toHaveBeenCalledWith({ challenge: "desafio" });
  });

  it("a cancelled biometric prompt is a failure, not a proof", async () => {
    const ponte = {
      signJocaApproval: async () => {
        throw new Error("joca-cofre:biometria Canceled");
      },
      jocaBiometrics: async () => ({ available: true, kind: "windowsHello" }),
    };
    expect((await aprovarNoComputador("desafio", ponte as never)).ok).toBe(false);
  });
});

describe("erroDoFormulario", () => {
  const bom = { number: "4242 4242 4242 4242", expMonth: "08", expYear: "2029", cvc: "987" };
  it("accepts a valid card with spaces or hyphens", () => {
    expect(erroDoFormulario(bom, AGORA)).toBeNull();
    expect(erroDoFormulario({ ...bom, number: "4242-4242-4242-4242", expYear: "29" }, AGORA)).toBe(
      null,
    );
  });

  it("finds each wrong field without quoting it", () => {
    expect(erroDoFormulario({ ...bom, number: "4242 4242 4242 4241" }, AGORA)).toBe("number");
    expect(erroDoFormulario({ ...bom, number: "0000 0000 0000 0000" }, AGORA)).toBe("number");
    expect(erroDoFormulario({ ...bom, number: "42424242424" }, AGORA)).toBe("number");
    expect(erroDoFormulario({ ...bom, expMonth: "13" }, AGORA)).toBe("expired");
    expect(erroDoFormulario({ ...bom, expMonth: "11", expYear: "2026" }, AGORA)).toBe("expired");
    expect(erroDoFormulario({ ...bom, expYear: "2060" }, AGORA)).toBe("expired");
    expect(erroDoFormulario({ ...bom, cvc: "98" }, AGORA)).toBe("cvc");
    expect(erroDoFormulario({ ...bom, cvc: "98a" }, AGORA)).toBe("cvc");
  });

  it("lets a change leave the number and CVC as they are", () => {
    expect(erroDoFormulario({ expMonth: "12", expYear: "2030" }, AGORA)).toBeNull();
    expect(erroDoFormulario({}, AGORA)).toBeNull();
  });

  it("numeroSoDigitos only measures the shape", () => {
    expect(numeroSoDigitos("4242 4242-4242.4242")).toBe("4242424242424242");
  });
});

describe("ehAvisoDoCofre", () => {
  const aviso = (action: unknown) => ({ action }) as unknown as JocaNotice;
  it("payments and devices are the vault's; the rest are not", () => {
    expect(ehAvisoDoCofre(aviso({ type: "payment", paymentId: "p" }))).toBe(true);
    expect(ehAvisoDoCofre(aviso({ type: "approver", enrollmentId: "e" }))).toBe(true);
    expect(ehAvisoDoCofre(aviso({ type: "approval" }))).toBe(false);
    expect(ehAvisoDoCofre(aviso(undefined))).toBe(false);
  });
});

describe("rotuloDoPagamento", () => {
  it("is empty while waiting for the owner", () => {
    expect(rotuloDoPagamento("asked")).toBeNull();
    expect(rotuloDoPagamento("paid")).toBe("Submitted");
    expect(rotuloDoPagamento("uncertain")).toBe("Uncertain: check the order.");
  });
});
