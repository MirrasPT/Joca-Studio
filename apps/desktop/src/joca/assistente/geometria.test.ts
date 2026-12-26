import { describe, expect, it } from "vite-plus/test";

import {
  ancoraNumEcra,
  CONTEUDO_MAX,
  defaultAssistantAnchor,
  encostarOlho,
  escolherDisposicao,
  lerAncora,
  limitesDaJanela,
  MARGEM_SOMBRA,
  PRESENCA,
} from "./geometria.ts";

// Um ecrã 1920×1080 com a barra de tarefas (40) em baixo.
const workArea = { x: 0, y: 0, width: 1920, height: 1040 };
const conteudo = { width: 300, height: 200 };

describe("janela do JOCA: geometria", () => {
  it("puts the default eye in the bottom-right corner, 24 from the edges", () => {
    expect(defaultAssistantAnchor(workArea)).toEqual({ x: 1832, y: 952 });
    expect(defaultAssistantAnchor({ x: -1280, y: 200, width: 1280, height: 720 })).toEqual({
      x: -88,
      y: 832,
    });
  });

  it("keeps the whole eye inside the work area", () => {
    expect(encostarOlho({ x: 300, y: 200 }, workArea)).toEqual({ x: 300, y: 200 });
    expect(encostarOlho({ x: 5000, y: -80 }, workArea)).toEqual({ x: 1856, y: 0 });
    expect(encostarOlho({ x: -30, y: 2000 }, workArea)).toEqual({ x: 0, y: 976 });
    expect(encostarOlho({ x: 10.6, y: 20.4 }, workArea)).toEqual({ x: 11, y: 20 });
  });

  it.each([
    { quadrante: "top-left", olho: { x: 100, y: 100 }, lado: "direita", vertical: "baixo" },
    { quadrante: "top-right", olho: { x: 1700, y: 100 }, lado: "esquerda", vertical: "baixo" },
    { quadrante: "bottom-left", olho: { x: 100, y: 900 }, lado: "direita", vertical: "cima" },
    { quadrante: "bottom-right", olho: { x: 1700, y: 900 }, lado: "esquerda", vertical: "cima" },
  ])("opens the bubbles towards the room left by an eye in the $quadrante", (caso) => {
    expect(escolherDisposicao(caso.olho, workArea)).toEqual({
      lado: caso.lado,
      vertical: caso.vertical,
    });
  });

  it("picks the side with more room, not the half of the screen", () => {
    // Um ecrã à esquerda do principal: o olho a 300 da margem esquerda dele tem mais espaço à direita.
    const segundo = { x: -1280, y: 0, width: 1280, height: 1040 };
    expect(escolherDisposicao({ x: -980, y: 500 }, segundo).lado).toBe("direita");
    expect(escolherDisposicao({ x: -300, y: 500 }, segundo).lado).toBe("esquerda");
    // Espaço igual fica em baixo; um píxel a mais por cima já conta.
    expect(escolherDisposicao({ x: 0, y: 488 }, workArea).vertical).toBe("baixo");
    expect(escolherDisposicao({ x: 0, y: 489 }, workArea).vertical).toBe("cima");
  });

  it.each([
    { quadrante: "top-left", ancora: { x: 100, y: 100 }, x: 56, y: 56 },
    { quadrante: "top-right", ancora: { x: 1700, y: 100 }, x: 1420, y: 56 },
    { quadrante: "bottom-left", ancora: { x: 100, y: 900 }, x: 56, y: 720 },
    { quadrante: "bottom-right", ancora: { x: 1700, y: 900 }, x: 1420, y: 720 },
  ])("sizes the window to the content plus 44 and keeps the eye at the $quadrante", (caso) => {
    const { bounds, olho, disposicao } = limitesDaJanela({
      ancora: caso.ancora,
      conteudo,
      zoom: 1,
      workArea,
    });
    expect(bounds).toEqual({ x: caso.x, y: caso.y, width: 388, height: 288 });
    expect(olho).toEqual(caso.ancora);
    // O olho fica no canto do lado oposto aos balões, a 44 da borda da janela.
    const olhoX =
      disposicao.lado === "esquerda"
        ? bounds.x + bounds.width - MARGEM_SOMBRA - PRESENCA.width
        : bounds.x + MARGEM_SOMBRA;
    const olhoY =
      disposicao.vertical === "cima"
        ? bounds.y + bounds.height - MARGEM_SOMBRA - PRESENCA.height
        : bounds.y + MARGEM_SOMBRA;
    expect({ x: olhoX, y: olhoY }).toEqual(caso.ancora);
  });

  it("cuts content larger than the maximum and never goes below the eye", () => {
    const grande = limitesDaJanela({
      ancora: { x: 100, y: 100 },
      conteudo: { width: 1000, height: 1000 },
      zoom: 1,
      workArea,
    });
    expect(grande.bounds).toMatchObject({
      width: CONTEUDO_MAX.width + 88,
      height: CONTEUDO_MAX.height + 88,
    });
    const pequeno = limitesDaJanela({
      ancora: { x: 100, y: 100 },
      conteudo: { width: 10, height: -5 },
      zoom: 1,
      workArea,
    });
    expect(pequeno.bounds).toEqual({ x: 56, y: 56, width: 152, height: 152 });
  });

  it("multiplies the content by the zoom factor", () => {
    const { bounds } = limitesDaJanela({
      ancora: { x: 100, y: 100 },
      conteudo: { width: 200, height: 100 },
      zoom: 1.25,
      workArea,
    });
    expect(bounds).toEqual({ x: 56, y: 56, width: 338, height: 213 });
    // Um zoom que não serve conta como 1.
    expect(
      limitesDaJanela({ ancora: { x: 100, y: 100 }, conteudo, zoom: 0, workArea }).bounds,
    ).toMatchObject({ width: 388, height: 288 });
  });

  it("keeps a given layout instead of recalculating it (while dragging)", () => {
    const { bounds, disposicao } = limitesDaJanela({
      ancora: { x: 100, y: 100 },
      conteudo,
      zoom: 1,
      workArea,
      disposicao: { lado: "esquerda", vertical: "cima" },
    });
    expect(disposicao).toEqual({ lado: "esquerda", vertical: "cima" });
    expect(bounds).toEqual({ x: -180, y: -80, width: 388, height: 288 });
  });

  it("pulls an eye dragged off the screen back inside", () => {
    const { olho, disposicao } = limitesDaJanela({
      ancora: { x: 5000, y: 5000 },
      conteudo,
      zoom: 1,
      workArea,
    });
    expect(olho).toEqual({ x: 1856, y: 976 });
    expect(disposicao).toEqual({ lado: "esquerda", vertical: "cima" });
  });

  it("tells an anchor on a connected screen from one left on a screen that is gone", () => {
    const segundo = { x: 1920, y: 0, width: 1280, height: 984 };
    expect(ancoraNumEcra({ x: 2500, y: 300 }, [workArea, segundo])).toBe(true);
    expect(ancoraNumEcra({ x: 2500, y: 300 }, [workArea])).toBe(false);
    expect(ancoraNumEcra({ x: 1900, y: 1000 }, [workArea])).toBe(true);
    expect(ancoraNumEcra({ x: 1920, y: 1000 }, [workArea])).toBe(false);
    expect(ancoraNumEcra({ x: -63, y: 0 }, [workArea])).toBe(true);
    expect(ancoraNumEcra({ x: -64, y: 0 }, [workArea])).toBe(false);
  });

  it("reads a saved anchor and refuses anything else", () => {
    expect(lerAncora('{"x":120,"y":-40}')).toEqual({ x: 120, y: -40 });
    expect(lerAncora('{"x":10.6,"y":20.2,"extra":true}')).toEqual({ x: 11, y: 20 });
    expect(lerAncora('{"x":120,')).toBeNull();
    expect(lerAncora("")).toBeNull();
    expect(lerAncora("null")).toBeNull();
    expect(lerAncora('{"x":"120","y":40}')).toBeNull();
    expect(lerAncora('{"x":120}')).toBeNull();
    expect(lerAncora('{"x":1e999,"y":0}')).toBeNull();
  });
});
