import { describe, expect, it } from "vite-plus/test";

import {
  criarFitaDeAudio,
  eEcoDaResposta,
  oQueInterrompeu,
  proximoTrecho,
  respostaFalada,
  temPalavras,
} from "./jocaFala.ts";

describe("temPalavras", () => {
  it("takes words, not coughs or hum-hum", () => {
    for (const noise of ["", "...", "Hum-hum.", "Um um", "Mhm, ah...", "hmm", "ÊÊÊ", "Ééé..."])
      expect(temPalavras(noise), noise).toBe(false);
    for (const said of ["Pára.", "Hum, sim", "Um.", "Não é isso", "5", "É."])
      expect(temPalavras(said), said).toBe(true);
  });
});

describe("eEcoDaResposta", () => {
  it("recognizes the reply coming back, but never a word to stop it", () => {
    const reply = "Vou abrir o projeto e não mexo em mais nada.";
    expect(eEcoDaResposta("abrir o projeto", reply)).toBe(true);
    expect(eEcoDaResposta("Não.", reply)).toBe(false);
    expect(eEcoDaResposta("fecha a janela", reply)).toBe(false);
  });
});

describe("oQueInterrompeu", () => {
  it("tells words from echo and noise, and goes by length without a transcript", () => {
    const reply = "Vou abrir o projeto.";
    expect(oQueInterrompeu("Espera.", 300, reply)).toBe("words");
    expect(oQueInterrompeu("abrir o projeto", 900, reply)).toBe("echo");
    expect(oQueInterrompeu("Hum-hum.", 900, reply)).toBe("noise");
    expect(oQueInterrompeu(null, 300, reply)).toBe("noise");
    expect(oQueInterrompeu(null, 900, reply)).toBe("words");
  });
});

describe("criarFitaDeAudio", () => {
  it("keeps the newest samples, in order, across the wrap", () => {
    const tape = criarFitaDeAudio(4);
    const read = (samples: number) =>
      Array.from(new Int16Array(tape.ultimas(samples).buffer), (value) =>
        Math.round((value / 32_767) * 10),
      );
    tape.juntar(Float32Array.of(0.1, 0.2, 0.3));
    expect(read(8)).toEqual([1, 2, 3]);
    tape.juntar(Float32Array.of(0.4, 0.5, 0.6));
    expect(read(8)).toEqual([3, 4, 5, 6]);
    expect(read(2)).toEqual([5, 6]);
    tape.juntar(Float32Array.of(0.1, 0.2, 0.3, 0.4, 0.5));
    expect(read(4)).toEqual([2, 3, 4, 5]);
    tape.limpar();
    expect(read(4)).toEqual([]);
  });
});

describe("proximoTrecho", () => {
  it("gives the first sentence alone, then whole sentences, then the rest", () => {
    const text = "Já vi. Há 3.5 erros. Vou corrigir";
    expect(proximoTrecho(text, true, false)).toBe("Já vi.");
    expect(proximoTrecho(text.slice(6), false, false)).toBe(" Há 3.5 erros.");
    expect(proximoTrecho(" Vou corrigir", false, false)).toBe("");
    expect(proximoTrecho(" Vou corrigir", false, true)).toBe(" Vou corrigir");
    expect(proximoTrecho("Feito", true, true)).toBe("Feito");
  });

  it("waits for the end of a code block and skips a lone list number", () => {
    expect(proximoTrecho("Corre isto:\n```\na. b\n", false, false)).toBe("Corre isto:\n");
    expect(proximoTrecho("...\n\nPronto. ", true, false)).toBe("...\n\nPronto.");
  });
});

describe("respostaFalada", () => {
  const dizer = (resposta: string, completa = true) =>
    respostaFalada(resposta, completa, "Está no chat.");
  const resposta = [
    "Aqui estão os passos:",
    "- abrir o projeto",
    "- correr os testes",
    "  com o comando novo",
    "",
    "```sh",
    "npm test. npm run build.",
    "```",
    "| nome | preço |",
    "| --- | --- |",
    "![o ecrã](file.png)",
    "1. guardar",
    "Depois diz-me **como** correu com o `npm test`.",
  ].join("\n");

  it("keeps lists, tables, code and images out of speech, saying once that they are in the chat", () => {
    expect(dizer(resposta)).toBe(
      "Aqui estão os passos:\nEstá no chat.\n\nDepois diz-me **como** correu com o `npm test`.",
    );
    expect(dizer("```x = 1``` e mais nada.\nFim.")).toBe("Está no chat.\nFim.");
  });

  it("never takes back what it already gave while the reply arrives", () => {
    for (const texto of [resposta, "2026 foi um bom ano.\n**Sim.**\n! Atenção.\n10. um item"]) {
      let antes = "";
      for (let ate = 1; ate <= texto.length; ate++) {
        const agora = dizer(texto.slice(0, ate), false);
        expect(agora.startsWith(antes), texto.slice(0, ate)).toBe(true);
        antes = agora;
      }
      expect(dizer(texto).startsWith(antes)).toBe(true);
    }
  });
});
