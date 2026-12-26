import * as Context from "effect/Context";
import * as Predicate from "effect/Predicate";

import type { Uso } from "./conta.ts";

export type Tarefa = Pick<
  Uso,
  "feature" | "assistantId" | "assistantName" | "routineId" | "threadId"
>;

/** What a text is generated for. `TextGeneration` puts every generation in the ledger under it. */
export const TarefaDeTexto = Context.Reference<Tarefa>("t3/joca/gasto/TarefaDeTexto", {
  defaultValue: () => ({ feature: "texts" }),
});

export const paradaPeloTeto = (error: unknown): boolean =>
  Predicate.hasProperty(error, "cause") && Predicate.isTagged(error.cause, "TetoAtingido");
