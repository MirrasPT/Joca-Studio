import type { ServerConfig } from "@t3tools/contracts";
import { mSource, type M } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import { type DadosDoRelatorio, montarRelatorio, PARTES_DO_RELATORIO } from "./relatorio.ts";

const computador = {
  environment: { serverVersion: "1.2.3", platform: { os: "windows", arch: "x64" } },
  providers: [
    {
      driver: "codex",
      displayName: "Cliente Secreto Lda",
      enabled: true,
      installed: true,
      version: "0.9.0",
      status: "error",
      message: "failed at C:\\Users\\dev\\codex.exe\nfor pessoa@exemplo.pt",
    },
    { driver: "cursor", enabled: true, installed: false, version: null, status: "error" },
  ],
} as unknown as ServerConfig;

const dados: DadosDoRelatorio = {
  descricao:
    "Parou. O token era sk-abcdefghijklmnop1234 e liguei-me a https://ana:segredo@exemplo.pt/x",
  app: { versao: "1.0.0", onde: "desktop app", aparelho: "Windows", lingua: "pt-PT" },
  computador,
};

describe("montarRelatorio", () => {
  it("never lets secrets, emails, paths or account names into the report", () => {
    const texto = montarRelatorio(dados, new Set(PARTES_DO_RELATORIO), "2026-12-23");
    for (const proibido of ["sk-abc", "segredo", "pessoa@", "Users", "Cliente Secreto"]) {
      expect(texto).not.toContain(proibido);
    }
    expect(texto).toContain("Codex 0.9.0: Not working");
    expect(texto).not.toContain("cursor");
  });

  it("leaves out the parts the person removed", () => {
    const texto = montarRelatorio({ ...dados, descricao: " " }, new Set(["app"]), "2026-12-23");
    expect(texto).toContain("Version: 1.0.0");
    expect(texto).not.toContain("What happened");
    expect(texto).not.toContain("Computer");
    expect(texto).not.toContain("codex");
  });

  it("writes the whole report through the app's translator", () => {
    const traduzidas: string[] = [];
    const texto = montarRelatorio(dados, new Set(["app"]), "2026-12-23", ((message) => {
      traduzidas.push(mSource(message) ?? "");
      return "frase";
    }) as M);
    expect(texto.split("\n").filter(Boolean).slice(0, 2)).toEqual(["frase", "frase"]);
    expect(traduzidas).toContain("What happened");
    expect(traduzidas).toContain("Version: 1.0.0");
  });
});
