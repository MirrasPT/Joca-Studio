import type { JocaCloseState, JocaNoticeToast, JocaNoticeToastAction } from "@t3tools/contracts";

/** Só na app de computador; na web e no telemóvel não há ícone nem janela para fechar. */
export interface PonteDosAvisos {
  readonly closeState: () => Promise<JocaCloseState>;
  readonly showNotice: (aviso: JocaNoticeToast) => Promise<boolean>;
  readonly closeNotices: (ids: ReadonlyArray<string>) => Promise<void>;
  readonly onNoticeAction: (ouvinte: (resposta: JocaNoticeToastAction) => void) => () => void;
  readonly onStopAll: (ouvinte: () => void) => () => void;
}

export function ponteDosAvisos(): PonteDosAvisos | undefined {
  if (typeof window === "undefined") return undefined;
  const ponte = (window as unknown as { jocaDesktop?: { avisos?: Partial<PonteDosAvisos> } })
    .jocaDesktop?.avisos;
  return typeof ponte?.closeState === "function" ? (ponte as PonteDosAvisos) : undefined;
}
