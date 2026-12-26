import { describe, expect, it } from "vite-plus/test";

import {
  JS_PAUSAR_ELEMENTOS,
  JS_RETOMAR_ELEMENTOS,
  JXA_PAUSAR,
  JXA_RETOMAR,
  lerResultadoMac,
  PS_PAUSAR_E_ESPERAR,
} from "./scripts.ts";

const elemento = (paused: boolean, ended = false, marcado = false) => {
  const atributos = new Set<string>(marcado ? ["data-joca-pausou"] : []);
  const e = {
    paused,
    ended,
    plays: 0,
    pauses: 0,
    atributos,
    setAttribute: (nome: string) => atributos.add(nome),
    removeAttribute: (nome: string) => atributos.delete(nome),
    pause: () => {
      e.paused = true;
      e.pauses++;
    },
    play: () => {
      e.paused = false;
      e.plays++;
      return Promise.resolve();
    },
  };
  return e;
};

const documento = (elementos: ReadonlyArray<ReturnType<typeof elemento>>) => ({
  querySelectorAll: (seletor: string) => {
    if (seletor === "audio,video") return [...elementos];
    if (seletor === "[data-joca-pausou]")
      return elementos.filter((e) => e.atributos.has("data-joca-pausou"));
    throw new Error(`seletor inesperado: ${seletor}`);
  },
});

const correr = (js: string, doc: unknown): unknown => new Function("document", `return ${js}`)(doc);

describe("JS das páginas", () => {
  it("pausa só o que tocava, limpa marcas antigas e retoma só o que marcou", () => {
    const aTocar = elemento(false);
    const emPausa = elemento(true);
    const acabado = elemento(true, true);
    const marcaAntiga = elemento(true, false, true);
    const doc = documento([aTocar, emPausa, acabado, marcaAntiga]);

    expect(correr(JS_PAUSAR_ELEMENTOS, doc)).toBe(1);
    expect(aTocar.paused).toBe(true);
    expect(aTocar.atributos.has("data-joca-pausou")).toBe(true);
    expect(marcaAntiga.atributos.size).toBe(0);
    expect(emPausa.pauses + acabado.pauses + marcaAntiga.pauses).toBe(0);

    expect(correr(JS_RETOMAR_ELEMENTOS, doc)).toBe(1);
    expect(aTocar.plays).toBe(1);
    expect(aTocar.atributos.size).toBe(0);
    expect(emPausa.plays + acabado.plays + marcaAntiga.plays).toBe(0);
    expect(correr(JS_RETOMAR_ELEMENTOS, doc)).toBe(0);
  });

  it("são o texto do contrato e não fazem mais nada", () => {
    expect(JS_PAUSAR_ELEMENTOS).toBe(
      '(()=>{let n=0;for(const e of document.querySelectorAll("[data-joca-pausou]"))e.removeAttribute("data-joca-pausou");for(const e of document.querySelectorAll("audio,video")){if(!e.paused&&!e.ended){e.setAttribute("data-joca-pausou","");e.pause();n++}}return n})()',
    );
    expect(JS_RETOMAR_ELEMENTOS).toBe(
      '(()=>{let n=0;for(const e of document.querySelectorAll("[data-joca-pausou]")){e.removeAttribute("data-joca-pausou");if(e.paused&&!e.ended){const p=e.play();if(p&&p.catch)p.catch(()=>{});n++}}return n})()',
    );
    for (const js of [JS_PAUSAR_ELEMENTOS, JS_RETOMAR_ELEMENTOS]) {
      for (const proibido of [
        "${",
        "eval",
        "fetch",
        "location",
        "cookie",
        "localStorage",
        "XMLHttpRequest",
      ])
        expect(js).not.toContain(proibido);
      const seletores = [...js.matchAll(/querySelectorAll\("([^"]*)"\)/g)].map((m) => m[1]);
      expect(seletores.length).toBeGreaterThan(0);
      for (const seletor of seletores)
        expect(["audio,video", "[data-joca-pausou]"]).toContain(seletor);
      expect(js.split("querySelectorAll").length - 1).toBe(seletores.length);
    }
  });

  it("os JXA dos browsers levam o JS fixo embebido", () => {
    for (const app of ["chrome", "safari"] as const) {
      expect(JXA_PAUSAR[app]).toContain(JSON.stringify(JS_PAUSAR_ELEMENTOS));
      expect(JXA_RETOMAR[app]).toContain(JSON.stringify(JS_RETOMAR_ELEMENTOS));
    }
    expect(JXA_PAUSAR.chrome).toContain("com.google.Chrome");
    expect(JXA_PAUSAR.safari).toContain("com.apple.Safari");
    expect(JXA_PAUSAR.spotify).toContain("com.spotify.client");
    expect(JXA_PAUSAR.music).toContain("com.apple.Music");
  });
});

describe("PS_PAUSAR_E_ESPERAR", () => {
  it("pausa só o que toca, retoma só o que pausou e nunca usa teclas nem toggle", () => {
    for (const esperado of [
      "PlaybackStatus -eq 'Playing'",
      "TryPauseAsync",
      "PlaybackStatus -eq 'Paused'",
      "TryPlayAsync",
      "ReadLineAsync",
      "Wait(960000)",
    ])
      expect(PS_PAUSAR_E_ESPERAR).toContain(esperado);
    for (const proibido of [
      "TryTogglePlayPauseAsync",
      "keybd_event",
      "SendKeys",
      "VK_MEDIA",
      "0xB3",
      "Stop-Process",
    ])
      expect(PS_PAUSAR_E_ESPERAR).not.toContain(proibido);
  });
});

describe("lerResultadoMac", () => {
  it("lê cada resposta e trata o resto como falha", () => {
    expect(lerResultadoMac("ok:3\n")).toEqual({ state: "ok", n: 3 });
    expect(lerResultadoMac('"ok:1"')).toEqual({ state: "ok", n: 1 });
    expect(lerResultadoMac("not-running")).toEqual({ state: "not-running", n: 0 });
    expect(lerResultadoMac("no-automation")).toEqual({ state: "no-automation", n: 0 });
    expect(lerResultadoMac("no-javascript")).toEqual({ state: "no-javascript", n: 0 });
    expect(lerResultadoMac("not-installed")).toEqual({ state: "not-installed", n: 0 });
    expect(lerResultadoMac("failed:-600")).toEqual({ state: "failed", n: 0 });
    expect(lerResultadoMac("")).toEqual({ state: "failed", n: 0 });
  });
});
