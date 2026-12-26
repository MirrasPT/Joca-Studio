import type { JocaShortcutFired } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { aceleradorDoJoca, registarAtalho } from "./atalho.ts";

function gestor(registered: boolean) {
  let ouvinte: ((evento: JocaShortcutFired) => void) | undefined;
  return {
    pedir: vi.fn(() => ({
      registered,
      suggestions: [],
      state: { command: "joca.assistant.talk" as const, active: null, release: false },
    })),
    ouvir: vi.fn((_command: string, fn: (evento: JocaShortcutFired) => void) => {
      ouvinte = fn;
      return () => {
        ouvinte = undefined;
        return true;
      };
    }),
    disparar: (phase: JocaShortcutFired["phase"]) =>
      ouvinte?.({ command: "joca.assistant.talk", phase, sessionId: "s1" }),
  };
}

describe("janela do JOCA: tecla global", () => {
  it("uses Ctrl+Alt+Space on Windows and Linux and Option+Space on the Mac", () => {
    expect(aceleradorDoJoca("win32")).toBe("Control+Alt+Space");
    expect(aceleradorDoJoca("linux")).toBe("Control+Alt+Space");
    expect(aceleradorDoJoca("darwin")).toBe("Alt+Space");
  });

  it("calls back once per press and gives the key back once", () => {
    const teclas = gestor(true);
    const aoCarregar = vi.fn();
    const atalho = registarAtalho({ platform: "win32", ...teclas, aoCarregar });

    expect(atalho).toMatchObject({ accelerator: "Control+Alt+Space", registered: true });
    teclas.disparar("down");
    teclas.disparar("up");
    expect(aoCarregar).toHaveBeenCalledTimes(1);

    atalho.largar();
    atalho.largar();
    teclas.disparar("down");
    expect(aoCarregar).toHaveBeenCalledTimes(1);
    expect(teclas.pedir.mock.calls).toHaveLength(2);
    expect(teclas.pedir).toHaveBeenLastCalledWith("joca.assistant.talk", null);
  });

  it("reports a key another program has", () => {
    const atalho = registarAtalho({ platform: "darwin", ...gestor(false), aoCarregar: vi.fn() });
    expect(atalho).toMatchObject({ accelerator: "Alt+Space", registered: false });
  });
});
