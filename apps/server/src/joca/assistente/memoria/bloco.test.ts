// JOCA: MEM
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
// JOCA: LIMPO
import { JOCA_PROACTIVITY_DEFAULT } from "@t3tools/contracts";

import { textoDoPapel } from "../identidade.ts";
import { verEntrada } from "./ameacas.ts";
import {
  // JOCA: LIMPO
  blocoDaConfiguracao,
  // JOCA: PROATIVIDADE
  blocoDaProatividade,
  cabecalho,
  diaLocal,
  montarBloco,
  // JOCA: LIMPO
  porConfigurar,
  precisaDeEntrega,
  // JOCA: LIMPO
  preferenciasPorPreencher,
  type SessaoDoAgente,
} from "./bloco.ts";

// Without a zone suffix, the local time, as the server reads the day.
const agora = Date.parse("2026-11-30T15:00:00");
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const hora = 60 * 60 * 1000;
const vistas = (...textos: ReadonlyArray<string>) => textos.map((texto) => verEntrada(texto));

describe("montarBloco", () => {
  it("writes the header with percent and characters", () => {
    expect(cabecalho("SOBRE O DONO", 1474, 2200)).toBe("SOBRE O DONO [67% — 1474/2200 caracteres]");
  });

  const base = { threadId: "thread:joca", dia: "2026-11-30", assistente: null, projeto: null };

  it("gives an assistant its role, the shared memory and its own notes", () => {
    const bloco = montarBloco({
      ...base,
      assistente: { nome: "Bia", permanente: true, notas: vistas("Encomendas à terça") },
      global: vistas("Mora no Porto", "password: hunter2"),
    });
    expect(
      bloco.startsWith(
        `<joca_memoria>\n${textoDoPapel({ nome: "Bia", permanente: true })}\nA memória entre conversas, lida a 2026-11-30.`,
      ),
    ).toBe(true);
    expect(bloco).toContain('`t3_thread_search` com `threadId: "thread:joca"`');
    const doBot = montarBloco({
      ...base,
      global: [],
      assistente: { nome: "Bia", notas: [], porConta: true },
    });
    expect(doBot).toContain("Trabalhas para «Bia»");
    expect(doBot).not.toContain(textoDoPapel({ nome: "Bia" }));
    // The usage counts the real text; what looks like a threat is masked only here.
    expect(bloco).toContain(
      "SOBRE A PESSOA (scope: global) [2% — 33/2200 caracteres]\nMora no Porto\n§\n[BLOQUEADA: segredo]",
    );
    expect(bloco).not.toContain("hunter2");
    expect(bloco).not.toContain("ESTE PROJETO");
    expect(bloco).toContain(
      "AS TUAS NOTAS (scope: assistant) [1% — 18/2200 caracteres]\nEncomendas à terça\n</joca_memoria>",
    );
  });

  it("tells only the permanent chat that reminders are its job: a bot has no way to set one", () => {
    const lembretes = "Lembretes, alarmes e rotinas são contigo";
    expect(textoDoPapel({ nome: "Bia", permanente: true })).toContain(lembretes);
    expect(textoDoPapel({ nome: "Bia", permanente: false })).not.toContain(lembretes);
  });

  it("gives an ordinary chat the shared memory and its project's, with no role", () => {
    const bloco = montarBloco({ ...base, global: [], projeto: vistas("Usa pnpm") });
    expect(bloco).toContain("SOBRE A PESSOA (scope: global) [0% — 0/2200 caracteres]\n(vazio)");
    expect(bloco).toContain("ESTE PROJETO (scope: project) [0% — 8/2200 caracteres]\nUsa pnpm");
    expect(bloco).not.toContain("assistente pessoal");
    expect(bloco).not.toContain("AS TUAS NOTAS");
    expect(bloco).not.toContain("t3_thread_search");
  });
});

describe("precisaDeEntrega", () => {
  const estado = (entregueEm: number | null, compactadoEm: number | null = null) => ({
    entregueEm: entregueEm === null ? null : iso(entregueEm),
    compactadoEm: compactadoEm === null ? null : iso(compactadoEm),
    porRever: [],
  });

  it("delivers on a new session, when never delivered, on a new day and after a compaction", () => {
    expect(precisaDeEntrega({ sessaoNova: true, estadoDoChat: estado(agora), agora })).toBe(true);
    expect(precisaDeEntrega({ sessaoNova: false, estadoDoChat: undefined, agora })).toBe(true);
    expect(precisaDeEntrega({ sessaoNova: false, estadoDoChat: estado(null), agora })).toBe(true);
    expect(
      precisaDeEntrega({ sessaoNova: false, estadoDoChat: estado(agora - 24 * hora), agora }),
    ).toBe(true);
    expect(
      precisaDeEntrega({
        sessaoNova: false,
        estadoDoChat: estado(agora - 2 * hora, agora - hora),
        agora,
      }),
    ).toBe(true);
  });

  it("delivers again when another agent, or another session of the same one, takes the chat", () => {
    const para = (sessao: SessaoDoAgente, antes: SessaoDoAgente) =>
      precisaDeEntrega({
        sessaoNova: false,
        sessao,
        estadoDoChat: { ...estado(agora - hora), sessao: antes },
        agora,
      });
    const codex = { id: "codex", nativa: "a" };
    expect(para(codex, codex)).toBe(false);
    expect(para(codex, { id: "claude", nativa: null })).toBe(true);
    expect(para({ ...codex, nativa: "b" }, codex)).toBe(true);
    // An agent that names its session only after the first message is still in the same one.
    expect(para(codex, { ...codex, nativa: null })).toBe(false);
  });

  it("does not deliver again on the same day without a compaction", () => {
    expect(
      precisaDeEntrega({
        sessaoNova: false,
        estadoDoChat: estado(agora - hora, agora - 2 * hora),
        agora,
      }),
    ).toBe(false);
  });

  // JOCA: JOCA-V2
  it("delivers again after INSTRUCOES.md or PREFERENCIAS.md changed", () => {
    const base = { sessaoNova: false, estadoDoChat: estado(agora - hora), agora };
    expect(precisaDeEntrega({ ...base, escritorioAtualizadoEm: agora - 2 * hora })).toBe(false);
    expect(precisaDeEntrega({ ...base, escritorioAtualizadoEm: null })).toBe(false);
    expect(precisaDeEntrega({ ...base, escritorioAtualizadoEm: agora - 60_000 })).toBe(true);
  });

  // JOCA: PROATIVIDADE
  it("delivers again when the owner changed the proactivity level", () => {
    const entregue = { ...estado(agora - hora), proatividade: "balanced" };
    const com = (proatividade: string) =>
      precisaDeEntrega({ sessaoNova: false, estadoDoChat: entregue, agora, proatividade });
    expect(com("balanced")).toBe(false);
    expect(com("passive")).toBe(true);
  });

  it("formats the local day as AAAA-MM-DD", () => {
    expect(diaLocal(agora)).toBe("2026-11-30");
  });
});

// JOCA: PROATIVIDADE
describe("blocoDaProatividade", () => {
  it("names the level and says what it means", () => {
    const bloco = blocoDaProatividade("passive");
    expect(bloco.startsWith('<joca_proatividade nivel="passive">')).toBe(true);
    expect(bloco).toContain("só respondes ao que o dono pergunta");
    expect(blocoDaProatividade("proactive")).toContain(
      "O que ele não pediu não envias, não publicas, não apagas nem pagas.",
    );
  });
});

// JOCA: LIMPO
describe("porConfigurar", () => {
  const limpo = {
    proatividade: { ...JOCA_PROACTIVITY_DEFAULT, wakeOnRoutines: false },
    silencio: null,
    preferenciasVazias: true,
  };

  it("names each thing a clean JOCA still lacks, and goes quiet once all is set", () => {
    expect(porConfigurar(limpo)).toHaveLength(3);
    expect(
      porConfigurar({
        proatividade: JOCA_PROACTIVITY_DEFAULT,
        silencio: { start: "23:00", end: "08:00" },
        preferenciasVazias: false,
      }),
    ).toEqual([]);
    expect(blocoDaConfiguracao([])).toBe("");
    const bloco = blocoDaConfiguracao(porConfigurar(limpo));
    expect(bloco.startsWith("<joca_configuracao>")).toBe(true);
    expect(bloco).toContain("nunca mais de uma vez por conversa");
    expect(bloco).not.toContain("—");
  });

  it("counts the seeded preferences, only headings, as not filled in", () => {
    expect(preferenciasPorPreencher("# Preferências do dono\n\n## Tom e Estilo\n")).toBe(true);
    expect(preferenciasPorPreencher("")).toBe(true);
    expect(preferenciasPorPreencher("## Tom e Estilo\nSem rodeios.")).toBe(false);
  });
});
