import { describe, expect, it } from "vite-plus/test";

import { CATALOGO, configDoCatalogo, pedeConta } from "./catalogo";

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
});
