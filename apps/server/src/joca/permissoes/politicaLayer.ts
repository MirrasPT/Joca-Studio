import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { JocaRegisto } from "../assistente/reg/tipos.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import * as Guardados from "../copias/guardados.ts";
import * as JocaPermissoes from "./JocaPermissoes.ts";
import {
  definirParadoPara,
  definirPoliticaDosAssistentes,
  type ParadoPara,
  paradoPara,
  politicaDosAssistentes,
  type PoliticaDosAssistentes,
} from "./politica.ts";

const layerPolitica = Layer.effectDiscard(
  Effect.gen(function* () {
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const permissoes = yield* JocaPermissoes.JocaPermissoes;
    const registo = yield* JocaRegisto;
    const nova: PoliticaDosAssistentes = Effect.fn("politicaDosAssistentes")(function* (threadId) {
      const autoridade = yield* assistentes.autoridadeDoFio(threadId);
      if (autoridade.tipo === "nenhuma") return null;
      const parado = (yield* permissoes.suspensoEm) !== null;
      if (parado) {
        yield* registo.registar({
          origin: { type: "system" },
          kind: autoridade.papel === "routine" ? "routine" : "stop",
          action:
            autoridade.papel === "routine"
              ? "rotina não correu: está tudo parado"
              : `${autoridade.papel === "bot" ? "bot" : "chat"} não arrancou: está tudo parado`,
          actionKind: null,
          result: "skipped",
          threadId,
          ...(autoridade.assistantId === null ? {} : { assistantId: autoridade.assistantId }),
        });
      }
      return {
        parado,
        environment: yield* permissoes.ambienteDasContas(
          autoridade.environmentId === null ? autoridade.assistantId : null,
        ),
      };
    });
    const parar: ParadoPara = Effect.fn("paradoPara")(function* (threadId) {
      if ((yield* permissoes.suspensoEm) === null) return false;
      return (yield* assistentes.autoridadeDoFio(threadId)).tipo !== "nenhuma";
    });
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        definirPoliticaDosAssistentes(nova);
        definirParadoPara(parar);
      }),
      () =>
        Effect.sync(() => {
          if (politicaDosAssistentes() === nova) definirPoliticaDosAssistentes(undefined);
          if (paradoPara() === parar) definirParadoPara(undefined);
        }),
    );
  }),
);

export const layer = Layer.merge(layerPolitica, Guardados.layer);
