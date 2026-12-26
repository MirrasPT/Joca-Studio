// JOCA: COFRE-SRV
import { afterEach, describe, expect, it } from "vite-plus/test";

import { haSegredos } from "./redigir.ts";
import { preencherLoginNaPagina } from "./preencherLogin.ts";

const LOGIN = { origin: "https://site.test", username: "maria", password: "segredo-1" };

interface CampoFalso {
  type: string;
  disabled: boolean;
  autocomplete: string;
  form: null;
  ownerDocument: unknown;
  value: string;
  eventos: Array<string>;
  getClientRects(): { length: number };
  compareDocumentPosition(other: CampoFalso): number;
  focus(): void;
  dispatchEvent(event: { readonly type: string }): boolean;
}

/** Uma página mínima no `globalThis`, como a função a vê dentro do browser. */
const instalarPagina = (origin: string, comPassword: boolean) => {
  class HTMLInputElement {
    _v?: string;
  }
  const documento = {
    activeElement: null as unknown,
    querySelectorAll: (_: string) => [] as Array<CampoFalso>,
  };
  const campo = (type: string, ordem: number): CampoFalso => {
    const novo = Object.create(HTMLInputElement.prototype) as CampoFalso;
    Object.assign(novo, {
      type,
      disabled: false,
      autocomplete: "",
      form: null,
      ownerDocument: documento,
      value: "",
      eventos: [],
      getClientRects: () => ({ length: 1 }),
      compareDocumentPosition: (other: CampoFalso & { ordem: number }) =>
        other.ordem > ordem ? 4 : 2,
      focus: () => {},
      dispatchEvent: (event: { readonly type: string }) => {
        novo.eventos.push(event.type);
        return true;
      },
      ordem,
    });
    return novo;
  };
  Object.defineProperty(HTMLInputElement.prototype, "value", {
    get(this: { _v?: string }) {
      return this._v ?? "";
    },
    set(this: { _v?: string }, valor: string) {
      this._v = valor;
    },
  });
  const utilizador = campo("email", 1);
  const password = campo("password", 2);
  documento.querySelectorAll = (seletor: string) =>
    seletor.includes("password")
      ? comPassword
        ? [password]
        : []
      : comPassword
        ? [utilizador, password]
        : [utilizador];
  Object.assign(globalThis, {
    location: { origin },
    document: documento,
    HTMLInputElement,
    Event: class {
      readonly type: string;
      constructor(type: string) {
        this.type = type;
      }
    },
  });
  return { utilizador, password };
};

const paginaFalsa = () => ({
  mainFrame: () => ({
    evaluate: async <A, R>(fn: (arg: A) => R, arg: A) => fn(arg),
  }),
});

afterEach(() => {
  for (const nome of ["location", "document", "HTMLInputElement", "Event"])
    delete (globalThis as Record<string, unknown>)[nome];
});

describe("preencherLoginNaPagina", () => {
  it("escreve utilizador e palavra-passe na página da origem certa", async () => {
    const { utilizador, password } = instalarPagina("https://site.test", true);
    const page = paginaFalsa() as unknown as Parameters<typeof preencherLoginNaPagina>[0];
    expect(await preencherLoginNaPagina(page, LOGIN)).toBe(true);
    expect(utilizador.value).toBe("maria");
    expect(password.value).toBe("segredo-1");
    expect(password.eventos).toEqual(["input", "change"]);
    // As palavras-passe não ficam cegas: nada entra na lista de segredos a limpar.
    expect(haSegredos(0)).toBe(false);
  });

  it("outra origem → false, sem escrever nada", async () => {
    const { utilizador, password } = instalarPagina("https://evil.test", true);
    const page = paginaFalsa() as unknown as Parameters<typeof preencherLoginNaPagina>[0];
    expect(await preencherLoginNaPagina(page, LOGIN)).toBe(false);
    expect(utilizador.value).toBe("");
    expect(password.value).toBe("");
  });

  it("sem campo de palavra-passe → false", async () => {
    instalarPagina("https://site.test", false);
    const page = paginaFalsa() as unknown as Parameters<typeof preencherLoginNaPagina>[0];
    expect(await preencherLoginNaPagina(page, LOGIN)).toBe(false);
  });

  it("uma página que não responde rejeita com TimeoutError (a fila não fica presa)", async () => {
    const page = {
      mainFrame: () => ({ evaluate: () => new Promise(() => {}) }),
    } as unknown as Parameters<typeof preencherLoginNaPagina>[0];
    await expect(preencherLoginNaPagina(page, LOGIN, 10)).rejects.toMatchObject({
      name: "TimeoutError",
    });
  });
});
