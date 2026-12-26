import { describe, expect, it } from "vite-plus/test";

import {
  type ExecutarOsascript,
  pausarNoMac,
  PRAZO_BROWSER_MAC_MS,
  PRAZO_LEITOR_MAC_MS,
} from "./mac.ts";
import { JXA_RETOMAR } from "./scripts.ts";

const elemento = (paused: boolean) => {
  const atributos = new Set<string>();
  const e = {
    paused,
    ended: false,
    plays: 0,
    atributos,
    setAttribute: (nome: string) => atributos.add(nome),
    removeAttribute: (nome: string) => atributos.delete(nome),
    pause: () => {
      e.paused = true;
    },
    play: () => {
      e.paused = false;
      e.plays++;
      return Promise.resolve();
    },
  };
  return e;
};

type Elemento = ReturnType<typeof elemento>;

const separador = (elementos: ReadonlyArray<Elemento>, semJs = false) => {
  const documento = {
    querySelectorAll: (seletor: string) =>
      seletor === "audio,video"
        ? [...elementos]
        : elementos.filter((e) => e.atributos.has("data-joca-pausou")),
  };
  return {
    correr: (js: string): unknown => {
      if (semJs) throw new Error("Executing JavaScript through AppleScript is turned off.");
      return new Function("document", `return ${js}`)(documento);
    },
  };
};

type Separador = ReturnType<typeof separador>;

interface AppFalsa {
  running: boolean;
  playerState?: "playing" | "paused" | "stopped";
  separadores?: ReadonlyArray<Separador>;
  semAutomacao?: boolean;
}

const BUNDLES = {
  spotify: "com.spotify.client",
  music: "com.apple.Music",
  chrome: "com.google.Chrome",
  safari: "com.apple.Safari",
} as const;

const montar = (
  apps: Partial<Record<keyof typeof BUNDLES, AppFalsa>>,
  morrePorTempo: ReadonlySet<string> = new Set(),
) => {
  const chamadas: Record<string, Array<string>> = {};
  const prazos: Array<number> = [];
  const Application = (bundle: string) => {
    const nome = Object.entries(BUNDLES).find(([, id]) => id === bundle)?.[0] as
      | keyof typeof BUNDLES
      | undefined;
    const app = nome ? apps[nome] : undefined;
    if (!nome || !app) throw new Error("Application can't be found.");
    const registar = (chamada: string) => (chamadas[nome] ??= []).push(chamada);
    const automacao = () => {
      if (app.semAutomacao)
        throw Object.assign(new Error("Not authorized to send Apple events."), {
          errorNumber: -1743,
        });
    };
    const abas = () =>
      (app.separadores ?? []).map((t) => ({
        execute: ({ javascript }: { javascript: string }) => t.correr(javascript),
        correr: t.correr,
      }));
    return {
      running: () => {
        registar("running");
        return app.running;
      },
      playerState: () => {
        registar("playerState");
        automacao();
        return app.playerState;
      },
      pause: () => {
        registar("pause");
        app.playerState = "paused";
      },
      play: () => {
        registar("play");
        app.playerState = "playing";
      },
      windows: () => {
        registar("windows");
        automacao();
        return [{ tabs: abas }];
      },
      doJavaScript: (js: string, opcoes: { in: { correr: (js: string) => unknown } }) =>
        opcoes.in.correr(js),
    };
  };
  const executar: ExecutarOsascript = async (script, timeoutMs) => {
    prazos.push(timeoutMs);
    if ([...morrePorTempo].some((bundle) => script.includes(bundle)))
      throw Object.assign(new Error("killed"), { killed: true });
    return `${new Function("Application", `return ${script}`)(Application)}\n`;
  };
  return { executar, chamadas, prazos };
};

const estados = (pausa: Awaited<ReturnType<typeof pausarNoMac>>) =>
  Object.fromEntries(pausa.apps.map(({ app, state }) => [app, state]));

describe("pausarNoMac", () => {
  it("Spotify a tocar pausa e volta; Música em pausa nunca recebe play; app parada só ouve running()", async () => {
    const apps = {
      spotify: { running: true, playerState: "playing" as const },
      music: { running: true, playerState: "paused" as const },
      chrome: { running: false },
    };
    const { executar, chamadas, prazos } = montar(apps);
    const pausa = await pausarNoMac(executar);
    expect(estados(pausa)).toEqual({
      spotify: "ok",
      music: "ok",
      chrome: "not-running",
      safari: "not-installed",
    });
    expect(apps.spotify.playerState).toBe("paused");
    expect(chamadas.chrome).toEqual(["running"]);
    expect(prazos.toSorted()).toEqual([
      PRAZO_LEITOR_MAC_MS,
      PRAZO_LEITOR_MAC_MS,
      PRAZO_BROWSER_MAC_MS,
      PRAZO_BROWSER_MAC_MS,
    ]);

    await pausa.retomar();
    expect(apps.spotify.playerState).toBe("playing");
    expect(chamadas.spotify).toContain("play");
    expect(chamadas.music).not.toContain("play");
    expect(chamadas.music).not.toContain("pause");
    expect(chamadas.chrome).toEqual(["running"]);
  });

  it("Chrome com dois separadores retoma só o que tocava", async () => {
    const aTocar = elemento(false);
    const emPausa = elemento(true);
    const { executar } = montar({
      chrome: { running: true, separadores: [separador([aTocar]), separador([emPausa])] },
    });
    const pausa = await pausarNoMac(executar);
    expect(estados(pausa).chrome).toBe("ok");
    expect(aTocar.paused).toBe(true);
    await pausa.retomar();
    expect(aTocar.plays).toBe(1);
    expect(emPausa.plays).toBe(0);
    expect(emPausa.paused).toBe(true);
  });

  it("sem Automação → no-automation; JavaScript desligado → no-javascript; nada é retomado", async () => {
    const { executar, chamadas } = montar({
      spotify: { running: true, playerState: "playing", semAutomacao: true },
      safari: { running: true, separadores: [separador([elemento(false)], true)] },
    });
    const pausa = await pausarNoMac(executar);
    expect(estados(pausa).spotify).toBe("no-automation");
    expect(estados(pausa).safari).toBe("no-javascript");
    await pausa.retomar();
    expect(chamadas.spotify).toEqual(["running", "playerState"]);
  });

  it("tempo esgotado → timeout e o browser ainda corre a retoma; nada lança", async () => {
    const lancados: Array<string> = [];
    const marcado = elemento(true);
    marcado.atributos.add("data-joca-pausou");
    let retomando = false;
    const base = montar({ chrome: { running: true, separadores: [separador([marcado])] } });
    const pausa = await pausarNoMac(async (script, timeoutMs) => {
      lancados.push(script);
      if (!retomando && script.includes("com.google.Chrome"))
        throw Object.assign(new Error("killed"), { killed: true });
      return base.executar(script, timeoutMs);
    });
    expect(estados(pausa).chrome).toBe("timeout");
    lancados.length = 0;
    retomando = true;
    await expect(pausa.retomar()).resolves.toBeUndefined();
    expect(lancados).toEqual([JXA_RETOMAR.chrome]);
    expect(marcado.plays).toBe(1);
  });

  it("uma retoma que esgota o tempo é reportada pelo código", async () => {
    const base = montar({ chrome: { running: true } }, new Set(["com.google.Chrome"]));
    const pausa = await pausarNoMac(base.executar);
    await expect(pausa.retomar()).rejects.toThrow("chrome=timeout");
  });

  it("um executar que falha à cabeça conta como failed e não lança", async () => {
    const pausa = await pausarNoMac(() => {
      throw new Error("spawn EACCES");
    });
    expect(new Set(pausa.apps.map(({ state }) => state))).toEqual(new Set(["failed"]));
    await expect(pausa.retomar()).resolves.toBeUndefined();
  });
});
