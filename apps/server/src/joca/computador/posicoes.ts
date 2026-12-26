// Onde no ecrã fica o que o agente vê, para o cursor e os desenhos caírem no sítio certo. O Cua
// Driver fala em píxeis do ecrã nas janelas e nos elementos, e em píxeis da captura no `x, y`.
import type { JocaControlMarkKind, JocaControlPoint } from "@t3tools/contracts";

export interface Retangulo {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** O tamanho de uma captura de janela: o que o agente viu e o que a janela tinha a sério. */
interface Captura {
  readonly width: number;
  readonly originalWidth: number;
  readonly originalHeight: number;
}

const centro = ({ x, y, width, height }: Retangulo): JocaControlPoint => ({
  x: Math.round(x + width / 2),
  y: Math.round(y + height / 2),
});

const numero = (valor: unknown): valor is number => typeof valor === "number";
/** Folga para um círculo ou uma caixa não taparem o que rodeiam. */
const FOLGA = 4;
/** De onde parte a seta que só disse para onde vai. */
const SETA = 80;

const dentro = (janela: Retangulo, { x, y }: JocaControlPoint) =>
  x >= janela.x && y >= janela.y && x <= janela.x + janela.width && y <= janela.y + janela.height;
/** O que a própria app calcula encosta à borda em vez de sair dela. */
const preso = (janela: Retangulo, { x, y }: JocaControlPoint): JocaControlPoint => ({
  x: Math.min(Math.max(x, janela.x), janela.x + janela.width),
  y: Math.min(Math.max(y, janela.y), janela.y + janela.height),
});

export function criarPosicoes() {
  const capturas = new Map<number, Captura>();
  /** Por janela, o retângulo de cada linha `[N]` da última leitura. */
  const elementos = new Map<number, Map<number, Retangulo>>();

  /** Do `x, y` da captura para o ecrã. A captura é a janela sem a sua borda, ao centro. */
  const daCaptura = (
    windowId: number,
    janela: Retangulo,
    { x, y }: JocaControlPoint,
  ): JocaControlPoint => {
    const captura = capturas.get(windowId);
    if (captura === undefined) {
      return { x: Math.round(janela.x + x), y: Math.round(janela.y + y) };
    }
    const escala = captura.originalWidth / captura.width;
    return {
      x: Math.round(janela.x + (janela.width - captura.originalWidth) / 2 + x * escala),
      y: Math.round(janela.y + (janela.height - captura.originalHeight) / 2 + y * escala),
    };
  };

  const elemento = (windowId: number, token: unknown): Retangulo | undefined =>
    typeof token === "string"
      ? elementos.get(windowId)?.get(Number(token.split(":")[1]))
      : undefined;

  return {
    daCaptura,
    elemento,
    /** A janela mudou de sítio ou de tamanho: o que se leu dela já não diz onde está nada. */
    mudou: (windowId: number): void => {
      capturas.delete(windowId);
      elementos.delete(windowId);
    },
    /**
     * Os pontos no ecrã de um desenho: do elemento que o agente leu, ou do `x, y` da captura.
     * `undefined` quando falta o que o desenho precisa ou quando cairia fora da janela: a
     * autorização é para aquele programa, não para o que está ao lado.
     */
    daMarca: (
      windowId: number,
      janela: Retangulo,
      marca: {
        readonly kind: JocaControlMarkKind;
        readonly element_token?: string | undefined;
        readonly points?: ReadonlyArray<JocaControlPoint> | undefined;
      },
    ): ReadonlyArray<JocaControlPoint> | undefined => {
      const lido = elemento(windowId, marca.element_token);
      if (marca.element_token !== undefined && lido === undefined) return undefined;
      // Um elemento que rolou para fora da janela já não está à vista nela.
      if (lido !== undefined && !dentro(janela, centro(lido))) return undefined;
      const pontos = (marca.points ?? []).map((ponto) => daCaptura(windowId, janela, ponto));
      if (!pontos.every((ponto) => dentro(janela, ponto))) return undefined;
      const [primeiro, segundo] = pontos;
      if (marca.kind === "note") {
        if (primeiro !== undefined) return [primeiro];
        return lido === undefined ? undefined : [preso(janela, { x: lido.x, y: lido.y })];
      }
      if (segundo !== undefined) return [primeiro!, segundo];
      if (lido === undefined) return undefined;
      if (marca.kind === "arrow") {
        const alvo = centro(lido);
        return [primeiro ?? preso(janela, { x: alvo.x - SETA, y: alvo.y - SETA }), alvo];
      }
      return [
        preso(janela, { x: lido.x - FOLGA, y: lido.y - FOLGA }),
        preso(janela, { x: lido.x + lido.width + FOLGA, y: lido.y + lido.height + FOLGA }),
      ];
    },
    /** A resposta de `get_window_state` com imagem. */
    capturou: (windowId: number, resposta: Record<string, unknown>): void => {
      const { screenshot_width: width, screenshot_height: height } = resposta;
      if (!numero(width) || !numero(height) || width <= 0) return;
      const original = (chave: string, outro: number) =>
        numero(resposta[chave]) ? resposta[chave] : outro;
      capturas.set(windowId, {
        width,
        originalWidth: original("screenshot_original_width", width),
        originalHeight: original("screenshot_original_height", height),
      });
    },
    /** A resposta de `get_window_state` com elementos; `parcial` quando só traz alguns. */
    leu: (windowId: number, resposta: Record<string, unknown>, parcial: boolean): void => {
      const linhas = Array.isArray(resposta.elements) ? resposta.elements : [];
      const conhecidas =
        parcial || typeof resposta.tree_diff === "string"
          ? (elementos.get(windowId) ?? new Map<number, Retangulo>())
          : new Map<number, Retangulo>();
      for (const linha of linhas as ReadonlyArray<{
        readonly element_index?: unknown;
        readonly frame?: { x?: unknown; y?: unknown; w?: unknown; h?: unknown };
      }>) {
        const { x, y, w, h } = linha.frame ?? {};
        if (!numero(linha.element_index) || !numero(x) || !numero(y)) continue;
        if (!numero(w) || !numero(h)) continue;
        conhecidas.set(linha.element_index, { x, y, width: w, height: h });
      }
      elementos.set(windowId, conhecidas);
    },
    /** Onde um passo cai: o elemento, o `x, y`, ou o meio da janela. */
    doPasso: (
      windowId: number,
      janela: Retangulo,
      args: Record<string, unknown>,
    ): JocaControlPoint => {
      const lido = elemento(windowId, args.element_token);
      if (lido !== undefined) return centro(lido);
      const x = args.x ?? args.from_x;
      const y = args.y ?? args.from_y;
      return numero(x) && numero(y) ? daCaptura(windowId, janela, { x, y }) : centro(janela);
    },
  };
}

export type Posicoes = ReturnType<typeof criarPosicoes>;
