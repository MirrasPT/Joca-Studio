import type { JocaOverlaySession, JocaOverlayState } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { ALTURA_DA_LINHA, alturaDaLinha, limites } from "./geometria.ts";
import { criarSessoes } from "./sessoes.ts";

const sessao = (mudancas: Partial<JocaOverlaySession> = {}): JocaOverlaySession => ({
  sessionId: "a",
  revision: 1,
  owner: "live",
  modes: ["live"],
  target: null,
  paused: false,
  view: { title: "Live", buttons: [{ action: "stop", label: "Parar" }] },
  ...mudancas,
});

describe("sessões da janela pequena", () => {
  it("ignores an older change, also after the session ended", () => {
    const sessoes = criarSessoes(() => undefined);
    expect(sessoes.aplicar(sessao({ revision: 2 }), "pagina")).toBe("aplicada");
    expect(sessoes.aplicar(sessao({ revision: 1, paused: true }), "pagina")).toBe("antiga");
    expect(sessoes.lista()[0]?.paused).toBe(false);
    sessoes.aplicar(sessao({ revision: 3, modes: [] }), "pagina");
    expect(sessoes.aplicar(sessao({ revision: 2 }), "pagina")).toBe("antiga");
    expect(sessoes.lista()).toEqual([]);
  });

  it("keeps the other modes and the other sessions when one ends", () => {
    const sessoes = criarSessoes(() => undefined);
    sessoes.aplicar(sessao({ modes: ["live", "control"] }), "pagina");
    sessoes.aplicar(sessao({ sessionId: "b", owner: "voice", modes: ["voice"] }), "pagina");
    sessoes.aplicar(sessao({ revision: 2, modes: ["control"] }), "pagina");
    sessoes.acabar("b");
    expect(sessoes.lista().map(({ sessionId, modes }) => [sessionId, modes])).toEqual([
      ["a", ["control"]],
    ]);
  });

  it("only takes a button the session offers now", () => {
    const sessoes = criarSessoes(() => undefined);
    sessoes.aplicar(sessao(), "pagina");
    expect(sessoes.agir({ sessionId: "a", action: "stop" })).toMatchObject({ action: "stop" });
    expect(sessoes.agir({ sessionId: "a", action: "send" })).toBeUndefined();
    sessoes.acabar("a");
    expect(sessoes.agir({ sessionId: "a", action: "stop" })).toBeUndefined();
  });

  it("takes the typed text only after the rewriting began, and keeps the keyboard until it ends", () => {
    const sessoes = criarSessoes(() => undefined);
    const edit = {
      action: "correct",
      label: "Corrigir",
      save: "Enviar",
      cancel: "Cancelar",
      text: "a",
    };
    sessoes.aplicar(sessao({ view: { title: "Live", edit } }), "pagina");
    expect(sessoes.agir({ sessionId: "a", action: "correct", text: "b" })).toBeUndefined();
    expect(sessoes.aEscrever()).toBe(false);

    sessoes.agir({ sessionId: "a", action: "correct:start" });
    // The session changes while the person types, and no longer offers the rewriting.
    sessoes.aplicar(sessao({ revision: 2, view: { title: "Live" } }), "pagina");
    expect(sessoes.aEscrever()).toBe(true);
    expect(sessoes.agir({ sessionId: "a", action: "correct", text: "b" })).toMatchObject({
      action: "correct",
      text: "b",
    });
    expect(sessoes.aEscrever()).toBe(false);
    expect(sessoes.agir({ sessionId: "a", action: "correct", text: "c" })).toBeUndefined();
  });

  it("never lets the page take a line the app opened", () => {
    const sessoes = criarSessoes(() => undefined);
    sessoes.aplicar(sessao({ sessionId: "c", owner: "control" }), "principal");
    expect(sessoes.aplicar(sessao({ sessionId: "c", revision: 9 }), "pagina")).toBe("antiga");
    sessoes.acabarDe("pagina");
    expect(sessoes.lista().map(({ owner }) => owner)).toEqual(["control"]);
    sessoes.acabar("c");
    expect(sessoes.aplicar(sessao({ sessionId: "c", revision: 10 }), "pagina")).toBe("antiga");
  });

  it("lets go of a rewrite whose form was lost, and says so to who was rewriting", () => {
    const sessoes = criarSessoes(() => undefined);
    const edit = {
      action: "correct",
      label: "Corrigir",
      save: "Enviar",
      cancel: "Cancelar",
      text: "a",
    };
    sessoes.aplicar(sessao({ view: { title: "Live", edit } }), "pagina");
    sessoes.agir({ sessionId: "a", action: "correct:start" });
    expect(sessoes.largarEscrita()).toMatchObject([{ sessionId: "a", action: "correct:cancel" }]);
    expect(sessoes.aEscrever()).toBe(false);
    expect(sessoes.largarEscrita()).toEqual([]);
  });

  it("ends the page's sessions when it reloads and keeps the app's own", () => {
    const estados: JocaOverlayState[] = [];
    const sessoes = criarSessoes((estado) => estados.push(estado));
    sessoes.aplicar(sessao(), "pagina");
    sessoes.aplicar(sessao({ sessionId: "b", owner: "control" }), "principal");
    expect(sessoes.temDaPagina()).toBe(true);
    sessoes.acabarDe("pagina");
    // The app's own line does not keep the page awake.
    expect(sessoes.temDaPagina()).toBe(false);
    expect(sessoes.lista().map(({ sessionId }) => sessionId)).toEqual(["b"]);
    expect(estados.at(-1)).toMatchObject({ sessionId: "a", modes: [] });
  });
});

it("grows upwards from where it was dropped and stays on the screen", () => {
  const workArea = { x: 0, y: 0, width: 1920, height: 1040 };
  const base = { x: 400, y: 900 };
  const uma = limites({ altura: ALTURA_DA_LINHA, workArea, base });
  const comLegendas = alturaDaLinha({ title: "Live", captions: [] });
  expect(comLegendas).toBeGreaterThan(alturaDaLinha({ title: "Live" }));
  const duas = limites({ altura: ALTURA_DA_LINHA + comLegendas, workArea, base });
  expect(uma.y + uma.height).toBe(duas.y + duas.height);
  // The screen it was left on is gone.
  const fora = limites({ altura: comLegendas, workArea, base: { x: 5000, y: 5000 } });
  expect(fora.x + fora.width).toBe(1920);
  expect(fora.y + fora.height).toBe(1040);
});
