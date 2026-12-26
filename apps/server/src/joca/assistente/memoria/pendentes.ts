// JOCA: MEM — a fila de aprovação: o que a revisão quer mudar ou tirar, e tudo o que vem de bots,
// rotinas e outras máquinas, espera pela pessoa. Puro.
import {
  JocaMemoryError,
  type JocaMemoryOperation,
  type JocaMemoryPending,
  type JocaMemoryScope,
} from "@t3tools/contracts";
import { temSegredo } from "@t3tools/shared/jocaSegredos";
import * as Result from "effect/Result";

import { type ENormal, procurarAmeaca } from "./ameacas.ts";
import { alvoDe } from "./ficheiros.ts";

export const MAXIMO_DE_PENDENTES = 20;

export type Proposta = Omit<
  JocaMemoryPending,
  "id" | "createdAt" | "entry" | "target" | "scope"
> & {
  readonly scope: JocaMemoryScope;
};

/**
 * Pins the whole entry each proposal touches. A proposal whose `oldText` is not in exactly one
 * entry, that adds what is there or waiting already, or whose new text looks like a threat, falls;
 * a blocked entry is as if it did not exist, as in `aplicarLote`; past the cap, the oldest pending ones leave. All of it is about one memory.
 */
export function proporPendentes(input: {
  readonly fila: ReadonlyArray<JocaMemoryPending>;
  readonly propostas: ReadonlyArray<Proposta>;
  readonly entradas: ReadonlyArray<string>;
  readonly agora: string;
  readonly novoId: () => string;
  readonly eNormal?: ENormal;
}): {
  readonly fila: ReadonlyArray<JocaMemoryPending>;
  readonly aceites: number;
  readonly descartadas: number;
} {
  const { eNormal } = input;
  const ameaca = (texto: string) => procurarAmeaca(texto, eNormal) !== null;
  const entradas = input.entradas.filter((entrada) => !ameaca(entrada));
  const novas: JocaMemoryPending[] = [];
  const juntar = (proposta: Proposta, oldText: string, entry: string, content?: string) =>
    novas.push({
      id: input.novoId(),
      target: alvoDe(proposta.scope),
      scope: proposta.scope,
      action: proposta.action,
      entry,
      oldText,
      ...(content === undefined ? {} : { content }),
      // A quote of the person's message, which may have carried a password.
      evidence: temSegredo(proposta.evidence) ? "" : proposta.evidence,
      createdAt: input.agora,
    });
  for (const proposta of input.propostas) {
    const oldText = proposta.oldText.trim();
    if (proposta.action === "add") {
      const content = proposta.content?.trim() ?? "";
      if (content === "" || content.includes("§") || ameaca(content)) continue;
      const espera = [...input.fila, ...novas].some(
        (item) => item.action === "add" && item.content === content,
      );
      if (!espera && !entradas.includes(content)) juntar(proposta, "", "", content);
      continue;
    }
    const casadas =
      oldText === ""
        ? []
        : entradas.includes(oldText)
          ? [oldText]
          : entradas.filter((e) => e.includes(oldText));
    if (casadas.length !== 1) continue;
    if (proposta.action === "patch") {
      const content = proposta.content;
      if (content === undefined) continue;
      // Approval applies it as the owner, so the check happens here.
      if (ameaca(casadas[0]!.replace(oldText, () => content))) continue;
    }
    juntar(proposta, oldText, casadas[0]!, proposta.content);
  }
  const juntas = [...input.fila, ...novas];
  const descartadas = Math.max(0, juntas.length - MAXIMO_DE_PENDENTES);
  return { fila: juntas.slice(descartadas), aceites: novas.length, descartadas };
}

/**
 * The operation that carries out an approved proposal, against the whole pinned entry so it
 * touches exactly that one. A pinned entry that changed since is a conflict, and so is changing a
 * blocked one, queued by a version that let it: the yes would uncover what the person cannot tell.
 */
export function operacaoAprovada(
  pendente: JocaMemoryPending,
  entradas: ReadonlyArray<string>,
  eNormal?: ENormal,
): Result.Result<JocaMemoryOperation, JocaMemoryError> {
  if (pendente.action === "add") {
    return Result.succeed({ action: "add", content: pendente.content ?? "" });
  }
  if (!entradas.includes(pendente.entry)) {
    return Result.fail(
      new JocaMemoryError({
        reason: "conflict",
        target: pendente.target,
        detail: "The entry changed since this was proposed, so the proposal was dropped.",
      }),
    );
  }
  if (pendente.action === "patch" && procurarAmeaca(pendente.entry, eNormal) !== null) {
    return Result.fail(
      new JocaMemoryError({
        reason: "conflict",
        target: pendente.target,
        detail: "Only you can change a blocked entry, so the proposal was dropped.",
      }),
    );
  }
  return Result.succeed(
    pendente.action === "remove"
      ? { action: "remove", oldText: pendente.entry }
      : {
          action: "patch",
          oldText: pendente.entry,
          content: pendente.entry.replace(pendente.oldText, () => pendente.content ?? ""),
        },
  );
}

/**
 * A queue without the proposals about a text the person destroyed, nor quotes of a password.
 * `destruido` says whether a text was, for the memory that proposal is about.
 */
export function semSegredosNaFila(
  fila: ReadonlyArray<JocaMemoryPending>,
  destruido: (pendente: JocaMemoryPending) => (texto: string) => boolean,
): ReadonlyArray<JocaMemoryPending> {
  const limpa = fila.flatMap((pendente) => {
    const { action, entry, oldText, content = "", evidence } = pendente;
    const depois = action === "patch" ? entry.replace(oldText, () => content) : content;
    if ([entry, content, depois].some(destruido(pendente))) return [];
    return temSegredo(evidence) ? [{ ...pendente, evidence: "" }] : [pendente];
  });
  const igual = limpa.length === fila.length && limpa.every((item, n) => item === fila[n]);
  return igual ? fila : limpa;
}

export const tirarPendente = (
  fila: ReadonlyArray<JocaMemoryPending>,
  id: string,
): ReadonlyArray<JocaMemoryPending> => fila.filter((pendente) => pendente.id !== id);
