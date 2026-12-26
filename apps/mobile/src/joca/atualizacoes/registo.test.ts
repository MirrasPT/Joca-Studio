import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-file-system", () => ({ File: vi.fn(), Paths: {} }));

import { acrescentarLinha, MAX_LINHAS } from "./registo";

describe("acrescentarLinha", () => {
  it("acrescenta ao fim, uma linha por passo", () => {
    expect(acrescentarLinha("", "a")).toBe("a\n");
    expect(acrescentarLinha("a\n", "b")).toBe("a\nb\n");
  });

  it("uma quebra de linha dentro da mensagem não parte o registo", () => {
    expect(acrescentarLinha("", "a\r\nb")).toBe("a b\n");
  });

  it(`corta às ${MAX_LINHAS} linhas e mantém as mais recentes`, () => {
    let texto = "";
    for (let i = 1; i <= MAX_LINHAS + 5; i++) texto = acrescentarLinha(texto, `linha ${i}`);
    const linhas = texto.trimEnd().split("\n");
    expect(linhas).toHaveLength(MAX_LINHAS);
    expect(linhas[0]).toBe("linha 6");
    expect(linhas.at(-1)).toBe(`linha ${MAX_LINHAS + 5}`);
  });

  it("max abaixo de 1 guarda pelo menos a linha nova", () => {
    expect(acrescentarLinha("a\nb\n", "c", 0)).toBe("c\n");
  });
});
