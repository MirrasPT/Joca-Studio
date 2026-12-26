// oxlint-disable effecttsgo/node-builtin-import -- o teste lê o registo numa pasta temporária.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { it as itEffect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { afterAll, describe, expect, it } from "vite-plus/test";

import {
  FICHEIRO_REGISTO,
  comRegisto,
  ligarRegistoJoca,
  registarAtualizacao,
  registoJocaLigado,
} from "./registo.ts";

const pasta = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-registo-"));
const ficheiro = NodePath.join(pasta, FICHEIRO_REGISTO);
const linhas = () => NodeFS.readFileSync(ficheiro, "utf8").replace(/\n$/, "").split("\n");

afterAll(() => NodeFS.rmSync(pasta, { recursive: true, force: true }));

// O registo é do módulo: os testes correm por esta ordem (desligado antes de ligar).
describe("registo das atualizações", () => {
  it("desligado não escreve nada", () => {
    expect(registoJocaLigado()).toBe(false);
    registarAtualizacao("info", "não deve aparecer");
    expect(NodeFS.existsSync(ficheiro)).toBe(false);
  });

  it("ligado escreve uma linha por passo com data, nível, mensagem e atributos", () => {
    ligarRegistoJoca(pasta, "1.0.8");
    expect(registoJocaLigado()).toBe(true);
    registarAtualizacao("erro", "falhou\ncom\tquebras", {
      versao: "1.0.9",
      longo: "x".repeat(500),
    });
    const [arranque, erro] = linhas().map((linha) => linha.split("\t"));
    expect(arranque?.[0]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(arranque?.slice(1)).toEqual(["info", "arranque v1.0.8", ""]);
    expect(erro?.[1]).toBe("erro");
    expect(erro?.[2]).toBe("falhou com quebras");
    expect(erro?.[3]?.startsWith('{"versao":"1.0.9"')).toBe(true);
    expect(erro?.[3]).toHaveLength(300);
  });

  it("acima de 1 MB passa a .log.1 e recomeça", () => {
    NodeFS.writeFileSync(ficheiro, "x".repeat(1024 * 1024 + 1));
    registarAtualizacao("aviso", "depois de rodar");
    expect(NodeFS.statSync(`${ficheiro}.1`).size).toBe(1024 * 1024 + 1);
    expect(linhas()).toHaveLength(1);
    expect(linhas()[0]).toContain("\taviso\tdepois de rodar\t");
  });

  itEffect.effect("comRegisto continua a chamar o logger original", () =>
    Effect.gen(function* () {
      const chamadas: string[] = [];
      const original = {
        logInfo: (mensagem: string) => Effect.sync(() => void chamadas.push(`info:${mensagem}`)),
        logWarning: (mensagem: string, anotacoes?: Record<string, unknown>) =>
          Effect.sync(() => void chamadas.push(`aviso:${mensagem}:${JSON.stringify(anotacoes)}`)),
        logError: (mensagem: string) => Effect.sync(() => void chamadas.push(`erro:${mensagem}`)),
      };
      const logger = comRegisto(original);
      yield* logger.logInfo("a");
      yield* logger.logWarning("b", { n: 1 });
      yield* logger.logError("c");
      expect(chamadas).toEqual(["info:a", 'aviso:b:{"n":1}', "erro:c"]);
      expect(
        linhas()
          .slice(-3)
          .map((linha) => linha.split("\t").slice(1)),
      ).toEqual([
        ["info", "a", ""],
        ["aviso", "b", '{"n":1}'],
        ["erro", "c", ""],
      ]);
    }),
  );
});
