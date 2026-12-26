import { describe, expect, it } from "vite-plus/test";

import {
  configDoFormulario,
  formularioDe,
  nomeSugerido,
  nomeValido,
  nomesDosFornecedores,
  partirComando,
  variaveisDoTexto,
} from "./logica";

describe("Conexões", () => {
  it("splits a pasted command, quotes included", () => {
    expect(partirComando(` npx -y "@acme/mcp server" --dir 'C:\\a b' `)).toEqual([
      "npx",
      "-y",
      "@acme/mcp server",
      "--dir",
      "C:\\a b",
    ]);
  });

  it("suggests a valid server name from a URL or a command", () => {
    expect(nomeSugerido("https://mcp.higgsfield.ai/mcp")).toBe("higgsfield");
    expect(nomeSugerido("npx -y @playwright/mcp@latest")).toBe("mcp");
    expect(nomeValido(nomeSugerido("123"))).toBe(true);
    expect(nomeValido("t3-code")).toBe(false);
  });

  it("keeps a stored secret when its line is left empty, and stores new values as secrets", () => {
    const antes = [{ name: "TOKEN", value: "", sensitive: true, valueRedacted: true }];
    expect(variaveisDoTexto("TOKEN=\nREGION=eu\n\n", antes)).toEqual([
      { name: "TOKEN", value: "", sensitive: true, valueRedacted: true },
      { name: "REGION", value: "eu", sensitive: true },
    ]);
  });

  it("turns the form into a stdio or http server and back", () => {
    const stdio = configDoFormulario(
      { destino: "node server.js --port 3", variaveis: "KEY=abc", clientId: "", clientSecret: "" },
      undefined,
    );
    expect(stdio).toEqual({
      enabled: true,
      transport: {
        type: "stdio",
        command: "node",
        args: ["server.js", "--port", "3"],
        env: [{ name: "KEY", value: "abc", sensitive: true }],
      },
    });
    const http = configDoFormulario(
      { destino: "https://x.pt/mcp", variaveis: "", clientId: "cid", clientSecret: "" },
      undefined,
    );
    expect(http).toEqual({
      enabled: true,
      transport: { type: "http", url: "https://x.pt/mcp", headers: [], oauth: { clientId: "cid" } },
    });
    expect(
      configDoFormulario(
        { destino: " ", variaveis: "", clientId: "", clientSecret: "" },
        undefined,
      ),
    ).toEqual({ erro: "destino" });
    if ("erro" in stdio) throw new Error("expected a server");
    expect(formularioDe(stdio).destino).toBe("node server.js --port 3");
  });

  it("refuses an address with no host and a line without =", () => {
    const form = { destino: "https://x.pt/mcp", variaveis: "", clientId: "", clientSecret: "" };
    expect(configDoFormulario({ ...form, destino: "http://" }, undefined)).toEqual({
      erro: "endereco",
    });
    for (const variaveis of ["\nAuthorization: Bearer abc", "A=1\nTOKEN", "export A=1\nB=2"]) {
      expect(configDoFormulario({ ...form, variaveis }, undefined), variaveis).toEqual({
        erro: "linha",
        linha: variaveis.startsWith("export") ? 1 : 2,
      });
    }
  });

  it("names each enabled provider once", () => {
    expect(
      nomesDosFornecedores([
        { enabled: true, displayName: "Claude", driver: "claudeAgent" },
        { enabled: false, driver: "cursor" },
        { enabled: true, driver: "codex" },
      ]),
    ).toEqual(["Claude", "codex"]);
  });
});
