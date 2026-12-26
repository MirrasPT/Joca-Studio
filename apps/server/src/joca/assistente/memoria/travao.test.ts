// JOCA: MEM
import { describe, expect, it } from "@effect/vitest";

import { estaAberto, JANELA_MS, registarFalha, TRAVAO_FECHADO } from "./travao.ts";

describe("travao", () => {
  it("opens after three failures in a row within ten minutes", () => {
    const duas = registarFalha(registarFalha(TRAVAO_FECHADO, 0), 1000);
    expect(estaAberto(duas, 2000)).toBe(false);
    const tres = registarFalha(duas, 2000);
    expect(estaAberto(tres, 3000)).toBe(true);
  });

  it("closes ten minutes after the last failure", () => {
    const tres = registarFalha(registarFalha(registarFalha(TRAVAO_FECHADO, 0), 0), 0);
    expect(estaAberto(tres, JANELA_MS)).toBe(false);
  });

  it("starts counting again when the earlier failures are older than the window", () => {
    const antigas = registarFalha(registarFalha(TRAVAO_FECHADO, 0), 0);
    expect(registarFalha(antigas, JANELA_MS + 1).falhas).toBe(1);
  });
});
