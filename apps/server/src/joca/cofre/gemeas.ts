// Joca Studio — duas máquinas com o mesmo cofre aberto (uma cópia reposta, uma mudança parada à força). Só avisa e
// diz qual é qual: quem escolhe é a pessoa, e nada se apaga.
import type { EnvironmentId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type { CopiaDoCofre, EnviarMudanca } from "./mudanca.ts";
import type { CofreGuardado } from "./tipos.ts";

/** Asking every linked machine is not free, and nothing here is urgent. */
const INTERVALO_MS = 10 * 60 * 1000;

export const copiaDe = (cofre: CofreGuardado): CopiaDoCofre => {
  const itens = [...cofre.cartoes, ...(cofre.itens ?? [])];
  const mudancas = [
    Date.parse(cofre.criadoEm),
    ...cofre.logins.map(({ updatedAt }) => updatedAt),
    ...itens.map(({ updatedAt }) => Date.parse(updatedAt)),
  ];
  return {
    entradas: cofre.logins.length + itens.length,
    mudadoEm: DateTime.formatIso(
      DateTime.makeUnsafe(mudancas.reduce((maior, um) => Math.max(maior, um), 0)),
    ),
  };
};

export const fazerGemeas = (casa: {
  /** The vault this machine keeps, when it is not on its way in or out. */
  readonly cofre: () => CofreGuardado | null;
  readonly enviar: EnviarMudanca;
  readonly ligadas: Effect.Effect<ReadonlyArray<EnvironmentId>>;
  readonly avisar: (maquina: EnvironmentId, la: CopiaDoCofre) => Effect.Effect<void>;
  readonly acabou: (maquina: EnvironmentId) => Effect.Effect<void>;
}) => {
  const gemeas = new Map<EnvironmentId, CopiaDoCofre>();
  let perguntadoEm = Number.NEGATIVE_INFINITY;

  /** Null: it did not answer, or cannot right now, so nothing new is known. */
  const perguntar = (maquina: EnvironmentId, cofreId: string) =>
    casa
      .enviar(maquina, { op: "quem-tem", cofreId })
      .pipe(
        Effect.map((resposta) =>
          resposta === null || resposta.estado === "ocupada"
            ? null
            : resposta.estado === "ativa"
              ? (resposta.copia ?? false)
              : false,
        ),
      );

  const esquecer = Effect.fn("JocaCofre.esquecerGemea")(function* (maquina: EnvironmentId) {
    if (gemeas.delete(maquina)) yield* casa.acabou(maquina);
  });

  const varrer = Effect.gen(function* () {
    const agora = yield* Clock.currentTimeMillis;
    if (agora - perguntadoEm < INTERVALO_MS) return;
    perguntadoEm = agora;
    const cofre = casa.cofre();
    const ligadas = cofre === null ? [] : yield* casa.ligadas;
    for (const maquina of Array.from(gemeas.keys())) {
      if (!ligadas.includes(maquina)) yield* esquecer(maquina);
    }
    if (cofre === null) return;
    const respostas = yield* Effect.forEach(
      ligadas,
      (maquina) =>
        perguntar(maquina, cofre.cofreId).pipe(Effect.map((copia) => ({ maquina, copia }))),
      { concurrency: 4 },
    );
    // It may have left while the others answered.
    if (casa.cofre()?.cofreId !== cofre.cofreId) return;
    for (const { copia, maquina } of respostas) {
      if (copia === null) continue;
      if (copia === false) {
        yield* esquecer(maquina);
        continue;
      }
      const nova = !gemeas.has(maquina);
      gemeas.set(maquina, copia);
      if (nova) yield* casa.avisar(maquina, copia);
    }
  });

  /** Is it choosing a machine too, or already using this one? Then both would end with none. */
  const cruzada = (maquina: EnvironmentId, deste: EnvironmentId) =>
    casa
      .enviar(maquina, { op: "quem-tem", cofreId: "", de: deste })
      .pipe(Effect.map((resposta) => resposta?.estado === "ocupada"));

  return { varrer, perguntar, cruzada, esquecer, atual: () => [...gemeas][0] ?? null };
};
