// JOCA: ROT
import { type JocaNotice, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { contarAbertos, juntar, MAXIMO_DE_AVISOS, podar, porPedido } from "./armazem.ts";

const aviso = (id: string, extra: Partial<JocaNotice> = {}): JocaNotice => ({
  id,
  kind: "done",
  status: "open",
  title: id,
  body: "",
  createdAt: "2026-11-30T10:00:00.000Z",
  urgent: false,
  quiet: false,
  source: { type: "system" },
  ...extra,
});

describe("armazem", () => {
  it("puts the newest first and finds a notice by its request", () => {
    const pedido = RuntimeRequestId.make("pedido:1");
    const lista = juntar(
      [aviso("a")],
      aviso("b", { action: { type: "approval", threadId: ThreadId.make("t"), requestId: pedido } }),
    );
    expect(lista.map((item) => item.id)).toEqual(["b", "a"]);
    expect(porPedido(lista, pedido)?.id).toBe("b");
    expect(porPedido(lista, RuntimeRequestId.make("outro"))).toBeUndefined();
    expect(contarAbertos([...lista, aviso("c", { status: "seen" })])).toBe(2);
  });

  it("drops closed notices after 30 days and keeps open ones over the cap", () => {
    const agora = DateTime.toDateUtc(DateTime.makeUnsafe("2026-11-30T10:00:00Z"));
    const velho = aviso("velho", { status: "seen", createdAt: "2026-10-01T00:00:00.000Z" });
    const velhoAberto = aviso("aberto", { createdAt: "2026-10-01T00:00:00.000Z" });
    expect(podar([velho, velhoAberto], agora).map((item) => item.id)).toEqual(["aberto"]);
    const muitos = [
      ...Array.from({ length: MAXIMO_DE_AVISOS }, (_, i) => aviso(`novo${i}`, { status: "seen" })),
      aviso("aberto-antigo"),
    ];
    const podados = podar(muitos, agora);
    expect(podados).toHaveLength(MAXIMO_DE_AVISOS);
    expect(podados.some((item) => item.id === "aberto-antigo")).toBe(true);
  });

  it("keeps a refused stop while other closed notices can leave", () => {
    const agora = DateTime.toDateUtc(DateTime.makeUnsafe("2026-11-30T10:00:00Z"));
    const lista = [
      ...Array.from({ length: MAXIMO_DE_AVISOS }, (_, i) => aviso(`novo${i}`, { status: "seen" })),
      aviso("stopped:rotina", { status: "seen" }),
    ];
    expect(podar(lista, agora).some((item) => item.id === "stopped:rotina")).toBe(true);
  });
});
