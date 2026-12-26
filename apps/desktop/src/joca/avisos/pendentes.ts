// Answers given on a notice, and «Stop everything», while no page could take them: the page asks for
// them as soon as it listens, so nothing is lost to a window that is closed or still loading.
import type { JocaNoticeToastAction } from "@t3tools/contracts";

const respostas: Array<JocaNoticeToastAction> = [];
let parar = false;

export const guardarResposta = (resposta: JocaNoticeToastAction): void => {
  respostas.push(resposta);
};
export const levarRespostas = (): ReadonlyArray<JocaNoticeToastAction> => respostas.splice(0);

export const pedirParagem = (): void => {
  parar = true;
};
export const levarParagem = (): boolean => {
  const pedida = parar;
  parar = false;
  return pedida;
};
