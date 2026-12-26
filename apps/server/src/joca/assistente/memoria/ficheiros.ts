// JOCA: MEM — formato dos ficheiros de memória e o lote atómico de add / patch / remove. Puro.
import {
  JOCA_MEMORY_DELIMITER,
  JocaMemoryError,
  type JocaMemoryOperation,
  type JocaMemoryScope,
  type JocaMemoryTarget,
  type JocaMemoryThreat,
} from "@t3tools/contracts";
import * as Result from "effect/Result";

import { type ENormal, entradaParaModelos, procurarAmeaca, verEntrada } from "./ameacas.ts";

const PARECE: Record<JocaMemoryThreat, string> = {
  "hidden-instruction": "a hidden instruction",
  secret: "a secret",
  exfiltration: "sending data elsewhere",
  "invisible-characters": "text with invisible characters",
};

/** The name clients from before scopes know each memory by. */
export const alvoDe = (scope: JocaMemoryScope): JocaMemoryTarget =>
  scope.type === "global" ? "owner" : "notes";

export type Origem = "agent" | "owner" | "review";

// A file edited by hand on Windows may carry CRLF around the delimiter.
const SEPARADOR = /\r?\n§\r?\n/u;

/** Trimmed entries, without empty ones or exact duplicates. */
export function lerEntradas(texto: string): ReadonlyArray<string> {
  return limpar(texto.split(SEPARADOR));
}

function limpar(entradas: ReadonlyArray<string>): ReadonlyArray<string> {
  return [
    ...new Set(entradas.map((entrada) => entrada.trim()).filter((entrada) => entrada !== "")),
  ];
}

export const juntarEntradas = (entradas: ReadonlyArray<string>): string =>
  entradas.join(JOCA_MEMORY_DELIMITER);

/** Characters as code points, so an emoji counts once. */
export const comprimento = (texto: string): number => Array.from(texto).length;

export const ocupacao = (entradas: ReadonlyArray<string>): number =>
  comprimento(juntarEntradas(entradas));

const invalido = (scope: JocaMemoryScope, detail: string, entries?: ReadonlyArray<string>) =>
  new JocaMemoryError({
    reason: "invalid",
    target: alvoDe(scope),
    detail,
    ...(entries === undefined ? {} : { entries: [...entries] }),
  });

function unicaQueContem(
  scope: JocaMemoryScope,
  entradas: ReadonlyArray<string>,
  oldText: string | undefined,
  mudanca: number,
  naoExiste: (entrada: string) => boolean,
): Result.Result<number, JocaMemoryError> {
  const procura = oldText?.trim() ?? "";
  if (procura === "") return Result.fail(invalido(scope, "patch and remove need `oldText`."));
  // A whole entry wins, so one that is also part of a longer entry can still be edited.
  // Which entries are blocked is decided before looking: the time taken would tell a right guess.
  const escondidas = entradas.map(naoExiste);
  const exata = entradas.indexOf(procura);
  if (exata !== -1 && !escondidas[exata]) return Result.succeed(exata);
  const indices = entradas.flatMap((entrada, index) =>
    !escondidas[index] && entrada.includes(procura) ? [index] : [],
  );
  if (indices.length === 1) return Result.succeed(indices[0]!);
  return Result.fail(
    indices.length === 0
      ? invalido(scope, `No entry contains the \`oldText\` of change ${mudanca}.`)
      : invalido(
          scope,
          `The \`oldText\` of change ${mudanca} is in ${indices.length} entries; quote more of the one to change.`,
          indices.map((index) => entradas[index]!),
        ),
  );
}

/**
 * Applies a whole batch or nothing; the limit is checked once, at the end. For who is not the
 * person, a blocked entry is as if it did not exist: changing the words around a password would
 * uncover it, and any other answer, also to an `add` of the same text, would confirm a guess at it.
 */
export function aplicarLote(input: {
  readonly scope: JocaMemoryScope;
  readonly entradas: ReadonlyArray<string>;
  readonly operacoes: ReadonlyArray<JocaMemoryOperation>;
  readonly limite: number;
  readonly origem: Origem;
  readonly eNormal?: ENormal | undefined;
}): Result.Result<
  {
    readonly entradas: ReadonlyArray<string>;
    /** Which of the old entries are now which of the new ones. */
    readonly edicoes: ReadonlyArray<{ readonly from: string; readonly to: string }>;
  },
  JocaMemoryError
> {
  const { scope, origem, eNormal } = input;
  const bloqueada = (texto: string) => (origem === "owner" ? null : procurarAmeaca(texto, eNormal));
  const recusada = (ameaca: JocaMemoryThreat) =>
    Result.fail(
      new JocaMemoryError({
        reason: "threat",
        target: alvoDe(scope),
        detail: `Refused: the entry looks like ${PARECE[ameaca]}. Memory holds plain facts only.`,
      }),
    );
  let entradas = [...input.entradas];
  const edicoes = new Map<string, string>();
  for (const [n, operacao] of input.operacoes.entries()) {
    if (origem === "review" && operacao.action !== "add") {
      return Result.fail(invalido(scope, "The review may only add entries."));
    }
    const conteudo = operacao.content?.trim();
    if (conteudo?.includes("§")) {
      return Result.fail(
        invalido(scope, "`content` cannot contain the § character; it separates entries."),
      );
    }
    if (operacao.action === "add") {
      if (conteudo === undefined || conteudo === "") {
        return Result.fail(invalido(scope, "add needs a non-empty `content`."));
      }
      const ameaca = bloqueada(conteudo);
      if (ameaca !== null) return recusada(ameaca);
      if (!entradas.includes(conteudo)) entradas.push(conteudo);
      continue;
    }
    const encontrada = unicaQueContem(
      scope,
      entradas,
      operacao.oldText,
      n + 1,
      (entrada) => bloqueada(entrada) !== null,
    );
    if (Result.isFailure(encontrada)) return Result.fail(encontrada.failure);
    const indice = encontrada.success;
    if (operacao.action === "remove") {
      entradas.splice(indice, 1);
      continue;
    }
    if (conteudo === undefined) return Result.fail(invalido(scope, "patch needs `content`."));
    const entrada = entradas[indice]!;
    const nova = entrada.replace(operacao.oldText!.trim(), () => conteudo).trim();
    const ameaca = bloqueada(nova);
    if (ameaca !== null) return recusada(ameaca);
    entradas[indice] = nova;
    const original = [...edicoes].find(([, para]) => para === entrada)?.[0] ?? entrada;
    if (input.entradas.includes(original)) edicoes.set(original, nova);
    entradas = [...limpar(entradas)];
  }
  const usado = ocupacao(entradas);
  if (usado > input.limite) {
    return Result.fail(
      new JocaMemoryError({
        reason: "full",
        target: alvoDe(scope),
        detail: `The ${scope.type} memory would hold ${usado} of ${input.limite} characters.`,
        entries: input.entradas.map((entrada) =>
          origem === "owner" ? entrada : entradaParaModelos(verEntrada(entrada, eNormal)),
        ),
        needed: usado - input.limite,
      }),
    );
  }
  return Result.succeed({
    entradas,
    edicoes: [...edicoes].map(([from, to]) => ({ from, to })),
  });
}
