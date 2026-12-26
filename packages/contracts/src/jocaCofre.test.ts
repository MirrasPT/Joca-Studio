// JOCA: COFRE-SRV
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { DesktopBackendBootstrap } from "./desktopBootstrap.ts";
import { DesktopBrowserCommand, DesktopBrowserEvent } from "./desktopBrowser.ts";
import {
  JocaCofreDesktopPedido,
  JocaPayInput,
  JocaVaultCardAddInput,
  JocaVaultError,
  JocaVaultStatus,
} from "./jocaCofre.ts";
import { JocaNotice } from "./jocaRotinas.ts";

const decodeAdd = Schema.decodeUnknownSync(JocaVaultCardAddInput);
const decodePay = Schema.decodeUnknownSync(JocaPayInput);
const decodeNotice = Schema.decodeUnknownSync(JocaNotice);
const decodeStatus = Schema.decodeUnknownSync(JocaVaultStatus);
const decodePedido = Schema.decodeSync(JocaCofreDesktopPedido);
const decodeEvento = Schema.decodeSync(DesktopBrowserEvent);
const decodeComando = Schema.decodeSync(DesktopBrowserCommand);
const decodeBootstrap = Schema.decodeSync(DesktopBackendBootstrap);

const aviso = (action: unknown) => ({
  id: "n1",
  kind: "needsYou",
  status: "open",
  title: "Aprovar pagamento",
  body: "",
  createdAt: "2026-12-01T10:00:00.000Z",
  urgent: true,
  quiet: false,
  source: { type: "payment" },
  action,
});

describe("JOCA vault contracts", () => {
  it("decodes an invalid card number: the service validates it, never the schema", () => {
    const input = decodeAdd({
      label: "Pessoal",
      holder: "MARIA TESTE QUALQUER",
      number: "1234",
      expMonth: "13",
      expYear: "x",
      cvc: "98",
    });
    expect(input.number).toBe("1234");
  });

  it("accepts payment and approver actions on a notice", () => {
    expect(decodeNotice(aviso({ type: "payment", paymentId: "p1" })).action).toEqual({
      type: "payment",
      paymentId: "p1",
    });
    expect(decodeNotice(aviso({ type: "approver", enrollmentId: "e1" })).action).toEqual({
      type: "approver",
      enrollmentId: "e1",
    });
  });

  it("checks the amount and currency JOCA sends", () => {
    expect(decodePay({ amount: "12.50", currency: "EUR" }).amount).toBe("12.50");
    expect(() => decodePay({ amount: "12,50" })).toThrow();
    expect(() => decodePay({ currency: "eur" })).toThrow();
  });

  it("decodes a remote status and the vault error", () => {
    const status = decodeStatus({
      state: "remote",
      host: { environmentId: "env-a", label: "Mac" },
      vaultId: null,
      logins: 0,
      cards: 0,
      approvers: [],
      payments: false,
    });
    expect(status.host?.label).toBe("Mac");
    expect(new JocaVaultError({ reason: "biometric", detail: "No proof." }).message).toBe(
      "No proof.",
    );
  });

  it("carries vault requests on the desktop channel and the key in the bootstrap", () => {
    const pedido = decodePedido({
      op: "paraPreencher",
      origin: "https://a.test",
    });
    expect(decodeEvento({ type: "cofre", requestId: "r1", pedido })).toMatchObject({
      type: "cofre",
    });
    expect(
      decodeComando({
        type: "cofreResposta",
        requestId: "r1",
        resposta: { ok: false, motivo: "indisponivel" },
      }),
    ).toMatchObject({ type: "cofreResposta" });
    const bootstrap = decodeBootstrap({
      mode: "desktop",
      noBrowser: true,
      port: 4888,
      host: "127.0.0.1",
      desktopBootstrapToken: "t",
      tailscaleServeEnabled: false,
      tailscaleServePort: 443,
      jocaCofre: {
        chave: "AAAA",
        aprovador: { id: "pc", publicKeyJwk: { kty: "EC", crv: "P-256", x: "a", y: "b" } },
      },
    });
    expect(bootstrap.jocaCofre?.aprovador?.id).toBe("pc");
  });
});
