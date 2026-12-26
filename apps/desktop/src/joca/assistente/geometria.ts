// Joca Studio — ASSIST, JOCA-OLHO: onde fica a janela do JOCA. Tudo em DIP e sem Electron, para se testar.
// A janela é transparente e do tamanho do conteúdo (olho + balões) mais a margem da sombra. A âncora
// é o canto superior esquerdo do olho; é o que se guarda entre arranques.
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** O olho com o halo (`b-olho-e-baloes.html`, `.presenca`). */
export const PRESENCA = { width: 64, height: 64 } as const;
/** A sombra dos balões, `0 12px 32px`: 12 + 32. */
export const MARGEM_SOMBRA = 44;
/** 64 do olho + 10 de intervalo + 300 dos balões; a altura cabe 3 balões e a linha. */
export const CONTEUDO_MAX = { width: 374, height: 560 } as const;
const MARGEM_DO_ECRA = 24;

export interface Ponto {
  readonly x: number;
  readonly y: number;
}

export interface Tamanho {
  readonly width: number;
  readonly height: number;
}

export interface Retangulo extends Ponto, Tamanho {}

/** Para que lado abrem os balões em relação ao olho. */
export type Lado = "esquerda" | "direita";
export type Vertical = "cima" | "baixo";

export interface Disposicao {
  readonly lado: Lado;
  readonly vertical: Vertical;
}

/** Canto inferior direito da área de trabalho, com o olho a `MARGEM_DO_ECRA` das margens. */
export function defaultAssistantAnchor(workArea: Retangulo): Ponto {
  return {
    x: workArea.x + workArea.width - PRESENCA.width - MARGEM_DO_ECRA,
    y: workArea.y + workArea.height - PRESENCA.height - MARGEM_DO_ECRA,
  };
}

/** O olho inteiro dentro da área; numa área mais pequena do que ele ganha o canto superior esquerdo. */
export function encostarOlho(ancora: Ponto, workArea: Retangulo): Ponto {
  const x = Math.round(ancora.x);
  const y = Math.round(ancora.y);
  return {
    x: Math.max(workArea.x, Math.min(x, workArea.x + workArea.width - PRESENCA.width)),
    y: Math.max(workArea.y, Math.min(y, workArea.y + workArea.height - PRESENCA.height)),
  };
}

/** Balões para o lado com mais espaço; em cima só se houver mais espaço por cima do que por baixo. */
export function escolherDisposicao(olho: Ponto, workArea: Retangulo): Disposicao {
  const esquerda = olho.x - workArea.x;
  const direita = workArea.x + workArea.width - (olho.x + PRESENCA.width);
  const cima = olho.y - workArea.y;
  const baixo = workArea.y + workArea.height - (olho.y + PRESENCA.height);
  return {
    lado: esquerda >= direita ? "esquerda" : "direita",
    vertical: cima > baixo ? "cima" : "baixo",
  };
}

const medida = (valor: number, zoom: number, minimo: number, maximo: number): number =>
  Math.min(maximo, Math.max(minimo, Math.ceil(Number.isFinite(valor) ? valor * zoom : minimo)));

/**
 * O retângulo da janela: o conteúdo (× `zoom`, até `CONTEUDO_MAX`, nunca menor do que o olho) mais
 * `MARGEM_SOMBRA` dos quatro lados, posto de modo que o olho fique no canto oposto aos balões.
 * Com `disposicao` (durante o arrasto) não a recalcula, para os balões não saltarem de lado.
 */
export function limitesDaJanela(input: {
  readonly ancora: Ponto;
  readonly conteudo: Tamanho;
  readonly zoom: number;
  readonly workArea: Retangulo;
  readonly disposicao?: Disposicao;
}): { readonly bounds: Retangulo; readonly olho: Ponto; readonly disposicao: Disposicao } {
  const zoom = Number.isFinite(input.zoom) && input.zoom > 0 ? input.zoom : 1;
  const width = medida(input.conteudo.width, zoom, PRESENCA.width, CONTEUDO_MAX.width);
  const height = medida(input.conteudo.height, zoom, PRESENCA.height, CONTEUDO_MAX.height);
  const olho = encostarOlho(input.ancora, input.workArea);
  const disposicao = input.disposicao ?? escolherDisposicao(olho, input.workArea);
  const conteudoX = disposicao.lado === "esquerda" ? olho.x - (width - PRESENCA.width) : olho.x;
  const conteudoY = disposicao.vertical === "cima" ? olho.y - (height - PRESENCA.height) : olho.y;
  return {
    bounds: {
      x: conteudoX - MARGEM_SOMBRA,
      y: conteudoY - MARGEM_SOMBRA,
      width: width + 2 * MARGEM_SOMBRA,
      height: height + 2 * MARGEM_SOMBRA,
    },
    olho,
    disposicao,
  };
}

/** O olho nessa âncora toca em algum ecrã? Uma âncora de um ecrã desligado não toca. */
export function ancoraNumEcra(anchor: Ponto, workAreas: ReadonlyArray<Retangulo>): boolean {
  return workAreas.some(
    (area) =>
      anchor.x < area.x + area.width &&
      anchor.x + PRESENCA.width > area.x &&
      anchor.y < area.y + area.height &&
      anchor.y + PRESENCA.height > area.y,
  );
}

export const AncoraJson = Schema.fromJsonString(
  Schema.Struct({ x: Schema.Finite, y: Schema.Finite }),
);
const decodeAncora = Schema.decodeUnknownOption(AncoraJson);

/** Lê o conteúdo de `joca-assistente-janela.json`; `null` quando não é uma âncora. */
export function lerAncora(raw: string): Ponto | null {
  return Option.match(decodeAncora(raw), {
    onNone: () => null,
    onSome: ({ x, y }) => ({ x: Math.round(x), y: Math.round(y) }),
  });
}
