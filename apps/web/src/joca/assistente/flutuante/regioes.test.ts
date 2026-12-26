import { describe, expect, it } from "vite-plus/test";

import { dentroDeAlguma, deveAtravessar, mudouAtravessar } from "./regioes";

const olho = { x: 300, y: 100, width: 64, height: 64 };
const balao = { x: 0, y: 100, width: 290, height: 40 };

const ver = (ponto: { x: number; y: number }, regioes = [olho, balao]) =>
  deveAtravessar({
    dentro: dentroDeAlguma(ponto, regioes),
    aArrastar: false,
    menuAberto: false,
    ratoNaJanela: true,
  });

describe("deveAtravessar", () => {
  it("lets the mouse through outside every region", () => {
    expect(ver({ x: 10, y: 10 })).toBe(true);
    expect(ver({ x: 295, y: 120 })).toBe(true);
  });

  it("catches the mouse over the eye or a balloon", () => {
    expect(ver({ x: 320, y: 130 })).toBe(false);
    expect(ver({ x: 100, y: 110 })).toBe(false);
  });

  it("never lets through while dragging or with the menu open", () => {
    const fora = { dentro: false, ratoNaJanela: true };
    expect(deveAtravessar({ ...fora, aArrastar: true, menuAberto: false })).toBe(false);
    expect(deveAtravessar({ ...fora, aArrastar: false, menuAberto: true })).toBe(false);
  });

  it("lets through when the mouse left the window", () => {
    expect(
      deveAtravessar({ dentro: true, aArrastar: false, menuAberto: false, ratoNaJanela: false }),
    ).toBe(true);
  });

  it("lets through with nothing measured yet", () => {
    expect(ver({ x: 320, y: 130 }, [])).toBe(true);
  });
});

describe("mudouAtravessar", () => {
  it("asks the main process only on a change", () => {
    expect(mudouAtravessar(null, true)).toBe(true);
    expect(mudouAtravessar(true, true)).toBe(false);
    expect(mudouAtravessar(true, false)).toBe(true);
  });
});
