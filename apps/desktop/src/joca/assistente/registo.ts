// Joca Studio — ASSIST: quem é a janela do JOCA e como a bandeja a alterna. Sem imports de valor:
// `DesktopIpc.ts` e `windowsTray.ts` leem daqui e `janela.ts` escreve, sem ciclos entre os três.
interface AssistantWebContents {
  readonly id: number;
  readonly mainFrame: unknown;
  isDestroyed(): boolean;
}

let assistente: AssistantWebContents | undefined;
let alternar: (() => void) | undefined;

export function setAssistantWebContents(wc: AssistantWebContents | undefined): void {
  assistente = wc;
}

/** A mesma regra da janela principal: o `webContents` registado e só o frame de topo dele. */
export function isAssistantSender(event: {
  readonly sender: { readonly id: number };
  readonly senderFrame?: unknown;
}): boolean {
  return (
    assistente !== undefined &&
    !assistente.isDestroyed() &&
    assistente.id === event.sender.id &&
    assistente.mainFrame === event.senderFrame
  );
}

export function setAssistantToggle(fn: (() => void) | undefined): void {
  alternar = fn;
}

export function toggleAssistantWindow(): void {
  alternar?.();
}
