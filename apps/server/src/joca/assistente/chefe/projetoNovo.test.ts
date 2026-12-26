// JOCA: JOCA-V2
import { describe, expect, it } from "vite-plus/test";

import { pastaMaeFrequente, pastaProibida } from "./projetoNovo.ts";

describe("pastaMaeFrequente", () => {
  it("picks the parent most projects share, leaving out the app's own folders", () => {
    expect(
      pastaMaeFrequente(
        [
          "C:\\Users\\dono\\Projetos\\Loja",
          "C:\\Users\\dono\\Projetos\\Site",
          "C:\\Users\\dono\\.joca-studio\\projects\\a",
          "C:\\Users\\dono\\.joca-studio\\projects\\b",
          "C:\\Users\\dono\\.joca-studio\\projects\\c",
          "D:\\Outros\\Velho",
        ],
        ["C:\\Users\\dono\\.joca-studio"],
      ),
    ).toBe("C:/Users/dono/Projetos");
  });

  it("is null without projects or with projects at a drive root", () => {
    expect(pastaMaeFrequente([], [])).toBeNull();
    expect(pastaMaeFrequente(["C:\\Loja", "/loja"], [])).toBeNull();
  });
});

describe("pastaProibida", () => {
  const casa = "C:\\Users\\dono";
  const proprias = ["C:\\Users\\dono\\.joca-studio"];

  it("refuses roots, system folders, the home folder and the app's folders", () => {
    for (const alvo of [
      "C:\\",
      "/",
      "C:\\Windows\\loja",
      "c:\\Program Files\\loja",
      "C:\\Users\\dono",
      "C:\\Users\\dono\\AppData\\Local\\loja",
      "C:\\Users\\dono\\.ssh\\loja",
      "C:\\Users\\dono\\.joca-studio\\joca\\loja",
      "/etc/loja",
      "/System/loja",
    ]) {
      expect(pastaProibida(alvo, casa, proprias), alvo).toBe(true);
    }
  });

  it("allows an ordinary projects folder", () => {
    expect(pastaProibida("C:\\Users\\dono\\Projetos\\hotel-do-paco", casa, proprias)).toBe(false);
    expect(pastaProibida("D:\\Trabalho\\loja", casa, proprias)).toBe(false);
    expect(pastaProibida("/home/dono/projetos/loja", "/home/dono", [])).toBe(false);
  });
});
