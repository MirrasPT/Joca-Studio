import { describe, expect, it } from "vite-plus/test";

import { criarControloPausa, type DependenciasControlo } from "./controlo.ts";
import type { Pausa } from "./tipos.ts";

const montar = (pausar?: () => Promise<Pausa>) => {
  const registo = { pausas: 0, retomas: 0, avisos: [] as Array<string>, estados: 0 };
  const prazos: Array<{ ms: number; fn: () => void; cancelado: boolean }> = [];
  let retomarFalha = false;
  const pausa: Pausa = {
    apps: [{ app: "windows", state: "ok" }],
    retomar: async () => {
      registo.retomas++;
      if (retomarFalha) throw new Error("windows=failed");
    },
  };
  const deps: DependenciasControlo = {
    pausar:
      pausar ??
      (async () => {
        registo.pausas++;
        return pausa;
      }),
    agendar: (ms, fn) => {
      const prazo = { ms, fn, cancelado: false };
      prazos.push(prazo);
      return () => {
        prazo.cancelado = true;
      };
    },
    prazoMaximoMs: 15 * 60_000,
    avisar: (motivo) => registo.avisos.push(motivo),
    aoPausar: () => {
      registo.estados++;
    },
  };
  return {
    controlo: criarControloPausa(deps),
    registo,
    prazos,
    falharRetoma: () => {
      retomarFalha = true;
    },
  };
};

describe("criarControloPausa", () => {
  it("dois donos pausam uma vez e só retomam quando o último sai", async () => {
    const { controlo, registo } = montar();
    controlo.pedir(1, true);
    controlo.pedir(2, true);
    controlo.pedir(1, true);
    await controlo.ocioso();
    expect(registo.pausas).toBe(1);
    expect(registo.estados).toBe(1);
    controlo.pedir(1, false);
    await controlo.ocioso();
    expect(registo.retomas).toBe(0);
    controlo.pedir(2, false);
    await controlo.ocioso();
    expect(registo.retomas).toBe(1);
  });

  it("`pedir` volta logo mesmo com uma pausa que nunca acaba", () => {
    const { controlo } = montar(() => new Promise<Pausa>(() => {}));
    expect(controlo.pedir(1, true)).toBeUndefined();
    expect(controlo.pedir(1, false)).toBeUndefined();
    expect(controlo.pedir(2, true)).toBeUndefined();
  });

  it("retoma pedida antes de a pausa acabar espera por ela e retoma o que ela pausou", async () => {
    let acabar!: (pausa: Pausa) => void;
    let retomas = 0;
    const { controlo } = montar(
      () =>
        new Promise<Pausa>((resolve) => {
          acabar = resolve;
        }),
    );
    controlo.pedir(1, true);
    controlo.pedir(1, false);
    await Promise.resolve();
    expect(retomas).toBe(0);
    acabar({
      apps: [],
      retomar: async () => {
        retomas++;
      },
    });
    await controlo.ocioso();
    expect(retomas).toBe(1);
  });

  it("pausa que rejeita: avisa, não retoma e não lança", async () => {
    const { controlo, registo } = montar(() => Promise.reject(new Error("x")));
    controlo.pedir(1, true);
    controlo.pedir(1, false);
    await controlo.ocioso();
    expect(registo.avisos).toEqual(["pause-failed"]);
    expect(registo.retomas).toBe(0);
  });

  it("janela fechada (largarDono) retoma", async () => {
    const { controlo, registo } = montar();
    controlo.pedir(7, true);
    controlo.largarDono(7, "window closed");
    await controlo.ocioso();
    expect(registo.retomas).toBe(1);
    controlo.largarDono(7, "window closed");
    await controlo.ocioso();
    expect(registo.retomas).toBe(1);
  });

  it("o prazo de 15 min retoma e uma saída normal cancela-o", async () => {
    const { controlo, registo, prazos } = montar();
    controlo.pedir(1, true);
    controlo.pedir(2, true);
    expect(prazos).toHaveLength(1);
    expect(prazos[0]!.ms).toBe(15 * 60_000);
    prazos[0]!.fn();
    await controlo.ocioso();
    expect(registo.retomas).toBe(1);
    controlo.pedir(1, true);
    controlo.pedir(1, false);
    await controlo.ocioso();
    expect(prazos[1]!.cancelado).toBe(true);
    expect(registo.retomas).toBe(2);
  });

  it("retoma que rejeita avisa e o ciclo seguinte funciona", async () => {
    const { controlo, registo, falharRetoma } = montar();
    falharRetoma();
    controlo.pedir(1, true);
    controlo.pedir(1, false);
    await controlo.ocioso();
    expect(registo.avisos).toEqual(["resume-failed (stopped)"]);
    controlo.pedir(1, true);
    controlo.pedir(1, false);
    await controlo.ocioso();
    expect(registo.pausas).toBe(2);
    expect(registo.retomas).toBe(2);
  });

  it("`pedir(false)` sem `true` antes não faz nada", async () => {
    const { controlo, registo, prazos } = montar();
    controlo.pedir(1, false);
    controlo.largarTodos("quit");
    await controlo.ocioso();
    expect(registo.pausas).toBe(0);
    expect(registo.retomas).toBe(0);
    expect(prazos).toHaveLength(0);
  });
});
