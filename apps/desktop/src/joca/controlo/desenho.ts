// O que o agente mostra no ecrã: que traços caem em cada monitor e onde, já nas coordenadas da
// janela que o cobre. Sem Electron, para se testar.
import type { JocaControlMark, JocaControlPoint, JocaControlRect } from "@t3tools/contracts";

export interface Desenho {
  /** O nome de quem desenha: acompanha o cursor e cada nota. */
  readonly nome: string;
  readonly cursor?: JocaControlPoint | undefined;
  readonly marks: ReadonlyArray<JocaControlMark>;
  /** A janela onde desenhou. */
  readonly bounds?: JocaControlRect | undefined;
}

export interface Monitor {
  readonly id: number;
  readonly bounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

export interface Traco {
  readonly kind: JocaControlMark["kind"] | "cursor";
  readonly pontos: ReadonlyArray<JocaControlPoint>;
  readonly nome: string;
  readonly texto?: string | undefined;
  /** A janela desenhada, para a etiqueta não sair dela. */
  readonly janela?: JocaControlRect | undefined;
}

/** Uma linha só, sem caracteres invisíveis que troquem a ordem ou escondam texto. */
const limpo = (texto: string, maximo: number) =>
  texto
    .replace(/[\s\p{Cc}\p{Cf}]+/gu, " ")
    .trim()
    .slice(0, maximo);

/**
 * `paraDip` traduz os píxeis do ecrã (o que o Cua Driver dá) para as unidades das janelas: com
 * monitores a 100 % e a 150 % lado a lado, a conta muda de um para o outro.
 */
export function porMonitor(
  desenhos: ReadonlyArray<Desenho>,
  monitores: ReadonlyArray<Monitor>,
  paraDip: (ponto: JocaControlPoint) => JocaControlPoint,
): ReadonlyMap<number, ReadonlyArray<Traco>> {
  const tracos: Array<Traco> = [];
  for (const { nome, marks, bounds } of desenhos) {
    let janela: JocaControlRect | undefined;
    if (bounds !== undefined) {
      const de = paraDip({ x: bounds.x, y: bounds.y });
      const ate = paraDip({ x: bounds.x + bounds.width, y: bounds.y + bounds.height });
      janela = { x: de.x, y: de.y, width: ate.x - de.x, height: ate.y - de.y };
    }
    for (const mark of marks) {
      const texto = limpo(mark.label ?? "", 120);
      tracos.push({
        kind: mark.kind,
        pontos: mark.points.map(paraDip),
        nome: limpo(nome, 40),
        ...(texto === "" ? {} : { texto }),
        ...(janela === undefined ? {} : { janela }),
      });
    }
  }
  // Os cursores por último, para ficarem por cima dos desenhos.
  for (const { nome, cursor } of desenhos) {
    if (cursor !== undefined) {
      tracos.push({ kind: "cursor", pontos: [paraDip(cursor)], nome: limpo(nome, 40) });
    }
  }
  const porId = new Map<number, ReadonlyArray<Traco>>();
  for (const { id, bounds } of monitores) {
    const daqui = tracos
      .filter(({ pontos }) => {
        const xs = pontos.map(({ x }) => x);
        const ys = pontos.map(({ y }) => y);
        return (
          Math.max(...xs) >= bounds.x &&
          Math.min(...xs) < bounds.x + bounds.width &&
          Math.max(...ys) >= bounds.y &&
          Math.min(...ys) < bounds.y + bounds.height
        );
      })
      .map((traco) => ({
        ...traco,
        pontos: traco.pontos.map(({ x, y }) => ({ x: x - bounds.x, y: y - bounds.y })),
        ...(traco.janela === undefined
          ? {}
          : {
              janela: {
                ...traco.janela,
                x: traco.janela.x - bounds.x,
                y: traco.janela.y - bounds.y,
              },
            }),
      }));
    if (daqui.length > 0) porId.set(id, daqui);
  }
  return porId;
}
