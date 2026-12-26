import { describe, expect, it } from "vite-plus/test";

import {
  criarDeteccaoDeFala,
  criarVigiaDaPausa,
  DETECCAO_COM_TURNO,
  DETECCAO_PADRAO,
  type EventoDeFala,
} from "./jocaDeteccaoDeFala.ts";

/** Every event, the pauses included. */
const todos = (
  niveis: ReadonlyArray<readonly [nivel: number, ms: number]>,
  opcoes = DETECCAO_PADRAO,
  passo = 50,
) => {
  const deteccao = criarDeteccaoDeFala();
  const eventos: Array<{ evento: Exclude<EventoDeFala, null>; em: number }> = [];
  let agora = 0;
  for (const [nivel, duracao] of niveis) {
    for (let fim = agora + duracao; agora < fim; agora += passo) {
      const evento = deteccao.medir(nivel, agora, opcoes);
      if (evento) eventos.push({ evento, em: agora });
    }
  }
  return eventos;
};
/** Where sentences open and close. */
const correr = (...args: Parameters<typeof todos>) =>
  todos(...args).filter((e) => e.evento !== "pausa");

describe("criarDeteccaoDeFala", () => {
  it("opens on sustained speech and closes after the quiet pause", () => {
    expect(
      correr([
        [0.02, 1_000],
        [0.3, 2_000],
        [0.02, 2_000],
      ]),
    ).toEqual([
      { evento: "inicio", em: 1_000 + DETECCAO_PADRAO.inicioMs + 30 },
      { evento: "fim", em: 3_000 + DETECCAO_PADRAO.silencioMs },
    ]);
  });

  it("ignores a short click", () => {
    expect(
      correr([
        [0.02, 500],
        [0.5, 100],
        [0.02, 3_000],
      ]),
    ).toEqual([]);
  });

  it("keeps the sentence open through a short breath", () => {
    const eventos = correr([
      [0.3, 1_000],
      [0.02, 800],
      [0.3, 1_000],
      [0.02, 2_000],
    ]);
    expect(eventos.map((e) => e.evento)).toEqual(["inicio", "fim"]);
  });

  it("closes a sentence when the room stays louder than before it started", () => {
    expect(
      correr([
        [0.02, 1_000],
        [0.4, 1_500],
        [0.08, 3_000],
      ]).map((e) => e.evento),
    ).toEqual(["inicio", "fim"]);
  });

  it("closes a sentence that never goes quiet after 30 seconds", () => {
    const eventos = correr([
      [0.02, 1_000],
      [0.3, 40_000],
    ]);
    expect(eventos.map((e) => e.evento)).toEqual(["inicio", "fim", "inicio"]);
    expect(eventos[1]!.em - eventos[0]!.em).toBe(30_000);
  });

  it("does not hear a steady low hum as speech", () => {
    expect(
      correr([
        [0.02, 500],
        [0.1, 5_000],
      ]).map((e) => e.evento),
    ).toEqual([]);
  });

  it("tells a quiet voice that went on from the tail of what was said", () => {
    const cauda = criarVigiaDaPausa(0.06);
    expect([0.2, 0.14, 0.09, 0.05, 0.07, 0.055].map(cauda)).not.toContain(true);
    const voz = criarVigiaDaPausa(0.06);
    expect([0.2, 0.08, 0.14, 0.02].map(voz)).toEqual([false, false, true, true]);
  });

  it("reports each pause once, before the sentence closes", () => {
    const fala = [
      [0.3, 1_000],
      [0.02, 800],
      [0.3, 1_000],
      [0.02, 3_000],
    ] as const;
    // With or without the turn detector: the sentence is written out from its first pause.
    for (const opcoes of [DETECCAO_COM_TURNO, DETECCAO_PADRAO]) {
      const eventos = todos(fala, opcoes);
      expect(eventos.map((e) => e.evento)).toEqual(["inicio", "pausa", "pausa", "fim"]);
      expect(eventos[1]!.em).toBe(1_000 + opcoes.pausaMs!);
    }
  });
});
