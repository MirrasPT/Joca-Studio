// JOCA: MEM — travão contra ciclos da ferramenta de memória: 3 falhas seguidas em 10 min abrem-no.
// Um sucesso ou 10 min sem falhas fecham-no. Puro.

const FALHAS_PARA_ABRIR = 3;
export const JANELA_MS = 10 * 60 * 1000;

export interface Travao {
  readonly falhas: number;
  readonly ultimaFalha: number | null;
}

export const TRAVAO_FECHADO: Travao = { falhas: 0, ultimaFalha: null };

const expirou = (travao: Travao, agora: number) =>
  travao.ultimaFalha === null || agora - travao.ultimaFalha >= JANELA_MS;

export const estaAberto = (travao: Travao, agora: number): boolean =>
  travao.falhas >= FALHAS_PARA_ABRIR && !expirou(travao, agora);

export const registarFalha = (travao: Travao, agora: number): Travao => ({
  falhas: expirou(travao, agora) ? 1 : travao.falhas + 1,
  ultimaFalha: agora,
});
