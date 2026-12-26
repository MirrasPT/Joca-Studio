// Para onde vai uma janela: o lugar pedido na área livre de um monitor, sempre com a barra de
// título ao alcance da pessoa. Tudo nas coordenadas do Cua Driver, que são as do Windows em píxeis.
import type { ComputerWindowSlot, JocaControlMonitor } from "@t3tools/contracts";

import type { Retangulo } from "./posicoes.ts";

/** Esquerda, cima, largura e altura, em frações da área livre. */
const LUGARES: Readonly<Record<ComputerWindowSlot, readonly [number, number, number, number]>> = {
  full: [0, 0, 1, 1],
  left: [0, 0, 1 / 2, 1],
  right: [1 / 2, 0, 1 / 2, 1],
  top: [0, 0, 1, 1 / 2],
  bottom: [0, 1 / 2, 1, 1 / 2],
  "top-left": [0, 0, 1 / 2, 1 / 2],
  "top-right": [1 / 2, 0, 1 / 2, 1 / 2],
  "bottom-left": [0, 1 / 2, 1 / 2, 1 / 2],
  "bottom-right": [1 / 2, 1 / 2, 1 / 2, 1 / 2],
  "left-third": [0, 0, 1 / 3, 1],
  "middle-third": [1 / 3, 0, 1 / 3, 1],
  "right-third": [2 / 3, 0, 1 / 3, 1],
  "left-two-thirds": [0, 0, 2 / 3, 1],
  "right-two-thirds": [1 / 3, 0, 2 / 3, 1],
};

export const noLugar = (slot: ComputerWindowSlot, area: Retangulo): Retangulo => {
  const [esquerda, cima, largura, altura] = LUGARES[slot];
  // Cada borda arredonda por si, para duas metades encostarem sem folga nem sobreposição.
  const x = Math.round(area.x + area.width * esquerda);
  const y = Math.round(area.y + area.height * cima);
  return {
    x,
    y,
    width: Math.round(area.x + area.width * (esquerda + largura)) - x,
    height: Math.round(area.y + area.height * (cima + altura)) - y,
  };
};

/** O principal primeiro, para o número de cada um não mudar de uma chamada para a outra. */
export const porOrdem = (
  monitores: ReadonlyArray<JocaControlMonitor>,
): ReadonlyArray<JocaControlMonitor> =>
  monitores.toSorted((a, b) => Number(b.primary) - Number(a.primary) || a.x - b.x || a.y - b.y);

const sobreposto = (a: Retangulo, b: Retangulo) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

const afastamento = (a: Retangulo, b: Retangulo) =>
  Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2);

/** O monitor onde está a maior parte da janela; fora de todos, o mais perto. */
export const monitorDe = <M extends Retangulo>(
  janela: Retangulo,
  monitores: ReadonlyArray<M>,
): M | undefined =>
  monitores.toSorted(
    (a, b) =>
      sobreposto(janela, b) - sobreposto(janela, a) ||
      afastamento(janela, a) - afastamento(janela, b),
  )[0];

/** Medidas a 100 %: a escala do monitor aumenta-as. */
const BARRA = 32;
/** À esquerda do ecrã sobra o lado dos botões: tem de chegar para haver barra onde pegar. */
const A_VISTA_A_ESQUERDA = 200;
const A_VISTA_A_DIREITA = 100;

const entre = (valor: number, minimo: number, maximo: number) =>
  Math.round(Math.min(Math.max(valor, minimo), maximo));

/** A moldura pedida, puxada para onde a pessoa ainda consegue pegar na barra de título. */
export const aoAlcance = (
  moldura: Retangulo,
  monitores: ReadonlyArray<JocaControlMonitor>,
): Retangulo => {
  const barra = { ...moldura, height: Math.min(moldura.height, BARRA) };
  const monitor = monitorDe(barra, monitores);
  if (monitor === undefined) return moldura;
  const { x, y, width, height, scale } = monitor;
  const largura = entre(moldura.width, A_VISTA_A_ESQUERDA * scale, width);
  return {
    x: entre(
      moldura.x,
      x - largura + A_VISTA_A_ESQUERDA * scale,
      x + width - A_VISTA_A_DIREITA * scale,
    ),
    y: entre(moldura.y, y, y + height - BARRA * scale),
    width: largura,
    height: entre(moldura.height, BARRA * scale, height),
  };
};
