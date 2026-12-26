// JOCA: COFRE-SRV
import type { JocaCofreDesktopPedido } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { definirEnvio, pedirAoServidor, receberResposta } from "./servidor.ts";

afterEach(() => {
  definirEnvio(undefined);
  vi.useRealTimers();
});

describe("pedirAoServidor", () => {
  it("sem servidor ligado responde indisponivel na hora", async () => {
    await expect(pedirAoServidor({ op: "listar" })).resolves.toEqual({
      ok: false,
      motivo: "indisponivel",
    });
  });

  it("a resposta casa pelo requestId, mesmo fora de ordem", async () => {
    const enviados: Array<{ requestId: string; pedido: JocaCofreDesktopPedido }> = [];
    definirEnvio((requestId, pedido) => enviados.push({ requestId, pedido }));
    const primeiro = pedirAoServidor({ op: "listar" });
    const segundo = pedirAoServidor({ op: "estado" });
    expect(enviados.map((enviado) => enviado.pedido.op)).toEqual(["listar", "estado"]);
    expect(enviados[0]!.requestId).not.toBe(enviados[1]!.requestId);
    receberResposta(enviados[1]!.requestId, { ok: true, valor: "estado" });
    receberResposta("outro", { ok: true, valor: "perdido" });
    receberResposta(enviados[0]!.requestId, { ok: true, valor: "lista" });
    await expect(primeiro).resolves.toEqual({ ok: true, valor: "lista" });
    await expect(segundo).resolves.toEqual({ ok: true, valor: "estado" });
  });

  it("sem resposta em 10 s responde indisponivel e ignora a resposta tardia", async () => {
    vi.useFakeTimers();
    let requestId = "";
    definirEnvio((id) => {
      requestId = id;
    });
    const pedido = pedirAoServidor({ op: "listar" });
    vi.advanceTimersByTime(10_000);
    await expect(pedido).resolves.toEqual({ ok: false, motivo: "indisponivel" });
    expect(() => receberResposta(requestId, { ok: true, valor: 1 })).not.toThrow();
  });

  it("um envio que falha responde indisponivel", async () => {
    definirEnvio(() => {
      throw new Error("canal fechado");
    });
    await expect(pedirAoServidor({ op: "listar" })).resolves.toEqual({
      ok: false,
      motivo: "indisponivel",
    });
  });
});
