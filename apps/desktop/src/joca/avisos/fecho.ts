// O que acontece ao fechar a janela. O `close` do Electron é síncrono, por isso a escolha da pessoa
// e a prontidão do ícone vivem aqui em memória: quem grava as definições escreve, a janela lê.
import type { JocaCloseAction } from "@t3tools/contracts";

let acao: JocaCloseAction = "background";
let iconePronto: () => boolean = () => false;

export const lerAcaoDeFecho = (): JocaCloseAction => acao;
export const definirAcaoDeFecho = (nova: JocaCloseAction): void => {
  acao = nova;
};

export const temIcone = (): boolean => iconePronto();
export const registarIcone = (ler: () => boolean): void => {
  iconePronto = ler;
};
