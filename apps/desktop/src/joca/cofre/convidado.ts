// Joca Studio — U3: o cofre dentro da página (preload do convidado, só no frame principal: a
// `<webview>` tem `nodeIntegrationInSubFrames=false`). Avisa o principal quando um formulário com
// palavra-passe é submetido ou um campo de login ganha foco, e escreve um login quando o principal
// o manda. Nada aqui guarda, regista ou mostra a palavra-passe; a origem decide-a o principal.
import { ipcRenderer } from "electron";

import {
  JOCA_COFRE_FOCO_CHANNEL,
  JOCA_COFRE_PREENCHER_CHANNEL,
  JOCA_COFRE_PREENCHIDO_CHANNEL,
  JOCA_COFRE_SUBMETIDO_CHANNEL,
} from "./cofreChannel.ts";

// As páginas correm noutro mundo JS (contextIsolation): o setter nativo deste mundo muda o
// DOM partilhado e o evento `input` faz os frameworks (React) verem a mudança.
const valorNativo = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!;

const TIPOS_UTILIZADOR = new Set(["text", "email", "tel"]);
// Logins «primeiro o email» (Google, Microsoft, Authentik): o campo vem sozinho, sem palavra-passe.
const PARECE_UTILIZADOR = /user|email|login|identifier|conta|utilizador/i;
// A barra de sugestão caduca em 30 s; um foco ou clique no mesmo campo depois disso volta a pedi-la.
const INTERVALO_AVISO_MS = 30_000;

const visivel = (input: HTMLInputElement) => !input.disabled && input.getClientRects().length > 0;

const passwords = (raiz: ParentNode) =>
  [...raiz.querySelectorAll<HTMLInputElement>('input[type="password"]')].filter(visivel);

/** O campo de utilizador de um campo de palavra-passe: o último texto/email antes dele, no mesmo formulário. */
const campoUtilizador = (password: HTMLInputElement): HTMLInputElement | undefined => {
  const raiz: ParentNode = password.form ?? password.ownerDocument;
  const antes = [...raiz.querySelectorAll<HTMLInputElement>("input")].filter(
    (input) =>
      TIPOS_UTILIZADOR.has(input.type) &&
      visivel(input) &&
      Boolean(input.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING),
  );
  return (
    antes.findLast((input) => /\busername\b|\bemail\b/.test(input.autocomplete)) ?? antes.at(-1)
  );
};

/** O campo de utilizador sozinho de um login «primeiro o email». */
const utilizadorSozinho = (input: HTMLInputElement): boolean =>
  TIPOS_UTILIZADOR.has(input.type) &&
  visivel(input) &&
  (/\busername\b|\bemail\b/.test(input.autocomplete) ||
    input.type === "email" ||
    PARECE_UTILIZADOR.test(`${input.name} ${input.id}`));

/** Utilizador e palavra-passe preenchidos num formulário (ou no documento, sem formulário). */
export const lerCredencial = (
  raiz: ParentNode,
): { readonly username: string; readonly password: string } | undefined => {
  const cheios = passwords(raiz).filter((input) => valorNativo.get!.call(input) !== "");
  // Num formulário de mudança, a nova é a que vale guardar.
  const password = cheios.find((input) => input.autocomplete === "new-password") ?? cheios[0];
  if (!password) return undefined;
  const utilizador = campoUtilizador(password);
  return {
    username: utilizador ? String(valorNativo.get!.call(utilizador)).trim() : "",
    password: String(valorNativo.get!.call(password)),
  };
};

const avisarSubmissao = (raiz: ParentNode) => {
  const credencial = lerCredencial(raiz);
  if (credencial) ipcRenderer.send(JOCA_COFRE_SUBMETIDO_CHANNEL, credencial);
};

const escrever = (input: HTMLInputElement, valor: string) => {
  input.focus();
  valorNativo.set!.call(input, valor);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
};

/** Escreve o login no formulário certo; recusa se a página já não é a origem pedida. */
export const preencherPagina = (pedido: {
  readonly origin: string;
  readonly username: string;
  readonly password: string;
}): boolean => {
  if (location.origin !== pedido.origin) return false;
  const focado = document.activeElement instanceof HTMLInputElement ? document.activeElement : null;
  const daRaiz = focado?.form ? passwords(focado.form) : [];
  const candidatos = daRaiz.length > 0 ? daRaiz : passwords(document);
  const password =
    (focado?.type === "password" && candidatos.includes(focado) ? focado : undefined) ??
    candidatos.find((input) => input.autocomplete !== "new-password") ??
    candidatos[0];
  if (!password) {
    // Passo «primeiro o email»: escreve só o utilizador; a palavra-passe vem no ecrã seguinte.
    if (!focado || !utilizadorSozinho(focado) || pedido.username === "") return false;
    escrever(focado, pedido.username);
    return true;
  }
  const utilizador = campoUtilizador(password);
  if (utilizador && pedido.username !== "") escrever(utilizador, pedido.username);
  escrever(password, pedido.password);
  return true;
};

const loginComFoco = (alvo: EventTarget | null): boolean => {
  if (!(alvo instanceof HTMLInputElement)) return false;
  if (alvo.type === "password") return true;
  const raiz: ParentNode = alvo.form ?? alvo.ownerDocument;
  const password = passwords(raiz)[0];
  if (password !== undefined) return campoUtilizador(password) === alvo;
  return utilizadorSozinho(alvo);
};

export const instalarCofreConvidado = (): void => {
  if (window !== window.top) return;
  const avisados = new WeakMap<EventTarget, number>();
  const avisar = (alvo: EventTarget | null) => {
    if (!alvo || !loginComFoco(alvo)) return;
    // oxlint-disable-next-line effecttsgo/global-date -- preload da página, fora do runtime do Effect.
    const agora = Date.now();
    if (agora - (avisados.get(alvo) ?? -Infinity) < INTERVALO_AVISO_MS) return;
    avisados.set(alvo, agora);
    ipcRenderer.send(JOCA_COFRE_FOCO_CHANNEL);
  };
  window.addEventListener(
    "submit",
    (event) => {
      if (event.target instanceof HTMLFormElement) avisarSubmissao(event.target);
    },
    true,
  );
  // Muitos logins não submetem o formulário: Enter num campo ou clique num botão.
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
      if (event.target.form === null) avisarSubmissao(event.target.ownerDocument);
    },
    true,
  );
  window.addEventListener(
    "click",
    (event) => {
      const botao =
        event.target instanceof Element
          ? event.target.closest('button, input[type="submit"], [role="button"]')
          : null;
      if (!botao) return;
      const form = botao.closest("form");
      // Com formulário, o evento «submit» chega na mesma (exceto botões type=button).
      if (form && (botao as HTMLButtonElement).type === "submit") return;
      avisarSubmissao(form ?? document);
    },
    true,
  );
  window.addEventListener("focusin", (event) => avisar(event.target), true);
  // O Chromium não dispara foco numa página sem foco, e clicar num campo que já tem foco não gera
  // `focusin`: o clique e a página a ganhar foco também contam.
  window.addEventListener("pointerdown", (event) => avisar(event.target), true);
  window.addEventListener("focus", () => avisar(document.activeElement));
  ipcRenderer.on(JOCA_COFRE_PREENCHER_CHANNEL, (_event, pedido: unknown) => {
    if (typeof pedido !== "object" || pedido === null) return;
    const { pedido: id, origin, username, password } = pedido as Record<string, unknown>;
    if (typeof origin !== "string" || typeof username !== "string" || typeof password !== "string")
      return;
    let ok = false;
    try {
      ok = preencherPagina({ origin, username, password });
    } catch {
      ok = false;
    }
    ipcRenderer.send(JOCA_COFRE_PREENCHIDO_CHANNEL, { pedido: id, ok });
  });
};
