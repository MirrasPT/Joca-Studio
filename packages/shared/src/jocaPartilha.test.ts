import { describe, expect, it } from "vite-plus/test";

import {
  aponta,
  criarEscolhaDeImagens,
  eGestorDePasswords,
  TETO_DE_IMAGENS_POR_MINUTO,
} from "./jocaPartilha.ts";

/** A grey picture of 1000 cells with its first `claras` cells white. */
const vista = (claras: number) => new Uint8Array(1000).fill(255, 0, claras);
const pedido = (claras: number, hora = 0, extra = {}) => ({
  vista: vista(claras),
  aponta: false,
  ponteiro: null,
  hora,
  ...extra,
});

describe("what of a shared screen reaches the chat", () => {
  it("never sends the same picture twice", () => {
    const escolha = criarEscolhaDeImagens<string>();
    expect(escolha.perguntar(pedido(0)).agora).toBe(true);
    expect(escolha.perguntar(pedido(0)).agora).toBe(false);
    // One cell in a thousand is a blinking caret.
    expect(escolha.perguntar(pedido(1)).agora).toBe(false);
    expect(escolha.perguntar(pedido(10)).agora).toBe(true);
  });

  it("sends the unchanged screen again when the person points somewhere else", () => {
    const escolha = criarEscolhaDeImagens<string>();
    const ali = { aponta: true, ponteiro: { x: 0.2, y: 0.2 } };
    escolha.perguntar(pedido(0, 0, ali));
    expect(escolha.perguntar(pedido(0, 0, ali)).agora).toBe(false);
    const acola = { aponta: true, ponteiro: { x: 0.8, y: 0.2 } };
    expect(escolha.perguntar(pedido(0, 0, acola)).agora).toBe(true);
    expect(escolha.perguntar(pedido(0, 0, { ponteiro: { x: 0.1, y: 0.9 } })).agora).toBe(false);
  });

  it("keeps what showed for a moment, once it settles, for the next question", () => {
    const escolha = criarEscolhaDeImagens<string>();
    escolha.perguntar(pedido(0));
    // Still moving: not yet a picture worth keeping.
    expect(escolha.mudou(vista(500))).toBe(false);
    expect(escolha.mudou(vista(500))).toBe(true);
    escolha.guardar("erro", vista(500));
    expect(escolha.mudou(vista(500))).toBe(false);
    // Gone before the question: it still goes, and the unchanged screen does not.
    expect(escolha.perguntar(pedido(0))).toEqual({ antes: ["erro"], agora: false });
    expect(escolha.perguntar(pedido(0))).toEqual({ antes: [], agora: false });
  });

  it("does not send a kept picture beside the same one of now", () => {
    const escolha = criarEscolhaDeImagens<string>();
    escolha.perguntar(pedido(0));
    escolha.guardar("igual à de agora", vista(500));
    expect(escolha.perguntar(pedido(500))).toEqual({ antes: [], agora: true });
  });

  it("stops at the ceiling of pictures a minute", () => {
    const escolha = criarEscolhaDeImagens<string>();
    let enviadas = 0;
    for (let i = 0; i < 20; i += 1) {
      escolha.guardar("entre", vista(900 - i));
      const saiu = escolha.perguntar(pedido(i * 20, i * 1000));
      enviadas += saiu.antes.length + (saiu.agora ? 1 : 0);
    }
    expect(enviadas).toBe(TETO_DE_IMAGENS_POR_MINUTO);
    expect(escolha.perguntar(pedido(999, 120_000)).agora).toBe(true);
  });

  it("knows a sentence that points and a password manager by its name", () => {
    expect(aponta("O que é isto aqui?")).toBe(true);
    expect(aponta("Vê este erro")).toBe(true);
    expect(aponta("Qual é a capital da Estónia?")).toBe(false);
    for (const nome of [
      "1Password",
      "Cofre.kdbx - KeePassXC",
      "Passwords",
      "Bitwarden Web Vault",
    ]) {
      expect(eGestorDePasswords(nome)).toBe(true);
    }
    expect(eGestorDePasswords("Como escolher passwords - Google Chrome")).toBe(false);
  });
});
