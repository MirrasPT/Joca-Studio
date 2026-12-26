// JOCA: ROT-TAREFAS
import { describe, expect, it } from "vite-plus/test";

import {
  configDe,
  entregaEfetiva,
  porConfigurar,
  RASCUNHO_VAZIO,
  rascunhoDe,
  tiposOferecidos,
} from "./verificacao.logic";

describe("configDe", () => {
  it("saves nothing when there is no check and every option is the default", () => {
    expect(configDe(RASCUNHO_VAZIO)).toEqual({ _tag: "Ok", config: null });
  });

  it("keeps a file with no check when the owner set a delivery or a stop", () => {
    expect(configDe({ ...RASCUNHO_VAZIO, delivery: "notice", stopMaxFires: "3" })).toEqual({
      _tag: "Ok",
      config: {
        check: { kind: "always" },
        delivery: "notice",
        maxPerHour: 6,
        stopWhen: { maxFires: 3 },
      },
    });
  });

  it("builds a Gmail check and drops empty optional fields", () => {
    expect(configDe({ ...RASCUNHO_VAZIO, tipo: "gmail", account: " personal " })).toEqual({
      _tag: "Ok",
      config: { check: { kind: "gmail", account: "personal" }, maxPerHour: 6 },
    });
  });

  it("names the field that is missing or out of range", () => {
    expect(configDe({ ...RASCUNHO_VAZIO, tipo: "page" })).toEqual({ _tag: "Erro", erro: "url" });
    expect(configDe({ ...RASCUNHO_VAZIO, tipo: "gmail", account: "Pessoal" })).toEqual({
      _tag: "Erro",
      erro: "account",
    });
    expect(configDe({ ...RASCUNHO_VAZIO, tipo: "workers", stalledMinutes: "5" })).toEqual({
      _tag: "Erro",
      erro: "stalledMinutes",
    });
    expect(configDe({ ...RASCUNHO_VAZIO, maxPerHour: "20" })).toEqual({
      _tag: "Erro",
      erro: "maxPerHour",
    });
    expect(configDe({ ...RASCUNHO_VAZIO, stopMaxFires: "0" })).toEqual({
      _tag: "Erro",
      erro: "stop",
    });
  });
});

describe("rascunhoDe", () => {
  it("round-trips what the server keeps", () => {
    const config = {
      check: {
        kind: "webhook" as const,
        url: "https://loja.test/encomendas.json",
        format: "json" as const,
        itemsPath: "data.orders",
      },
      delivery: "both" as const,
      maxPerHour: 2,
      stopWhen: { contains: "esgotado" },
    };
    expect(configDe(rascunhoDe(config))).toEqual({ _tag: "Ok", config });
  });

  it("uses the check's default delivery until the owner picks one", () => {
    expect(entregaEfetiva({ ...RASCUNHO_VAZIO, tipo: "workers" })).toBe("notice");
    expect(entregaEfetiva({ ...RASCUNHO_VAZIO, tipo: "gmail" })).toBe("chat");
  });
});

// JOCA: TAREFAS
describe("a check kept from another version", () => {
  it("is never shown, nor offered, as «always run»", () => {
    const oferecidos = tiposOferecidos({
      check: "unconnected",
      tipo: "none",
      servicoDeTarefas: undefined,
    });
    expect(porConfigurar("unconnected", rascunhoDe(undefined))).toBe(true);
    expect(oferecidos).not.toContain("none");
    expect(oferecidos).toContain("page");
    expect(porConfigurar("page", rascunhoDe({ check: { kind: "always" } }))).toBe(false);
    expect(
      tiposOferecidos({ check: "always", tipo: "none", servicoDeTarefas: undefined }),
    ).toContain("none");
  });
});
