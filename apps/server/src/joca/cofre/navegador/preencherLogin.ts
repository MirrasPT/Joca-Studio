// oxlint-disable effecttsgo/global-timers -- Playwright corre fora do runtime do Effect.
// Joca Studio — COFRE-SRV: o servidor escreve um login guardado no frame principal da aba, nas
// abas do computador e do browser do servidor. A lógica é a de
// `apps/desktop/src/joca/cofre/convidado.ts:76-96` (`preencherPagina`), repetida aqui porque corre
// dentro da página; a origem volta a ser confirmada lá dentro, no mesmo passo que escreve.
import type { CDPSession, Page } from "playwright-core";

import type { OndeFicou } from "./guarda.ts";

const PRAZO_MS = 5_000;

interface Login {
  readonly origin: string;
  readonly username: string;
  readonly password: string;
}

// O servidor compila sem os tipos do DOM: só o que esta função usa da página.
interface Campo {
  readonly type: string;
  readonly disabled: boolean;
  autocomplete: string;
  readonly form: Raiz | null;
  readonly ownerDocument: Raiz;
  getClientRects(): { readonly length: number };
  compareDocumentPosition(other: Campo): number;
  focus(): void;
  dispatchEvent(event: unknown): boolean;
}
interface Raiz {
  querySelectorAll(selector: string): ArrayLike<Campo>;
}
interface Janela {
  readonly location: { readonly origin: string };
  readonly document: Raiz & { readonly activeElement: unknown };
  readonly HTMLInputElement: abstract new () => Campo;
  readonly Event: new (type: string, init: { readonly bubbles: boolean }) => unknown;
}

const escreverNaPagina = (login: Login): boolean => {
  const janela = globalThis as unknown as Janela;
  if (janela.location.origin !== login.origin) return false;
  const valorNativo = Object.getOwnPropertyDescriptor(
    (janela.HTMLInputElement as unknown as { readonly prototype: object }).prototype,
    "value",
  )!;
  const visivel = (input: Campo) => !input.disabled && input.getClientRects().length > 0;
  const passwords = (raiz: Raiz) =>
    Array.from(raiz.querySelectorAll('input[type="password"]')).filter(visivel);
  const campoUtilizador = (password: Campo) => {
    const raiz = password.form ?? password.ownerDocument;
    const antes = Array.from(raiz.querySelectorAll("input")).filter(
      (input) =>
        ["text", "email", "tel"].includes(input.type) &&
        visivel(input) &&
        // 4 = Node.DOCUMENT_POSITION_FOLLOWING
        Boolean(input.compareDocumentPosition(password) & 4),
    );
    return (
      antes.findLast((input) => /\busername\b|\bemail\b/.test(input.autocomplete)) ?? antes.at(-1)
    );
  };
  const escrever = (input: Campo, valor: string) => {
    input.focus();
    valorNativo.set!.call(input, valor);
    input.dispatchEvent(new janela.Event("input", { bubbles: true }));
    input.dispatchEvent(new janela.Event("change", { bubbles: true }));
  };
  const ativo = janela.document.activeElement;
  const focado = ativo instanceof janela.HTMLInputElement ? ativo : null;
  const daRaiz = focado?.form ? passwords(focado.form) : [];
  const candidatos = daRaiz.length > 0 ? daRaiz : passwords(janela.document);
  const password =
    (focado?.type === "password" && candidatos.includes(focado) ? focado : undefined) ??
    candidatos.find((input) => input.autocomplete !== "new-password") ??
    candidatos[0];
  if (!password) return false;
  const utilizador = campoUtilizador(password);
  if (utilizador && login.username !== "") escrever(utilizador, login.username);
  // Chrome then never puts it back when the page returns, even in a field the site shows as text.
  password.autocomplete = "off";
  escrever(password, login.password);
  return true;
};

/**
 * `true` se escreveu; `false` sem campo de palavra-passe ou noutra origem. Rejeita com
 * `TimeoutError` se a página não responder em 5 s (a fila da aba não fica presa).
 */
export const preencherLoginNaPagina = async (
  page: Pick<Page, "mainFrame">,
  login: Login,
  prazoMs = PRAZO_MS,
): Promise<boolean> => {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const esgotado = new Promise<never>((_, reject) => {
    relogio = setTimeout(
      () => reject(new DOMException("The page did not answer the fill in time.", "TimeoutError")),
      prazoMs,
    );
  });
  try {
    return await Promise.race([page.mainFrame().evaluate(escreverNaPagina, login), esgotado]);
  } finally {
    clearTimeout(relogio);
  }
};

/**
 * Runs in a world of its own inside the page: page scripts, an agent's included, cannot see what it is
 * looking for. As text, because the server compiles without the DOM types.
 */
export const PROCURAR = `async function (password) {
  const base64 = [0, 1, 2].map((antes) => {
    const bytes = new TextEncoder().encode("\\0".repeat(antes) + password);
    const lido = btoa(String.fromCharCode(...bytes));
    return lido.slice(antes === 0 ? 0 : antes + 1).replace(/.=+$/, "");
  });
  const formas = password.length < 4 ? [] : [
    password, encodeURIComponent(password), JSON.stringify(password).slice(1, -1), ...base64,
  ];
  const tem = (texto) => typeof texto === "string" && formas.some((forma) => texto.includes(forma));
  const guardadas = (qual) => {
    try { return JSON.stringify(Object.entries(window[qual])) } catch { return "" }
  };
  if (["localStorage", "sessionStorage"].some((qual) => {
    const texto = guardadas(qual);
    return tem(texto) || formas.some((forma) => texto.includes(JSON.stringify(forma).slice(1, -1)));
  })) return "guardada";
  let cookies = "";
  try { cookies = document.cookie } catch {}
  if (tem(cookies)) return "guardada";
  // These go with the tab, or with this one entry of its history.
  let estado = "";
  try { estado = JSON.stringify(history.state) ?? "" } catch {}
  if ([window.name, estado, location.href, document.referrer].some(tem)) return "campo";
  const pedir = (pedido) => new Promise((ok, falhou) => {
    pedido.onsuccess = () => ok(pedido.result);
    pedido.onerror = () => falhou(pedido.error);
  });
  let bases = [];
  try { bases = await indexedDB.databases() } catch {}
  for (const { name } of bases) {
    const base = await pedir(indexedDB.open(name));
    try {
      for (const loja of base.objectStoreNames) {
        const linhas = await pedir(base.transaction(loja).objectStore(loja).getAll(null, 500));
        if (tem(JSON.stringify(linhas))) return "guardada";
      }
    } finally { base.close() }
  }
  const noDocumento = (raiz) => {
    if (tem(raiz.textContent) || tem(raiz.documentElement?.outerHTML)) return true;
    for (const elemento of raiz.querySelectorAll("*")) {
      if (typeof elemento.value === "string" && (elemento.value === password || tem(elemento.value)))
        return true;
      if (elemento.shadowRoot && noDocumento(elemento.shadowRoot)) return true;
      if (elemento.localName === "iframe" || elemento.localName === "frame") {
        const dentro = elemento.contentDocument;
        if (dentro && noDocumento(dentro)) return true;
      }
    }
    return false;
  };
  return noDocumento(document) ? "campo" : "limpo";
}`;
const PRAZO_PROCURA_MS = 2_000;

/** Whether a page shows, or its site keeps in the browser, a password entered earlier. */
export const procurarPassword = async (
  cdp: Pick<CDPSession, "send">,
  password: string,
): Promise<OndeFicou> => {
  const procurar = async () => {
    const { frameTree } = await cdp.send("Page.getFrameTree");
    const { executionContextId } = await cdp.send("Page.createIsolatedWorld", {
      frameId: frameTree.frame.id,
      worldName: "joca-cofre",
    });
    const { result } = await cdp.send("Runtime.callFunctionOn", {
      functionDeclaration: PROCURAR,
      executionContextId,
      arguments: [{ value: password }],
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.value === "campo" || result.value === "guardada") return result.value;
    if (result.value === "limpo") return null;
    throw new Error("The page did not say.");
  };
  let relogio: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      procurar(),
      new Promise<never>((_, reject) => {
        relogio = setTimeout(() => reject(new Error("The page took too long.")), PRAZO_PROCURA_MS);
      }),
    ]);
  } finally {
    clearTimeout(relogio);
  }
};
