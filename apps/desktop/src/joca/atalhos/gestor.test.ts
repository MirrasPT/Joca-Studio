import type { JocaShortcutFired, KeybindingShortcut } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { criarGestor } from "./gestor.ts";
import type { VigiaDaLargada } from "./largada.ts";

const tecla = (key: string, modificadores: Partial<KeybindingShortcut> = {}) => ({
  key,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  modKey: false,
  ...modificadores,
});
const F11 = tecla("f11", { ctrlKey: true, altKey: true });
const F12 = tecla("f12", { ctrlKey: true, altKey: true });

/** O registo do sistema: `deOutros` são as combinações que outro programa já tem. */
function preparar(opcoes: { deOutros?: ReadonlyArray<string>; vigia?: boolean } = {}) {
  const deOutros = new Set(opcoes.deOutros);
  const nossas = new Map<string, () => void>();
  const eventos: JocaShortcutFired[] = [];
  const largadas = new Set<() => void>();
  const vigia: VigiaDaLargada = (_shortcut, aoLargar) => {
    largadas.add(aoLargar);
    return () => largadas.delete(aoLargar);
  };
  let sessoes = 0;
  const gestor = criarGestor({
    platform: "win32",
    disponivel: true,
    registo: {
      register: (acelerador, callback) => {
        if (deOutros.has(acelerador) || nossas.has(acelerador)) return false;
        nossas.set(acelerador, callback);
        return true;
      },
      unregister: (acelerador) => void nossas.delete(acelerador),
      isRegistered: (acelerador) => nossas.has(acelerador),
    },
    vigia: () => (opcoes.vigia === false ? null : vigia),
    novaSessao: () => `s${++sessoes}`,
    aoDisparar: (evento) => eventos.push(evento),
  });
  return {
    gestor,
    eventos,
    deOutros,
    registadas: () => [...nossas.keys()],
    carregar: (acelerador: string) => nossas.get(acelerador)?.(),
    largar: () => [...largadas].forEach((aoLargar) => aoLargar()),
    aVigiar: () => largadas.size,
  };
}

describe("gestor de atalhos", () => {
  it("fires one down and one up per press, even when the system repeats the key", () => {
    const { gestor, eventos, carregar, largar } = preparar();
    expect(gestor.pedir("joca.voice.global", F11).registered).toBe(true);
    carregar("Control+Alt+F11");
    carregar("Control+Alt+F11");
    largar();
    carregar("Control+Alt+F11");
    expect(eventos).toEqual([
      { command: "joca.voice.global", phase: "down", sessionId: "s1" },
      { command: "joca.voice.global", phase: "up", sessionId: "s1" },
      { command: "joca.voice.global", phase: "down", sessionId: "s2" },
    ]);
  });

  it("refuses a combination another program has, suggests free ones and keeps the last good one", () => {
    const { gestor, registadas, eventos, carregar } = preparar({
      deOutros: ["Control+Alt+F12", "Control+Shift+F12"],
    });
    gestor.pedir("joca.voice.global", F11);
    const recusado = gestor.pedir("joca.voice.global", F12);

    expect(recusado).toMatchObject({ registered: false, reason: "busy", state: { active: F11 } });
    expect(recusado.suggestions).toEqual([
      tecla("f12", { altKey: true, shiftKey: true }),
      tecla("f12", { ctrlKey: true, altKey: true, shiftKey: true }),
      tecla("f9", { ctrlKey: true, altKey: true }),
    ]);
    // Trying the suggestions leaves nothing behind.
    expect(registadas()).toEqual(["Control+Alt+F11"]);
    carregar("Control+Alt+F11");
    expect(eventos).toHaveLength(1);
  });

  it("names the command that already has the combination", () => {
    const { gestor } = preparar();
    gestor.pedir("joca.control.stop", F11);
    expect(gestor.pedir("joca.voice.global", F11)).toMatchObject({
      registered: false,
      reason: "in-use",
      usedBy: "joca.control.stop",
    });
  });

  it("keeps the voice, record and mark shortcuts apart, and lets all go when the app closes", () => {
    const { gestor, registadas } = preparar();
    gestor.pedir("joca.voice.global", F11);
    expect(gestor.pedir("joca.screen.record", F11).usedBy).toBe("joca.voice.global");
    gestor.pedir("joca.screen.record", F12);
    expect(gestor.pedir("joca.screen.mark", F12).usedBy).toBe("joca.screen.record");
    gestor.largarTudo();
    expect(registadas()).toEqual([]);
  });

  it("changes without a restart and gives the old combination back", () => {
    const { gestor, registadas } = preparar();
    gestor.pedir("joca.voice.global", F11);
    gestor.pedir("joca.voice.global", F12);
    expect(registadas()).toEqual(["Control+Alt+F12"]);
    gestor.pedir("joca.voice.global", null);
    expect(registadas()).toEqual([]);
  });

  it("never takes a key that people type, except Escape while capturing", () => {
    const { gestor } = preparar();
    expect(gestor.pedir("joca.voice.global", tecla("k")).reason).toBe("invalid");
    expect(gestor.pedir("joca.voice.global", tecla("k", { shiftKey: true })).reason).toBe(
      "invalid",
    );
    expect(gestor.pedir("joca.voice.global", tecla("escape")).reason).toBe("invalid");
    expect(gestor.pedir("joca.capture.cancel", tecla("escape")).registered).toBe(true);
  });

  it("does not suggest AltGr combinations, which write symbols", () => {
    const { gestor } = preparar({ deOutros: ["Control+E"] });
    const { suggestions } = gestor.pedir("joca.voice.global", tecla("e", { ctrlKey: true }));
    expect(suggestions).not.toContainEqual(tecla("e", { ctrlKey: true, altKey: true }));
    expect(suggestions).toHaveLength(3);
  });

  it("cancels, not releases, a press cut by a change or by the computer sleeping", () => {
    const { gestor, eventos, carregar, aVigiar } = preparar();
    gestor.pedir("joca.voice.global", F11);
    carregar("Control+Alt+F11");
    gestor.cancelar();
    carregar("Control+Alt+F11");
    gestor.pedir("joca.voice.global", F12);
    expect(eventos.map(({ phase }) => phase)).toEqual(["down", "cancel", "down", "cancel"]);
    expect(aVigiar()).toBe(0);
  });

  it("lets go while a new combination is typed and takes everything back after", () => {
    const { gestor, registadas, deOutros } = preparar();
    gestor.pedir("joca.voice.global", F11);
    gestor.pedir("joca.control.stop", F12);
    gestor.suspender(true);
    expect(registadas()).toEqual([]);
    deOutros.add("Control+Alt+F12");
    gestor.suspender(false);
    expect(registadas()).toEqual(["Control+Alt+F11"]);
    expect(gestor.ler()).toMatchObject([
      { command: "joca.voice.global", active: F11 },
      { command: "joca.control.stop", active: null },
    ]);
  });

  it("ends the press at once where releases cannot be seen", () => {
    const { gestor, eventos, carregar } = preparar({ vigia: false });
    expect(gestor.pedir("joca.voice.global", F11).state.release).toBe(false);
    carregar("Control+Alt+F11");
    expect(eventos.map(({ phase }) => phase)).toEqual(["down", "up"]);
  });
});

describe("largada", () => {
  it("ends when the keys cannot be read, so nothing stays recording", async () => {
    const { vigiar } = await import("./largada.ts");
    vi.useFakeTimers();
    const aoLargar = vi.fn();
    vigiar(() => {
      throw new Error("no access");
    }, aoLargar);
    vi.advanceTimersByTime(100);
    vi.useRealTimers();
    expect(aoLargar).toHaveBeenCalledTimes(1);
  });
});
