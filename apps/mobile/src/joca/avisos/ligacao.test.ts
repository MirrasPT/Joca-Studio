import { describe, expect, it, vi } from "vite-plus/test";

import { acaoDaLigacao, lerLigacao } from "./ligacao";

describe("lerLigacao", () => {
  it("maps the Android notice buttons to a decision", () => {
    expect(lerLigacao({ id: "a", visto: "r1", decisao: "aprovar", codigo: "c1" })).toEqual({
      id: "a",
      visto: "r1",
      decisao: "approve",
      codigo: "c1",
      ambiente: null,
    });
    expect(lerLigacao({ id: "a", decisao: "recusar" })).toEqual({
      id: "a",
      visto: null,
      decisao: "decline",
      codigo: null,
      ambiente: null,
    });
    expect(lerLigacao({ id: "a", decisao: "always" })).toEqual({
      id: "a",
      visto: null,
      decisao: "always",
      codigo: null,
      ambiente: null,
    });
  });

  it("opens the notice without deciding on anything else", () => {
    const soAbrir = { id: "a", visto: null, decisao: null, codigo: null, ambiente: null };
    expect(lerLigacao({ id: "a" })).toEqual(soAbrir);
    expect(lerLigacao({ id: "a", decisao: "toString" })).toEqual(soAbrir);
    expect(lerLigacao({ id: "a", decisao: ["aprovar"], codigo: "" })).toEqual(soAbrir);
  });

  it("keeps the machine the notification came from", () => {
    expect(lerLigacao({ id: "a", env: "env-2" })?.ambiente).toBe("env-2");
  });

  it("ignores a link without a notice", () => {
    expect(lerLigacao(undefined)).toBeNull();
    expect(lerLigacao({ decisao: "aprovar" })).toBeNull();
    expect(lerLigacao({ id: "  " })).toBeNull();
  });
});

describe("acaoDaLigacao", () => {
  const pagamento = { id: "p1", action: { type: "payment", paymentId: "pay-1" } };
  const aparelho = { id: "a1", action: { type: "approver", enrollmentId: "e-1" } };
  const aprovacao = { id: "n1", action: { type: "approval" } };
  const resposta = { id: "n1", visto: "r1", decisao: "approve" as const, codigo: "c1" };

  it("waits for the notices before doing anything", () => {
    expect(acaoDaLigacao({ ...resposta, id: "p1" }, undefined)).toEqual({
      tipo: "esperar",
    });
  });

  it("decisao=aprovar on a payment opens the approval screen and never decides the notice", () => {
    const noticeDecide = vi.fn();
    const acao = acaoDaLigacao(lerLigacao({ id: "p1", decisao: "aprovar" }), [pagamento]);
    if (acao.tipo === "decidirAviso") noticeDecide(acao.id, acao.botao);
    expect(acao).toEqual({ tipo: "abrirPagamento", paymentId: "pay-1" });
    expect(noticeDecide).not.toHaveBeenCalled();
    expect(acaoDaLigacao(lerLigacao({ id: "p1", decisao: "recusar" }), [pagamento])).toEqual({
      tipo: "abrirPagamento",
      paymentId: "pay-1",
    });
    expect(acaoDaLigacao(lerLigacao({ id: "p1" }), [pagamento])).toEqual({
      tipo: "abrirPagamento",
      paymentId: "pay-1",
    });
  });

  it("a device enrolment is authorised on the computer, not from the link", () => {
    expect(acaoDaLigacao({ ...resposta, id: "a1" }, [aparelho])).toEqual({
      tipo: "nada",
    });
  });

  it("other notices decide as before", () => {
    expect(acaoDaLigacao(resposta, [aprovacao])).toEqual({
      tipo: "decidirAviso",
      id: "n1",
      visto: "r1",
      botao: "approve",
      codigo: "c1",
    });
    // An older notification does not say which request it showed; a link from elsewhere has no code.
    for (const falta of [{ visto: null }, { decisao: null }, { codigo: null }]) {
      expect(acaoDaLigacao({ ...resposta, ...falta }, [aprovacao])).toEqual({ tipo: "nada" });
    }
  });
});
