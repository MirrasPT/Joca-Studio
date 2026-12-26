import { describe, expect, it, vi } from "vite-plus/test";

import { criarFocoAudio } from "./focoAudio";

function moduloFalso() {
  return { pedir: vi.fn(() => true), largar: vi.fn() };
}

describe("criarFocoAudio", () => {
  it("pede o foco uma vez quando a opção está ligada", () => {
    const modulo = moduloFalso();
    criarFocoAudio(modulo).pedir(true);
    expect(modulo.pedir).toHaveBeenCalledTimes(1);
  });

  it("não pede nada com a opção desligada", () => {
    const modulo = moduloFalso();
    criarFocoAudio(modulo).pedir(false);
    expect(modulo.pedir).not.toHaveBeenCalled();
  });

  it("larga o foco e pode largar outra vez sem falhar", () => {
    const modulo = moduloFalso();
    const foco = criarFocoAudio(modulo);
    foco.pedir(true);
    foco.largar();
    foco.largar();
    expect(modulo.largar).toHaveBeenCalledTimes(2);
  });

  it("sem módulo nativo (iOS ou APK antigo) não faz nada", () => {
    const foco = criarFocoAudio(null);
    expect(() => {
      foco.pedir(true);
      foco.largar();
    }).not.toThrow();
  });

  it("uma falha nativa nunca chega à gravação", () => {
    const avisar = vi.spyOn(console, "warn").mockImplementation(() => {});
    const foco = criarFocoAudio({
      pedir: () => {
        throw new Error("pedir");
      },
      largar: () => {
        throw new Error("largar");
      },
    });
    expect(() => {
      foco.pedir(true);
      foco.largar();
    }).not.toThrow();
    expect(avisar).toHaveBeenCalledTimes(2);
    avisar.mockRestore();
  });
});
