import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("electron", () => ({ ipcRenderer: { send: vi.fn(), on: vi.fn() } }));

import { JOCA_COFRE_FOCO_CHANNEL } from "./cofreChannel.ts";
import { instalarCofreConvidado, lerCredencial, preencherPagina } from "./convidado.ts";

const formulario = `
  <form id="login">
    <input id="email" type="email" autocomplete="username">
    <input id="pw" type="password">
  </form>
  <form id="registo">
    <input id="nome" type="text">
    <input id="nova" type="password" autocomplete="new-password">
  </form>`;

const valor = (id: string) => (document.getElementById(id) as HTMLInputElement).value;

describe("cofre no convidado", () => {
  beforeEach(() => {
    document.body.innerHTML = formulario;
    // O jsdom não faz layout: todos os campos contam como visíveis.
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  });

  it("não escreve nada se a página já não é a origem pedida", () => {
    const pedido = { origin: "https://site.test", username: "maria", password: "x" };
    expect(location.origin).not.toBe(pedido.origin);
    expect(preencherPagina(pedido)).toBe(false);
    expect(valor("pw")).toBe("");
    expect(valor("email")).toBe("");
  });

  it("preenche o login (não o registo) e avisa a página como se fosse escrito", () => {
    const eventos: Array<string> = [];
    document.getElementById("pw")!.addEventListener("input", () => eventos.push("input"));
    expect(
      preencherPagina({ origin: location.origin, username: "maria@a.test", password: "segredo" }),
    ).toBe(true);
    expect(valor("email")).toBe("maria@a.test");
    expect(valor("pw")).toBe("segredo");
    expect(valor("nova")).toBe("");
    expect(eventos).toEqual(["input"]);
  });

  it("no ecrã «primeiro o email», pede a sugestão ao clicar e escreve só o utilizador", async () => {
    const { ipcRenderer } = await import("electron");
    document.body.innerHTML = `<form><input id="identifier" type="email"></form>`;
    instalarCofreConvidado();
    const campo = document.getElementById("identifier") as HTMLInputElement;
    campo.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    campo.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(vi.mocked(ipcRenderer.send).mock.calls).toEqual([[JOCA_COFRE_FOCO_CHANNEL]]);

    campo.focus();
    const pedido = { origin: location.origin, username: "maria@a.test", password: "segredo" };
    expect(preencherPagina({ ...pedido, username: "" })).toBe(false);
    expect(preencherPagina(pedido)).toBe(true);
    expect(valor("identifier")).toBe("maria@a.test");
  });

  it("lê o utilizador e a palavra-passe do formulário submetido", () => {
    (document.getElementById("email") as HTMLInputElement).value = "maria@a.test";
    (document.getElementById("pw") as HTMLInputElement).value = "segredo";
    expect(lerCredencial(document.getElementById("login") as HTMLFormElement)).toEqual({
      username: "maria@a.test",
      password: "segredo",
    });
    expect(lerCredencial(document.getElementById("registo") as HTMLFormElement)).toBeUndefined();
  });
});
