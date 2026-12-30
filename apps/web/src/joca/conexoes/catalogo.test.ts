import { describe, expect, it } from "vite-plus/test";

import { CATALOGO, configDoCatalogo, enderecoDaInstalacao, pedeConta } from "./catalogo";

const servidor = (id: string) => {
  const encontrado = CATALOGO.find((s) => s.id === id);
  if (encontrado === undefined) throw new Error(`no ${id}`);
  return encontrado;
};

describe("catálogo de MCP", () => {
  it("tem nomes de servidor válidos e únicos", () => {
    const ids = CATALOGO.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9_-]{0,47}$/);
  });

  it("guarda a chave como segredo no cabeçalho, com o prefixo", () => {
    expect(configDoCatalogo(servidor("github"), " abc ")).toEqual({
      enabled: true,
      transport: {
        type: "http",
        url: "https://api.githubcopilot.com/mcp/",
        headers: [{ name: "Authorization", value: "Bearer abc", sensitive: true }],
      },
    });
  });

  it("instala um comando sem chave e pede conta só a quem faz login", () => {
    expect(configDoCatalogo(servidor("playwright"), null)?.transport).toEqual({
      type: "stdio",
      command: "npx",
      args: ["@playwright/mcp@latest"],
      env: [],
    });
    expect(pedeConta(servidor("notion"))).toBe(true);
    expect(pedeConta(servidor("playwright"))).toBe(false);
  });

  it("a Google entra pelas contas do gws, não por um servidor", () => {
    expect(configDoCatalogo(servidor("google"), null)).toBeNull();
  });

  it("a Meta entra com a conta, sem chave guardada", () => {
    expect(pedeConta(servidor("meta-ads"))).toBe(true);
    expect(configDoCatalogo(servidor("meta-ads"), null)).toEqual({
      enabled: true,
      transport: { type: "http", url: "https://mcp.facebook.com/ads", headers: [] },
    });
  });

  it("o TryPost guarda o endereço escrito e entra com a conta", () => {
    const trypost = servidor("trypost");
    expect(pedeConta(trypost)).toBe(true);
    expect(configDoCatalogo(trypost, "https://exemplo.pt/")).toEqual({
      enabled: true,
      transport: { type: "http", url: "https://exemplo.pt/mcp/trypost", headers: [] },
    });
    expect(configDoCatalogo(trypost, "http://exemplo.pt")).toBeNull();
    expect(configDoCatalogo(trypost, null)).toBeNull();
  });

  it.each([
    ["https://exemplo.pt", "https://exemplo.pt/mcp/trypost"],
    [" https://exemplo.pt/ ", "https://exemplo.pt/mcp/trypost"],
    ["https://exemplo.pt/mcp/trypost", "https://exemplo.pt/mcp/trypost"],
    ["https://exemplo.pt/mcp/trypost/", "https://exemplo.pt/mcp/trypost"],
    ["HTTPS://EXEMPLO.PT/MCP/TRYPOST", "https://exemplo.pt/mcp/trypost"],
    ["https://exemplo.pt/social/Mcp/TryPost/", "https://exemplo.pt/social/mcp/trypost"],
    ["https://exemplo.pt/social", "https://exemplo.pt/social/mcp/trypost"],
    ["https://exemplo.pt:8443", "https://exemplo.pt:8443/mcp/trypost"],
    ["http://localhost:8000", "http://localhost:8000/mcp/trypost"],
    ["http://127.0.0.1:8000/", "http://127.0.0.1:8000/mcp/trypost"],
    ["http://[::1]:8000", "http://[::1]:8000/mcp/trypost"],
  ])("completa o endereço %s", (escrito, esperado) => {
    expect(enderecoDaInstalacao(escrito, "/mcp/trypost")).toBe(esperado);
  });

  it.each([
    "",
    "exemplo.pt",
    "localhost:8000",
    "http://exemplo.pt",
    "http://localhost.exemplo.pt",
    "ftp://exemplo.pt",
    "https://",
    "https://pessoa:segredo@exemplo.pt",
    "https://exemplo.pt/?token=abc",
    "https://exemplo.pt/#/entrar",
  ])("recusa o endereço «%s»", (escrito) => {
    expect(enderecoDaInstalacao(escrito, "/mcp/trypost")).toBeNull();
  });
});
