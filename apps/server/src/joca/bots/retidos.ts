import type { EnvironmentId, JocaBotsHeld, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

export interface Retido {
  readonly launcherThreadId: ThreadId;
  /** Null: this machine. */
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId;
  readonly reason: JocaBotsHeld["bots"][number]["reason"];
}

// One per process: the engine writes it and every connected app reads it, from separate layers.
let retidos: ReadonlyArray<Retido> = [];
const ouvintes = new Set<() => void>();

const instantaneo = (): JocaBotsHeld => ({
  bots: retidos.map(({ environmentId, threadId, reason }) => ({ environmentId, threadId, reason })),
});

/** The results that wait to be handed over; `lancador` narrows it to one chat's. */
export const resultadosRetidos = (lancador?: ThreadId) =>
  lancador === undefined
    ? retidos
    : retidos.filter((retido) => retido.launcherThreadId === lancador);

/** Replaces what is held among these bots: one no longer in `novos` was handed over. */
export const guardarRetidos = (
  vistos: ReadonlyArray<Pick<Retido, "environmentId" | "threadId">>,
  novos: ReadonlyArray<Retido>,
) => {
  const chave = (bot: Pick<Retido, "environmentId" | "threadId">) =>
    `${bot.environmentId ?? ""}:${bot.threadId}`;
  const tratados = new Set(vistos.map(chave));
  const seguintes = [
    ...retidos.filter((retido) => !tratados.has(chave(retido))),
    ...new Map(novos.map((novo) => [chave(novo), novo])).values(),
  ];
  const iguais =
    seguintes.length === retidos.length &&
    seguintes.every((novo) =>
      retidos.some((atual) => chave(atual) === chave(novo) && atual.reason === novo.reason),
    );
  if (iguais) return;
  retidos = seguintes;
  for (const ouvinte of ouvintes) ouvinte();
};

/** What is held now, then again after each change. */
export const mudancasDosRetidos: Stream.Stream<JocaBotsHeld> = Stream.callback<JocaBotsHeld>(
  (caixa) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const ouvinte = () => {
          Queue.offerUnsafe(caixa, instantaneo());
        };
        ouvintes.add(ouvinte);
        ouvinte();
        return ouvinte;
      }),
      (ouvinte) => Effect.sync(() => ouvintes.delete(ouvinte)),
    ),
  { bufferSize: 1, strategy: "sliding" },
);
