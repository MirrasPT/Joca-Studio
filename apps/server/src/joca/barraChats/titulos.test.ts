// JOCA: BARRA-CHATS
import { describe, expect, it } from "vite-plus/test";

import { contarPalavras, origemDoTitulo, podeEncurtar } from "./titulos.ts";

const gerado = (title: string) => ({ commandId: `cmd-1:title-complete`, title });
const renomeado = (title: string) => ({ commandId: "rename-1", title });

describe("contarPalavras", () => {
  it("separa por espaços", () => {
    expect(contarPalavras("  Fix   the login ")).toBe(3);
    expect(contarPalavras("")).toBe(0);
  });
});

describe("origemDoTitulo", () => {
  it("é gerado quando o último a mudar o título acabou em :title-complete", () => {
    const eventos = [
      renomeado("Antigo nome"),
      gerado("Fix the login page redirect"),
      { commandId: "branch-1", title: "Fix the login page redirect" },
    ];
    expect(origemDoTitulo(eventos, "Fix the login page redirect")).toBe("gerado");
  });

  it("é outro depois de um renomear", () => {
    const eventos = [gerado("Fix the login page redirect"), renomeado("O meu nome do chat")];
    expect(origemDoTitulo(eventos, "O meu nome do chat")).toBe("outro");
  });

  it("é outro para a semente da primeira mensagem", () => {
    expect(
      origemDoTitulo(
        [{ commandId: null, title: "fix the login page redirect please" }],
        "fix the login page redirect please",
      ),
    ).toBe("outro");
  });

  it("é outro quando o título atual não é o do último evento", () => {
    expect(origemDoTitulo([gerado("Fix the login page redirect")], "Outro título qualquer")).toBe(
      "outro",
    );
  });

  it("é outro sem eventos", () => {
    expect(origemDoTitulo([], "Fix the login page redirect")).toBe("outro");
  });
});

describe("podeEncurtar", () => {
  const fio = { title: "Fix the login page redirect", archivedAt: null };

  it("encurta um título gerado com mais de 3 palavras", () => {
    expect(podeEncurtar({ ...fio, titleRenamed: false }, null)).toBe(true);
    expect(podeEncurtar(fio, "gerado")).toBe(true);
  });

  it("nunca mexe num título dado à mão ou de origem desconhecida", () => {
    expect(podeEncurtar({ ...fio, titleRenamed: true }, "gerado")).toBe(false);
    expect(podeEncurtar(fio, "outro")).toBe(false);
    expect(podeEncurtar(fio, null)).toBe(false);
  });

  it("não mexe em arquivados, nos que estão a regenerar nem nos já curtos", () => {
    expect(podeEncurtar({ ...fio, archivedAt: "2026-11-01T00:00:00Z" }, "gerado")).toBe(false);
    expect(podeEncurtar({ ...fio, titleRegeneration: { requestId: "r" } }, "gerado")).toBe(false);
    expect(podeEncurtar({ ...fio, title: "Login redirect fix" }, "gerado")).toBe(false);
  });
});
