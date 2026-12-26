/** O que só a app de computador sabe fazer com o controlo do computador. */
export interface PonteDoControlo {
  readonly shortcutChanged: () => Promise<unknown>;
  /** O que a conversa por voz ouviu; são as únicas três coisas que a voz pode pedir. */
  readonly voice: (heard: "stop" | "hold" | "release") => Promise<unknown>;
  /** O botão «Falar» da janela pequena, com o chat que está a usar o computador. */
  readonly onTalk: (listener: (threadId: unknown) => void) => () => void;
}

export function ponteDoControlo(): PonteDoControlo | undefined {
  if (typeof window === "undefined") return undefined;
  const ponte = (window as unknown as { jocaDesktop?: { controlo?: Partial<PonteDoControlo> } })
    .jocaDesktop?.controlo;
  return typeof ponte?.shortcutChanged === "function" ? (ponte as PonteDoControlo) : undefined;
}
