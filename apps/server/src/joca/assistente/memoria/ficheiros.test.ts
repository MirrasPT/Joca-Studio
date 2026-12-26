// JOCA: MEM
import { JOCA_MEMORY_DELIMITER, type JocaMemoryOperation } from "@t3tools/contracts";
import * as Result from "effect/Result";
import { describe, expect, it } from "@effect/vitest";

import { aplicarLote, comprimento, juntarEntradas, lerEntradas, type Origem } from "./ficheiros.ts";

const aplicar = (
  entradas: ReadonlyArray<string>,
  operacoes: ReadonlyArray<JocaMemoryOperation>,
  limite = 2200,
  origem: Origem = "agent",
) => aplicarLote({ scope: { type: "global" }, entradas, operacoes, limite, origem });

const sucesso = (resultado: ReturnType<typeof aplicar>) => {
  if (Result.isFailure(resultado)) throw new Error(resultado.failure.message);
  return resultado.success.entradas;
};
const falha = (resultado: ReturnType<typeof aplicar>) => {
  if (Result.isSuccess(resultado)) throw new Error("expected a failure");
  return resultado.failure;
};

describe("lerEntradas / juntarEntradas", () => {
  it("splits on the delimiter, trims, and drops empty entries and exact duplicates", () => {
    expect(lerEntradas(" a \n§\n\n§\nb\r\n§\r\na\n")).toEqual(["a", "b"]);
    expect(juntarEntradas(["a", "b"])).toBe(`a${JOCA_MEMORY_DELIMITER}b`);
    expect(lerEntradas(juntarEntradas(["x", "y"]))).toEqual(["x", "y"]);
    expect(lerEntradas("")).toEqual([]);
  });

  it("counts code points, so an emoji is one character", () => {
    expect(comprimento("🙂")).toBe(1);
    expect(comprimento("ação")).toBe(4);
  });
});

describe("aplicarLote", () => {
  it("adds, patches only the quoted part, and removes the whole entry", () => {
    expect(sucesso(aplicar([], [{ action: "add", content: "  Mora no Porto  " }]))).toEqual([
      "Mora no Porto",
    ]);
    expect(
      sucesso(
        aplicar(
          ["Mora no Porto, perto do rio"],
          [{ action: "patch", oldText: "Porto", content: "Gaia" }],
        ),
      ),
    ).toEqual(["Mora no Gaia, perto do rio"]);
    expect(
      sucesso(aplicar(["Renda de 700"], [{ action: "patch", oldText: "700", content: "$& $1 €" }])),
    ).toEqual(["Renda de $& $1 €"]);
    expect(
      sucesso(aplicar(["Gosta de café", "Tem um gato"], [{ action: "remove", oldText: "gato" }])),
    ).toEqual(["Gosta de café"]);
  });

  it("accepts an exact duplicate without changing anything", () => {
    expect(sucesso(aplicar(["Tem um gato"], [{ action: "add", content: "Tem um gato" }]))).toEqual([
      "Tem um gato",
    ]);
  });

  it("refuses a patch or remove that matches no entry or several", () => {
    expect(falha(aplicar(["a"], [{ action: "remove", oldText: "z" }])).reason).toBe("invalid");
    const varias = falha(
      aplicar(
        ["Gosta de chá", "Gosta de café"],
        [{ action: "patch", oldText: "Gosta", content: "x" }],
      ),
    );
    expect(varias.reason).toBe("invalid");
    expect(varias.entries).toEqual(["Gosta de chá", "Gosta de café"]);
  });

  it("prefers a whole entry that is also part of a longer one", () => {
    const entradas = ["Tem um gato", "Tem um gato preto"];
    expect(
      sucesso(aplicar(entradas, [{ action: "remove", oldText: "Tem um gato" }], 2200, "owner")),
    ).toEqual(["Tem um gato preto"]);
    expect(
      sucesso(
        aplicar(
          entradas,
          [{ action: "patch", oldText: "Tem um gato", content: "Tem dois gatos" }],
          2200,
          "owner",
        ),
      ),
    ).toEqual(["Tem dois gatos", "Tem um gato preto"]);
  });

  it("is atomic: one bad operation changes nothing", () => {
    expect(
      falha(
        aplicar(
          ["a"],
          [
            { action: "add", content: "b" },
            { action: "remove", oldText: "nada" },
          ],
        ),
      ).reason,
    ).toBe("invalid");
  });

  it("checks the limit once, at the end of the batch", () => {
    const longa = "x".repeat(15);
    expect(aplicar([longa], [{ action: "add", content: "y".repeat(10) }], 20)).toMatchObject({
      _tag: "Failure",
    });
    expect(
      sucesso(
        aplicar(
          [longa],
          [
            { action: "remove", oldText: longa },
            { action: "add", content: "y".repeat(10) },
          ],
          20,
        ),
      ),
    ).toEqual(["y".repeat(10)]);
  });

  it("reports full with the current entries and how much to free", () => {
    const erro = falha(aplicar(["abcde"], [{ action: "add", content: "fghij" }], 10));
    expect(erro.reason).toBe("full");
    expect(erro.entries).toEqual(["abcde"]);
    // "abcde\n§\nfghij" is 13 characters.
    expect(erro.needed).toBe(3);
    // The message goes to the server's log.
    expect(erro.message).not.toContain("abcde");
  });

  it("refuses the § character", () => {
    expect(falha(aplicar([], [{ action: "add", content: "a § b" }])).reason).toBe("invalid");
  });

  it("checks threats for the agent and the review, not for the owner", () => {
    const segredo = { action: "add", content: "password: hunter2" } as const;
    expect(falha(aplicar([], [segredo])).reason).toBe("threat");
    expect(sucesso(aplicar([], [segredo], 2200, "owner"))).toEqual(["password: hunter2"]);
  });

  it("answers about a blocked entry as if it did not exist, whoever asks but the person", () => {
    const banco = "A palavra-passe do banco é Xq!7281-limoeiro";
    const pin = "O PIN do cofre é 7281";
    const entradas = ["Vive no Porto", banco, pin];
    const semEles = ["Vive no Porto"];
    const palavras =
      "A|a|palavra|passe|palavra-passe|do|banco|é|O|PIN|cofre|limoeiro|7|72|7281|Xq|-|!| |é 7|é 7281|banco é";
    for (const oldText of [...palavras.split("|"), banco, pin]) {
      for (const action of ["patch", "remove"] as const) {
        for (const content of ["nota", oldText]) {
          const pedido = [{ action, oldText, content }] as const;
          const [com, sem] = [aplicar(entradas, pedido), aplicar(semEles, pedido)];
          if (Result.isFailure(sem)) expect(falha(com)).toEqual(sem.failure);
          else expect(sucesso(com)).toEqual([...sucesso(sem), banco, pin]);
        }
      }
    }
    // Writing the very text it guesses, at once or in two steps, is no better.
    for (const quatro of ["7281", "7282"]) {
      const certo = `O PIN do cofre é ${quatro}`;
      expect(falha(aplicar(entradas, [{ action: "add", content: certo }])).reason).toBe("threat");
      const passos = [
        { action: "add", content: "O PXN do cofre é " + quatro },
        { action: "patch", oldText: "PXN", content: "PIN" },
        { action: "patch", oldText: "PIN", content: "número" },
      ] as const;
      expect(falha(aplicar(entradas, passos)).reason).toBe("threat");
    }
    expect(
      falha(aplicar(entradas, [{ action: "add", content: "y".repeat(90) }], 100)).entries,
    ).toEqual(["Vive no Porto", "[BLOQUEADA: segredo]", "[BLOQUEADA: segredo]"]);
    // The person changes it like any other.
    const trocar = [{ action: "patch", oldText: "palavra-passe", content: "nota" }] as const;
    expect(sucesso(aplicar(entradas, trocar, 2200, "owner"))[1]).toContain("A nota do banco");
  });

  it("does the same work for a right guess at a blocked entry as for a wrong one", () => {
    const entradas = ["Vive no Porto", "A palavra-passe do banco é Zq7-inventada9"];
    const trabalho = (oldText: string) => {
      let vezes = 0;
      aplicarLote({
        scope: { type: "global" },
        entradas,
        operacoes: [{ action: "remove", oldText }],
        limite: 2200,
        origem: "agent",
        eNormal: () => {
          vezes += 1;
          return false;
        },
      });
      return vezes;
    };
    expect(trabalho("Zq7")).toBe(trabalho("Zq8"));
    expect(trabalho(entradas[1]!)).toBe(trabalho(entradas[1]!.replace("Zq7", "Zq8")));
  });

  it("lets the review only add", () => {
    expect(falha(aplicar(["a"], [{ action: "remove", oldText: "a" }], 2200, "review")).reason).toBe(
      "invalid",
    );
  });
});
