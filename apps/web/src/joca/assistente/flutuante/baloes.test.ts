import { describe, expect, it } from "vite-plus/test";

import {
  type Balao,
  DURACAO_MS,
  expirar,
  juntar,
  MAX_VISIVEIS,
  novoBalao,
  proximaExpiracao,
  tirar,
  visiveis,
} from "./baloes";

const T = 1_000_000;

const balao = (id: string, tipo: Balao["tipo"], criadoEm = T): Balao =>
  novoBalao(criadoEm, { id, tipo, texto: id });

describe("juntar", () => {
  it("replaces a balloon with the same id", () => {
    const fila = juntar([balao("a", "estado")], { ...balao("a", "estado"), texto: "novo" }, T);
    expect(fila).toHaveLength(1);
    expect(fila[0]?.texto).toBe("novo");
  });

  it("an owner's balloon silences JOCA's replies", () => {
    const fila = juntar([balao("r", "resposta"), balao("e", "estado")], balao("d", "dono"), T);
    expect(fila.map((b) => b.id)).toEqual(["e", "d"]);
  });

  it("tirar removes by id", () => {
    expect(tirar([balao("a", "estado"), balao("b", "estado")], "a").map((b) => b.id)).toEqual([
      "b",
    ]);
  });
});

describe("expirations", () => {
  it("lasts 12 s for a reply, 4 s for the owner and 20 s for a result", () => {
    expect(balao("r", "resposta").expiraEm).toBe(T + DURACAO_MS.resposta);
    expect(balao("d", "dono").expiraEm).toBe(T + 4_000);
    expect(balao("x", "resultado").expiraEm).toBe(T + 20_000);
    expect(DURACAO_MS).toEqual({ resposta: 12_000, dono: 4_000, resultado: 20_000 });
  });

  it("states and alerts never expire on their own", () => {
    const fila = [balao("e", "estado"), balao("a", "alerta"), balao("r", "resposta")];
    expect(expirar(fila, T + 60 * 60_000).map((b) => b.id)).toEqual(["e", "a"]);
    expect(expirar(fila, T + 11_999).map((b) => b.id)).toEqual(["e", "a", "r"]);
  });

  it("proximaExpiracao is the earliest one, or null", () => {
    expect(proximaExpiracao([balao("r", "resposta"), balao("d", "dono")])).toBe(T + 4_000);
    expect(proximaExpiracao([balao("e", "estado")])).toBeNull();
  });
});

describe("visiveis", () => {
  it("shows at most 3 by priority, in arrival order", () => {
    const fila = [
      balao("estado", "estado", T),
      balao("resposta", "resposta", T + 1),
      balao("resultado", "resultado", T + 2),
      balao("alerta", "alerta", T + 3),
      balao("dono", "dono", T + 4),
    ];
    expect(MAX_VISIVEIS).toBe(3);
    expect(visiveis(fila).map((b) => b.id)).toEqual(["resultado", "alerta", "dono"]);
  });
});
