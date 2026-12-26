import { JOCA_VOZ_PREFIXO } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { contextoDaConversaPorVoz, INSTRUCOES_DA_CONVERSA_POR_VOZ } from "./conversa.ts";

describe("contextoDaConversaPorVoz", () => {
  it("gives a spoken turn the voice instructions", () => {
    expect(contextoDaConversaPorVoz("t1", `${JOCA_VOZ_PREFIXO}lê-me o último email`, 0)).toBe(
      INSTRUCOES_DA_CONVERSA_POR_VOZ,
    );
  });

  it("keeps them for the server's own wake-up while the conversation is recent", () => {
    contextoDaConversaPorVoz("t2", `${JOCA_VOZ_PREFIXO}olá`, 0);
    expect(contextoDaConversaPorVoz("t2", "[Joca Studio] O agente acabou.", 60_000)).toBe(
      INSTRUCOES_DA_CONVERSA_POR_VOZ,
    );
    expect(contextoDaConversaPorVoz("t2", "[Joca Studio] Outro aviso.", 20 * 60_000)).toBe("");
  });

  it("ends with a typed message", () => {
    contextoDaConversaPorVoz("t3", `${JOCA_VOZ_PREFIXO}olá`, 0);
    expect(contextoDaConversaPorVoz("t3", "agora escrevo", 1_000)).toBe("");
    expect(contextoDaConversaPorVoz("t3", "[Joca Studio] aviso", 2_000)).toBe("");
  });

  it("leaves chats that never spoke alone", () => {
    expect(contextoDaConversaPorVoz("t4", "[Joca Studio] aviso", 0)).toBe("");
  });
});
