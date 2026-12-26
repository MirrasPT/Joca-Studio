// JOCA: ROT
import { describe, expect, it } from "vite-plus/test";

import { entradaDePreferencias, juntarVoto, PREFIXO_PREFERENCIAS } from "./preferencias.ts";

const voto = (texto: string, v: "up" | "down", em: string) => ({
  categoria: "email",
  texto,
  voto: v,
  em,
});

describe("preferencias", () => {
  it("summarises votes newest first, without §, within 400 characters", () => {
    const entrada = entradaDePreferencias([
      voto("Faturas § da luz", "down", "2026-11-29T08:30:00Z"),
      voto("Emails do banco", "up", "2026-11-30T08:30:00Z"),
      ...Array.from({ length: 30 }, (_, i) =>
        voto(
          `Assunto longo número ${i} ${"x".repeat(40)}`,
          "up",
          `2026-11-01T08:${String(i).padStart(2, "0")}:00Z`,
        ),
      ),
    ]);
    expect(entrada.startsWith(PREFIXO_PREFERENCIAS)).toBe(true);
    expect(entrada).not.toContain("§");
    expect(entrada.length).toBeLessThanOrEqual(400);
    expect(entrada.indexOf("Emails do banco")).toBeLessThan(entrada.indexOf("Assunto longo"));
    expect(entrada).toContain("não interessa: Faturas da luz");
    expect(entradaDePreferencias([])).toBe("");
  });

  it("replaces an earlier vote on the same text and takes it back with null", () => {
    const votos = juntarVoto([voto("A", "up", "1")], {
      categoria: "email",
      texto: "A",
      voto: "down",
      em: "2",
    });
    expect(votos).toEqual([voto("A", "down", "2")]);
    expect(juntarVoto(votos, { categoria: "email", texto: "A", voto: null, em: "3" })).toEqual([]);
  });
});
