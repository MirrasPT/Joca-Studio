// Joca Studio — JOCA-OLHO: a janela transparente deixa passar o rato fora do que se vê (puro). O processo
// principal só muda o `setIgnoreMouseEvents` quando o renderer lho pede, e o renderer só pede na mudança.

export interface Regiao {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function dentroDeAlguma(
  ponto: { readonly x: number; readonly y: number },
  regioes: ReadonlyArray<Regiao>,
): boolean {
  return regioes.some(
    (regiao) =>
      ponto.x >= regiao.x &&
      ponto.x <= regiao.x + regiao.width &&
      ponto.y >= regiao.y &&
      ponto.y <= regiao.y + regiao.height,
  );
}

/** Nunca uma janela invisível a tapar: atravessa sempre que o rato não está sobre algo visível. */
export function deveAtravessar(input: {
  readonly dentro: boolean;
  readonly aArrastar: boolean;
  readonly menuAberto: boolean;
  readonly ratoNaJanela: boolean;
}): boolean {
  if (input.aArrastar || input.menuAberto) return false;
  if (!input.ratoNaJanela) return true;
  return !input.dentro;
}

export function mudouAtravessar(anterior: boolean | null, agora: boolean): boolean {
  return anterior !== agora;
}
