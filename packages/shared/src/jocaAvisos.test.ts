import type { JocaNotice } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  avisosPorFechar,
  avisosPorMostrar,
  avisosUltrapassados,
  botoesDoAviso,
  botaoPedeConfirmacao,
  botoesDoCartao,
  chaveDoAviso,
  dadosParaTelemovel,
  criarToque,
  INTERVALO_ENTRE_TOQUES_MS,
  notaDoChat,
  NO_AVISO_DO_SISTEMA,
  NO_AVISO_DO_TELEMOVEL,
  pedeConfirmacao,
  pedidoPorMostrar,
} from "./jocaAvisos.ts";

const aviso = (over: Record<string, unknown>) =>
  ({
    id: "a",
    kind: "needsYou",
    status: "open",
    title: "",
    body: "",
    createdAt: "2026-11-30T10:00:00.000Z",
    urgent: false,
    quiet: false,
    source: { type: "routine" },
    ...over,
  }) as unknown as JocaNotice;

const regra = (actionKind: string) => ({ type: "rule", actionKind });
const proposta = (operation: string) => ({ type: "proposal", proposal: { operation } });

describe("botoesDoAviso", () => {
  const noSistema = (over: Record<string, unknown>) =>
    botoesDoAviso(aviso(over), NO_AVISO_DO_SISTEMA);

  it.each([
    [{ type: "approval" }, ["approve", "decline"]],
    [regra("send"), ["approve", "decline"]],
    [regra("publish"), ["approve", "decline"]],
    [proposta("create"), ["approve", "decline"]],
    // For good is never offered here, whatever a server from before says.
    [{ type: "permission", canAlways: true }, ["once", "no"]],
    [{ type: "permission", canAlways: false }, ["once", "no"]],
    [{ type: "missed" }, ["run", "skip"]],
    [{ type: "vaultWait" }, ["stopWaiting"]],
    [{ ...regra("send"), order: true }, ["confirmOrder", "refuseOrder"]],
    [{ type: "payment", paymentId: "p" }, []],
    [{ type: "approver", enrollmentId: "e" }, []],
    [undefined, []],
  ])("%o -> %j", (action, botoes) => {
    expect(noSistema({ action })).toEqual(botoes);
  });

  // G1: one tap never pays, buys or deletes. The card still offers it, behind a confirm step.
  it.each([
    ["pay", { action: regra("pay") }, "approve"],
    ["buy", { action: regra("buy") }, "approve"],
    ["delete", { action: regra("delete") }, "approve"],
    ["a routine to delete", { action: proposta("delete") }, "approve"],
    ["a permission to pay", { action: { type: "permission" }, confirm: true }, "once"],
    ["a command that deletes", { action: { type: "approval" }, confirm: true }, "approve"],
  ])("leaves the answer to the app, not the notification, for %s", (_, over, sim) => {
    expect(noSistema(over)).toEqual([]);
    expect(pedeConfirmacao(aviso(over))).toBe(true);
    expect(botoesDoCartao(aviso(over))[0]).toBe(sim);
  });

  // G2: what cannot be shown whole is not approved from where it is shown cut.
  it("confirms every button that says yes, and none that says no", () => {
    const apagar = aviso({ confirm: true, action: { type: "permission", canAlways: true } });
    expect(botoesDoCartao(apagar).map((botao) => botaoPedeConfirmacao(botao, apagar))).toEqual([
      true,
      false,
    ]);
    expect(botaoPedeConfirmacao("once", aviso({ action: { type: "permission" } }))).toBe(false);
  });

  it("has no button when the notification cannot show the whole request", () => {
    const comprido = { action: { type: "approval" }, body: "x".repeat(201) };
    expect(noSistema(comprido)).toEqual([]);
    const demais = aviso({ action: { type: "approval" }, body: "x".repeat(401) });
    expect(dadosParaTelemovel(demais, "casa")).toMatchObject({ botoes: "", decidable: "0" });
    expect(botoesDoAviso(aviso(comprido), NO_AVISO_DO_TELEMOVEL)).toEqual(["approve", "decline"]);
    expect(noSistema({ action: { type: "approval" }, body: "a\nb\nc\nd\ne" })).toEqual([]);
    // A mark that turns the text around: the system draws it, a card of the app says its name.
    const virado = { action: { type: "approval" }, body: "npm publish \u202Etxt.x" };
    expect(noSistema(virado)).toEqual([]);
    expect(botoesDoAviso(aviso(virado), NO_AVISO_DO_TELEMOVEL)).toEqual([]);
    expect(botoesDoCartao(aviso(virado))).toEqual(["approve", "decline"]);
    // The card shows it all.
    expect(botoesDoCartao(aviso(comprido))).toEqual(["approve", "decline"]);
  });

  it("never offers a yes to what is hidden or cut, but where all of it was shown", () => {
    const cortado = (action: unknown) => aviso({ action, incomplete: true });
    // The card in the chat has all of it.
    expect(botoesDoCartao(cortado({ type: "approval" }))).toEqual([]);
    expect(botoesDoCartao(cortado({ type: "permission", canAlways: true }))).toEqual([]);
    expect(botoesDoCartao(cortado(regra("publish")))).toEqual(["decline"]);
    for (const hidden of ["masked", "cut"]) {
      const action = { ...regra("publish"), requestId: "r" };
      const tapado = aviso({ action, incomplete: true, hidden });
      expect(pedidoPorMostrar(tapado)).toBe("r");
      expect(botoesDoCartao(tapado)).toEqual(["decline"]);
      expect(botoesDoCartao(tapado, true)).toEqual(["approve", "decline"]);
      expect(botoesDoAviso(tapado, NO_AVISO_DO_TELEMOVEL)).toEqual([]);
    }
  });

  it("offers «always in this chat» on the card that says what it covers, never outside the app", () => {
    for (const [action, botoes] of [
      [regra("send"), ["approve", "chat", "decline"]],
      [{ type: "permission", canAlways: false }, ["once", "chat", "no"]],
    ] as const) {
      const coberto = aviso({ action, chatAlways: "Correr testes" });
      expect(botoesDoCartao(coberto)).toEqual(botoes);
      expect(notaDoChat(coberto, botoesDoCartao(coberto))).toEqual({ phrase: "Correr testes" });
      expect(botoesDoAviso(coberto, NO_AVISO_DO_TELEMOVEL)).not.toContain("chat");
    }
    const sempre = aviso({ action: regra("publish"), everyTime: true });
    expect(botoesDoCartao(sempre)).toEqual(["approve", "decline"]);
    expect(notaDoChat(sempre, botoesDoCartao(sempre))).toBe("everyTime");
    // From a server of before it: only once, and nothing said.
    const antigo = aviso({ action: regra("publish") });
    expect(notaDoChat(antigo, botoesDoCartao(antigo))).toBeNull();
  });

  it("offers nothing where the answer is given in the chat", () => {
    // No command to show: the bell has no button either, and a «no» would refuse what nobody saw.
    const semComando = { action: { type: "approval" }, incomplete: true };
    expect(botoesDoCartao(aviso(semComando))).toEqual([]);
    expect(noSistema(semComando)).toEqual([]);
    expect(dadosParaTelemovel(aviso(semComando), "casa")).toMatchObject({ botoes: "" });
  });

  it("offers nothing once decided", () => {
    expect(noSistema({ action: { type: "approval" }, status: "approved" })).toEqual([]);
  });
});

describe("dadosParaTelemovel", () => {
  it("keeps what was read off the locked screen", () => {
    const escondido = aviso({ kind: "done", body: "o código é 4821", lockBody: "Acabou." });
    expect(dadosParaTelemovel(escondido, "casa").body).toBe("Acabou.");
  });
});

describe("what is on screen", () => {
  const desde = "2026-11-30T10:01:00.000Z";
  const lista = (...notices: ReadonlyArray<JocaNotice>) => ({ notices, openCount: 0 }) as never;

  it("still tells of a routine missed just before the window opened", () => {
    const falhada = aviso({ id: "f", action: { type: "missed" } });
    const mostrar = avisosPorMostrar(new Set(), lista(falhada, aviso({ id: "velho" })), desde);
    expect(mostrar.map((item) => item.id)).toEqual(["f"]);
    expect(avisosPorMostrar(new Set([chaveDoAviso(falhada)]), lista(falhada), desde)).toEqual([]);
  });

  it("leaves to the other device what calls only there", () => {
    const desde = "2026-11-30T09:00:00.000Z";
    const notices = lista(
      aviso({ id: "todos" }),
      aviso({ id: "pc", kind: "done", onlyOn: "computer" }),
      aviso({ id: "tel", kind: "done", onlyOn: "phone" }),
    );
    const ids = (aparelho: "computer" | "phone") =>
      avisosPorMostrar(new Set(), notices, desde, { aparelho }).map((item) => item.id);
    expect(ids("computer")).toEqual(["todos", "pc"]);
    expect(ids("phone")).toEqual(["todos", "tel"]);
  });

  it("tells once of what still waits for an answer, however old it is", () => {
    const pedido = aviso({ id: "p" });
    const acabado = aviso({ id: "f", kind: "done" });
    const antes = { osQueEsperam: true };
    const mostrar = avisosPorMostrar(new Set(), lista(pedido, acabado), desde, antes);
    expect(mostrar.map((item) => item.id)).toEqual(["p"]);
    // Kept from the last time the app ran: a restart does not ring it again.
    const vistos = new Set([chaveDoAviso(pedido)]);
    expect(avisosPorMostrar(vistos, lista(pedido), desde, antes)).toEqual([]);
  });

  it("tells again when a shared notice moves on to its next request", () => {
    const pedido = (requestId: string) =>
      aviso({ id: "p", action: { type: "permission", requestId, canAlways: true } });
    const vistos = new Set([chaveDoAviso(pedido("um"))]);
    const antes = { osQueEsperam: true };
    expect(avisosPorMostrar(vistos, lista(pedido("um")), desde, antes)).toEqual([]);
    expect(avisosPorMostrar(vistos, lista(pedido("dois")), desde, antes)).toHaveLength(1);
  });

  it("tells of what was called at the end of the quiet hours", () => {
    const chamado = aviso({ calledAt: "2026-11-30T10:05:00.000Z" });
    expect(avisosPorMostrar(new Set(), lista(chamado), desde)).toEqual([chamado]);
  });

  it("rings once for a hundred notices in a row, and always for an alarm", () => {
    let agora = 0;
    const toque = criarToque(() => agora);
    const tocaram = Array.from({ length: 100 }, () => toque()).filter(Boolean);
    expect(tocaram).toHaveLength(1);
    expect(toque(true)).toBe(true);
    agora = INTERVALO_ENTRE_TOQUES_MS;
    expect(toque()).toBe(true);
    // The computer's clock was set back.
    agora = 0;
    expect(toque()).toBe(true);
  });

  it("closes only what was answered elsewhere", () => {
    const respondido = aviso({ id: "r", status: "approved" });
    expect(avisosPorFechar(["r", "a", "fora"], lista(respondido, aviso({})))).toEqual(["r"]);
  });

  it("takes off the request shown when the next one comes in quiet hours", () => {
    const action = { type: "permission", requestId: "seguinte" };
    const shown = new Map([["a", "primeiro"]]);
    expect(avisosUltrapassados(shown, lista(aviso({ action, quiet: true })))).toEqual(["a"]);
    // Out of quiet hours the next one replaces it; the same one, turned quiet, stays.
    expect(avisosUltrapassados(shown, lista(aviso({ action })))).toEqual([]);
    expect(
      avisosUltrapassados(new Map([["a", "seguinte"]]), lista(aviso({ action, quiet: true }))),
    ).toEqual([]);
  });

  it("tells apart the same id on two machines", () => {
    const aqui = { ...aviso({ id: "r" }), maquina: "casa" };
    const la = { ...aviso({ id: "r", status: "approved" }), maquina: "outra" };
    expect(chaveDoAviso(aqui)).not.toBe(chaveDoAviso({ ...aqui, maquina: "outra" }));
    expect(avisosPorFechar(["casa|r", "outra|r"], { notices: [aqui, la] })).toEqual(["outra|r"]);
  });
});

describe("a request its card would cut", () => {
  // Past 2000 unseen characters a card drops the middle, where the delete is.
  const body = `${"a\u200B".repeat(2001)} rm -rf ~/Documentos ${"b".repeat(4100)}`;
  const cortado = aviso({
    action: { type: "permission", canAlways: true },
    body,
  });

  it("is answered in the chat", () => {
    expect(botoesDoCartao(cortado, true)).toEqual([]);
  });
});
