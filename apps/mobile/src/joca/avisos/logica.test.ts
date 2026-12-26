import type { EnvironmentId, JocaNoticesSnapshot, JocaRoutineSummary } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  ambientesDoJoca,
  contarPorVer,
  convidarParaOsAvisos,
  descreverHorario,
  estadoDaLista,
  estadoDosAvisos,
  jaEstaAVer,
  ecraDasBoasVindas,
  passoDosAvisos,
  proximasCorridas,
  rotinasProntas,
} from "./logica";

const rotina = (id: string, enabled: boolean, nextRunAt: string | null) =>
  ({ id, enabled, nextRunAt }) as unknown as JocaRoutineSummary;

describe("contarPorVer", () => {
  it("is what the server counts as open", () => {
    expect(contarPorVer(null)).toBe(0);
    expect(contarPorVer({ notices: [], openCount: 4 } as unknown as JocaNoticesSnapshot)).toBe(4);
  });
});

describe("descreverHorario", () => {
  it("writes the schedule with 24-hour times", () => {
    expect(
      descreverHorario({ type: "interval", everyMs: 600_000 }, "UTC", undefined, "pt-PT"),
    ).toBe("Every 10 min");
    expect(
      descreverHorario({ type: "fixed_time", timeOfDay: "08:30" }, "UTC", undefined, "pt-PT"),
    ).toBe("Every day at 08:30");
  });
});

describe("proximasCorridas", () => {
  it("lists the next runs of enabled routines, soonest first", () => {
    const lista = [
      rotina("b", true, "2026-11-30T12:00:00.000Z"),
      rotina("off", false, "2026-11-30T09:00:00.000Z"),
      rotina("a", true, "2026-11-30T10:00:00.000Z"),
      rotina("none", true, null),
    ];
    expect(proximasCorridas(lista).map((r) => r.id)).toEqual(["a", "b"]);
  });
});

describe("ambientesDoJoca", () => {
  it("keeps only servers that have JOCA", () => {
    const configs = new Map([
      ["a" as EnvironmentId, { jocaWorkspaceRoot: "C:/joca" }],
      ["b" as EnvironmentId, { jocaWorkspaceRoot: undefined }],
    ]);
    expect(ambientesDoJoca(configs as never)).toEqual(["a"]);
  });
});

describe("estadoDaLista", () => {
  const outra = { notices: [{ id: "n1", maquina: "outra" }] };

  it("shows the other machines' notices with the home one off", () => {
    expect(estadoDaLista(outra, null)).toBe("avisos");
    expect(estadoDaLista({ notices: [] }, null)).toBe("vazia");
  });

  it("says what is missing while no machine has answered", () => {
    expect(estadoDaLista(null, null)).toBe("semServidor");
    expect(estadoDaLista(null, "casa" as EnvironmentId)).toBe("aCarregar");
  });
});

describe("rotinasProntas", () => {
  it("keeps only the made routines still off", () => {
    const comPreset = (id: string, preset: string | null, enabled: boolean) =>
      ({ id, preset, enabled }) as unknown as JocaRoutineSummary;
    expect(
      rotinasProntas([
        comPreset("a", "email", false),
        comPreset("b", "morning", true),
        comPreset("c", null, false),
      ]).map((r) => r.id),
    ).toEqual(["a"]);
  });
});

describe("jaEstaAVer", () => {
  const feito = { kind: "done", target: { environmentId: null, threadId: "t1" } } as never;

  it("stays quiet only for the finished work of the chat on screen", () => {
    expect(jaEstaAVer(feito, "/threads/env/t1")).toBe(true);
    expect(jaEstaAVer(feito, "/threads/env/t10")).toBe(false);
    expect(jaEstaAVer(feito, null)).toBe(false);
    expect(jaEstaAVer({ ...(feito as object), kind: "needsYou" } as never, "/threads/env/t1")).toBe(
      false,
    );
  });
});

describe("ecraDasBoasVindas", () => {
  it("does not offer to connect a phone that is already connected", () => {
    expect(ecraDasBoasVindas(false, "nenhum")).toBe("ligar");
    expect(ecraDasBoasVindas(true, "aLer")).toBe("espera");
    expect(ecraDasBoasVindas(true, "nenhum")).toBe("espera");
    expect(ecraDasBoasVindas(true, "pedir")).toBe("avisos");
    expect(ecraDasBoasVindas(true, "explicar")).toBe("avisos");
  });
});

describe("convidarParaOsAvisos", () => {
  const base = { ligado: true, passo: "pedir", convidado: false, noInicio: true } as const;

  it("invites once, at home, a connected phone that was never asked", () => {
    expect(convidarParaOsAvisos(base)).toBe(true);
    expect(convidarParaOsAvisos({ ...base, convidado: true })).toBe(false);
    expect(convidarParaOsAvisos({ ...base, ligado: false })).toBe(false);
    // Still on the pairing form or the guide: wait for home.
    expect(convidarParaOsAvisos({ ...base, noInicio: false })).toBe(false);
  });

  it("never invites whoever refused or already allowed", () => {
    expect(convidarParaOsAvisos({ ...base, passo: "explicar" })).toBe(false);
    expect(convidarParaOsAvisos({ ...base, passo: "nenhum" })).toBe(false);
    expect(convidarParaOsAvisos({ ...base, passo: "aLer" })).toBe(false);
  });
});

describe("passoDosAvisos", () => {
  it("asks on Android until allowed, and says how to allow once refused", () => {
    expect(passoDosAvisos(true, "porPedir", false)).toBe("pedir");
    // Android may still let the app ask again: the person has refused all the same.
    expect(passoDosAvisos(true, "porPedir", true)).toBe("explicar");
    expect(passoDosAvisos(true, "recusada", false)).toBe("explicar");
    expect(passoDosAvisos(true, "permitida", true)).toBe("nenhum");
    expect(passoDosAvisos(true, "aLer", false)).toBe("aLer");
    expect(passoDosAvisos(false, "porPedir", false)).toBe("nenhum");
  });
});

describe("estadoDosAvisos", () => {
  const estado = (
    permissao: Parameters<typeof estadoDosAvisos>[0]["permissao"],
    entrega: ReadonlyArray<readonly [string, "chega" | "falta" | "espera"]> = [],
  ) => estadoDosAvisos({ android: true, permissao, entrega: new Map(entrega) });

  it("does not promise before a computer answers", () => {
    expect(estado("permitida")).toBe("aEspera");
    expect(estado("permitida", [["aparelho", "chega"]])).toBe("aEspera");
    expect(
      estado("permitida", [
        ["a", "chega"],
        ["b", "espera"],
      ]),
    ).toBe("aEspera");
    expect(estado("aLer", [["a", "chega"]])).toBe("aEspera");
    expect(estado("permitida", [["a", "chega"]])).toBe("chegam");
  });

  it("says notices do not arrive without the permission, whatever the computer said", () => {
    expect(estado("porPedir", [["a", "chega"]])).toBe("semPermissao");
    expect(estado("recusada", [["a", "chega"]])).toBe("semPermissao");
  });

  it("names what is missing on the phone or the computer", () => {
    expect(estado("permitida", [["aparelho", "falta"]])).toBe("semAparelho");
    expect(estado("permitida", [["a", "falta"]])).toBe("semConta");
    expect(estadoDosAvisos({ android: false, permissao: "permitida", entrega: new Map() })).toBe(
      "semAparelho",
    );
  });
});
