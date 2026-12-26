// Onde fica a janela pequena: ao centro em baixo, ou onde a pessoa a largou. Cresce para cima.
import type { JocaOverlayView } from "@t3tools/contracts";

import type { Retangulo } from "../assistente/geometria.ts";

const LARGURA = 360;
export const ALTURA_DA_LINHA = 60;
/** Uma linha com legendas: título, o que se disse e ouviu, e os botões por baixo. */
const ALTURA_COM_LEGENDAS = 176;
const MARGEM = 24;

/** O meio da base da janela, que não muda quando entram ou saem linhas. */
export interface Base {
  readonly x: number;
  readonly y: number;
}

export const alturaDaLinha = (vista: JocaOverlayView): number =>
  vista.captions === undefined && vista.edit === undefined ? ALTURA_DA_LINHA : ALTURA_COM_LEGENDAS;

export function limites(input: {
  /** A soma das linhas. */
  readonly altura: number;
  readonly workArea: Retangulo;
  readonly base: Base | undefined;
}): Retangulo {
  const { workArea } = input;
  const height = Math.max(ALTURA_DA_LINHA, input.altura);
  const base = input.base ?? {
    x: workArea.x + workArea.width / 2,
    y: workArea.y + workArea.height - MARGEM,
  };
  const entre = (valor: number, minimo: number, maximo: number) =>
    Math.round(Math.max(minimo, Math.min(valor, maximo)));
  return {
    x: entre(base.x - LARGURA / 2, workArea.x, workArea.x + workArea.width - LARGURA),
    y: entre(base.y - height, workArea.y, workArea.y + workArea.height - height),
    width: LARGURA,
    height,
  };
}

export const baseDe = (bounds: Retangulo): Base => ({
  x: bounds.x + bounds.width / 2,
  y: bounds.y + bounds.height,
});
