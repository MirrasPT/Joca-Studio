import * as NodeEvents from "node:events";

import { describe, expect, it } from "vite-plus/test";

import { pausarNoWindows, PRAZO_PRONTO_WINDOWS_MS, type Relogio } from "./windows.ts";

const processoFalso = () => {
  const escrito: Array<string> = [];
  const stdin = Object.assign(new NodeEvents.EventEmitter(), {
    fechado: false,
    write: (texto: string) => {
      escrito.push(texto);
      return true;
    },
    end: () => {
      stdin.fechado = true;
    },
  });
  const stdout = new NodeEvents.EventEmitter();
  const processo = Object.assign(new NodeEvents.EventEmitter(), { stdin, stdout });
  return { processo, escrito, stdin, stdout };
};

const relogioFalso = () => {
  const pendentes: Array<{ ms: number; fn: () => void; cancelado: boolean }> = [];
  const relogio: Relogio = (ms, fn) => {
    const pendente = { ms, fn, cancelado: false };
    pendentes.push(pendente);
    return () => {
      pendente.cancelado = true;
    };
  };
  return { relogio, pendentes };
};

describe("pausarNoWindows", () => {
  it("`pronto 2` → ok; retomar escreve a linha e fecha o stdin", async () => {
    const { processo, escrito, stdin, stdout } = processoFalso();
    const { relogio, pendentes } = relogioFalso();
    const promessa = pausarNoWindows(() => processo, relogio);
    stdout.emit("data", Buffer.from("pronto 2\r\n"));
    const pausa = await promessa;
    expect(pausa.apps).toEqual([{ app: "windows", state: "ok" }]);
    expect(pendentes[0]!.ms).toBe(PRAZO_PRONTO_WINDOWS_MS);
    expect(pendentes[0]!.cancelado).toBe(true);
    await pausa.retomar();
    expect(escrito).toEqual(["retomar\n"]);
    expect(stdin.fechado).toBe(true);
    await pausa.retomar();
    expect(escrito).toEqual(["retomar\n"]);
  });

  it("sem resposta em 4 s → timeout, mas a retoma continua possível", async () => {
    const { processo, escrito, stdin } = processoFalso();
    const { relogio, pendentes } = relogioFalso();
    const promessa = pausarNoWindows(() => processo, relogio);
    pendentes[0]!.fn();
    const pausa = await promessa;
    expect(pausa.apps).toEqual([{ app: "windows", state: "timeout" }]);
    await pausa.retomar();
    expect(escrito).toEqual(["retomar\n"]);
    expect(stdin.fechado).toBe(true);
  });

  it("`falhou` → failed", async () => {
    const { processo, stdout } = processoFalso();
    const promessa = pausarNoWindows(() => processo, relogioFalso().relogio);
    stdout.emit("data", "falhou\r\n");
    expect((await promessa).apps).toEqual([{ app: "windows", state: "failed" }]);
  });

  it("stdin com erro (EPIPE) não lança", async () => {
    const { processo, stdin, stdout } = processoFalso();
    const promessa = pausarNoWindows(() => processo, relogioFalso().relogio);
    stdout.emit("data", "pronto 1\n");
    const pausa = await promessa;
    expect(() => stdin.emit("error", new Error("EPIPE"))).not.toThrow();
    await expect(pausa.retomar()).resolves.toBeUndefined();
  });

  it("processo que saiu com `pronto 0` → retomar não escreve nem lança", async () => {
    const { processo, escrito, stdout } = processoFalso();
    const promessa = pausarNoWindows(() => processo, relogioFalso().relogio);
    stdout.emit("data", "pronto 0\n");
    processo.emit("close", 0);
    const pausa = await promessa;
    expect(pausa.apps).toEqual([{ app: "windows", state: "ok" }]);
    await expect(pausa.retomar()).resolves.toBeUndefined();
    expect(escrito).toEqual([]);
  });

  it("processo que não arranca → failed", async () => {
    const { processo } = processoFalso();
    const promessa = pausarNoWindows(() => processo, relogioFalso().relogio);
    processo.emit("error", new Error("spawn powershell.exe ENOENT"));
    expect((await promessa).apps).toEqual([{ app: "windows", state: "failed" }]);
  });
});
