import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { ListaDosAssistentes, MaquinaDosAssistentes } from "../assistentes/lista";
import { type Leituras, linhasDoResumo } from "./resumo";

const AQUI = EnvironmentId.make("aqui");
const maquina = (extra: Partial<MaquinaDosAssistentes> = {}): MaquinaDosAssistentes => ({
  environmentId: AQUI,
  label: "aqui",
  ligada: true,
  pronta: true,
  temLista: true,
  aviso: null,
  ...extra,
});
const lista = (
  estados: ReadonlyArray<"creating" | "ready" | "deleting"> = [],
  maquinas: ReadonlyArray<MaquinaDosAssistentes> = [maquina()],
) =>
  ({
    porDescobrir: false,
    maquinas,
    assistentes: estados.map((state) => ({ assistente: { name: `Ana ${state}`, state } })),
  }) as unknown as ListaDosAssistentes;

const nada: Leituras = {
  agentes: 0,
  github: null,
  google: [],
  ferramentas: [],
  cofre: null,
  projetos: [],
  assistentes: lista(),
  aqui: AQUI,
};
const cofre = (extra: object) =>
  ({
    state: "open",
    host: null,
    recovery: { state: "ready", confirmedAt: null },
    ...extra,
  }) as unknown as NonNullable<Leituras["cofre"]>;
const linhaDe = (leituras: Partial<Leituras>, item: string) =>
  linhasDoResumo({ ...nada, ...leituras }).find((linha) => linha.item === item);

describe("guide summary", () => {
  it("sends each missing thing to the step that connects it", () => {
    expect(
      linhasDoResumo(nada)
        .filter((linha) => linha.estado === "falta")
        .map((linha) => [linha.item, linha.passo]),
    ).toEqual([
      ["inteligencia", "inteligencia"],
      ["github", "contas"],
      ["google", "contas"],
      ["ferramentas", "ferramentas"],
      ["projetos", "projetos"],
      ["assistente", "assistente"],
    ]);
  });

  it("never calls missing what it has not read yet", () => {
    const porLer: Leituras = {
      agentes: null,
      github: undefined,
      google: null,
      ferramentas: null,
      cofre: null,
      projetos: null,
      assistentes: { porDescobrir: true, maquinas: [], assistentes: [] },
      aqui: AQUI,
    };
    expect(linhasDoResumo(porLer).map((linha) => linha.estado)).toEqual(Array(7).fill("a-ler"));
  });

  it("counts the vault done only once the phrase is confirmed", () => {
    expect(linhaDe({ cofre: cofre({}) }, "cofre")?.estado).toBe("falta");
    expect(
      linhaDe(
        {
          cofre: cofre({ recovery: { state: "ready", confirmedAt: "2026-01-01T00:00:00.000Z" } }),
        },
        "cofre",
      )?.estado,
    ).toBe("ligado");
    // Only the machine that keeps it knows the phrase.
    expect(linhaDe({ cofre: cofre({ state: "remote", recovery: null }) }, "cofre")?.estado).toBe(
      "ligado",
    );
  });

  it("does not call the vault connected while its machine can't be reached", () => {
    const longe = cofre({
      state: "remoteUnavailable",
      host: { environmentId: "estudio", label: "Estúdio" },
      recovery: null,
    });
    expect(linhaDe({ cofre: longe }, "cofre")).toMatchObject({
      estado: "sem-ligacao",
      detalhe: "Estúdio",
    });
  });

  it("counts only the tools that are on", () => {
    expect(linhaDe({ ferramentas: [{ enabled: false }] }, "ferramentas")?.estado).toBe("falta");
    expect(
      linhaDe({ ferramentas: [{ enabled: true }, { enabled: false }] }, "ferramentas"),
    ).toMatchObject({ estado: "ligado", detalhe: "1" });
  });

  it("counts only the folders the person still has open", () => {
    const fechados = [{ archivedAt: "2026-01-01T00:00:00.000Z" }, { isScratch: true }];
    expect(linhaDe({ projetos: fechados }, "projetos")?.estado).toBe("falta");
    expect(linhaDe({ projetos: [...fechados, {}] }, "projetos")?.detalhe).toBe("1");
  });

  it("does not miss an assistant before this computer's list has arrived", () => {
    const porLer = maquina({ temLista: false, aviso: "loading", pronta: false });
    expect(linhaDe({ assistentes: lista([], [porLer]) }, "assistente")?.estado).toBe("a-ler");
    expect(linhaDe({ assistentes: lista([], []) }, "assistente")?.estado).toBe("a-ler");
    // Another machine still connecting may bring one too.
    const outra = maquina({
      environmentId: EnvironmentId.make("estudio"),
      temLista: false,
      aviso: "connecting",
    });
    expect(linhaDe({ assistentes: lista([], [maquina(), outra]) }, "assistente")?.estado).toBe(
      "a-ler",
    );
    expect(linhaDe({ assistentes: lista() }, "assistente")?.estado).toBe("falta");
  });

  it("counts only the assistants one can already talk to", () => {
    expect(linhaDe({ assistentes: lista(["creating", "deleting"]) }, "assistente")?.estado).toBe(
      "falta",
    );
    expect(linhaDe({ assistentes: lista(["deleting", "ready"]) }, "assistente")).toMatchObject({
      estado: "ligado",
      detalhe: "Ana ready",
    });
  });
});
