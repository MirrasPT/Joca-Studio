import { describe, expect, it } from "vite-plus/test";

import { estadoDaTecla, lerAlvo, lerAtalho, lerDisposicao, lerEscolhaDoMenu } from "./ponte";

describe("lerAlvo", () => {
  it("reads the four targets", () => {
    expect(lerAlvo({ openChat: true, alvo: { tipo: "chat" } })).toEqual({ tipo: "chat" });
    expect(lerAlvo({ openChat: false, alvo: { tipo: "avisos", aba: "atividade" } })).toEqual({
      tipo: "avisos",
      aba: "atividade",
    });
    expect(lerAlvo({ openChat: false, alvo: { tipo: "memoria" } })).toEqual({ tipo: "memoria" });
    expect(
      lerAlvo({ openChat: false, alvo: { tipo: "fio", environmentId: null, threadId: "t-1" } }),
    ).toEqual({ tipo: "fio", environmentId: null, threadId: "t-1" });
    expect(
      lerAlvo({ openChat: false, alvo: { tipo: "fio", environmentId: "env", threadId: "t-1" } }),
    ).toEqual({ tipo: "fio", environmentId: "env", threadId: "t-1" });
  });

  it("treats openChat without a target as the chat, as older main processes send", () => {
    expect(lerAlvo({ openChat: true })).toEqual({ tipo: "chat" });
  });

  it("returns null for nothing pending or junk", () => {
    expect(lerAlvo({ openChat: false })).toBeNull();
    expect(lerAlvo(undefined)).toBeNull();
    expect(lerAlvo("chat")).toBeNull();
    expect(lerAlvo({ openChat: false, alvo: { tipo: "avisos", aba: "rotinas" } })).toBeNull();
    expect(
      lerAlvo({ openChat: false, alvo: { tipo: "fio", environmentId: null, threadId: "" } }),
    ).toBeNull();
    expect(
      lerAlvo({
        openChat: false,
        alvo: { tipo: "fio", environmentId: null, threadId: "x".repeat(201) },
      }),
    ).toBeNull();
  });
});

describe("lerDisposicao", () => {
  it("reads a side and a vertical", () => {
    expect(lerDisposicao({ lado: "direita", vertical: "baixo" })).toEqual({
      lado: "direita",
      vertical: "baixo",
    });
    expect(lerDisposicao({ lado: "meio", vertical: "baixo" })).toBeNull();
    expect(lerDisposicao(undefined)).toBeNull();
  });
});

describe("lerAtalho", () => {
  it("reads the shortcut the main process registered", () => {
    expect(
      lerAtalho({ accelerator: "Alt+Space", registered: true, janela: true, platform: "darwin" }),
    ).toEqual({
      accelerator: "Alt+Space",
      registered: true,
      janela: true,
      platform: "darwin",
    });
    expect(
      lerAtalho({ accelerator: "Alt+Space", registered: "yes", janela: true, platform: "darwin" }),
    ).toBeNull();
    expect(
      lerAtalho({ accelerator: "Alt+Space", registered: true, janela: true, platform: "freebsd" }),
    ).toBeNull();
    expect(
      lerAtalho({ accelerator: "Alt+Space", registered: true, platform: "darwin" }),
    ).toBeNull();
  });
});

describe("estadoDaTecla", () => {
  const ler = (registered: boolean, janela: boolean) =>
    estadoDaTecla(
      lerAtalho({ accelerator: "Control+Alt+Space", registered, janela, platform: "win32" }),
    );

  it("says free only when the shortcut was registered", () => {
    expect(ler(true, true)).toBe("livre");
  });

  it("says taken only when the JOCA window tried to register it and failed", () => {
    expect(ler(false, true)).toBe("ocupada");
  });

  it("says nothing while there is no JOCA window (closed from the tray, or still opening)", () => {
    expect(ler(false, false)).toBeNull();
    expect(estadoDaTecla(null)).toBeNull();
  });
});

describe("lerEscolhaDoMenu", () => {
  it("reads the chosen item, or null when the menu closed without one", () => {
    expect(lerEscolhaDoMenu({ id: "memoria" })).toBe("memoria");
    expect(lerEscolhaDoMenu({ id: null })).toBeNull();
    expect(lerEscolhaDoMenu({ id: "recolher" })).toBeNull();
    expect(lerEscolhaDoMenu(null)).toBeNull();
  });
});
