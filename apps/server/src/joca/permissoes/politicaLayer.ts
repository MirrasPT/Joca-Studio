import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { serveParaAssistentes } from "@t3tools/shared/jocaFornecedores";

import * as ProviderInstanceRegistry from "../../provider/ProviderInstanceRegistry.ts";
import { JocaRegisto } from "../assistente/reg/tipos.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import * as Guardados from "../copias/guardados.ts";
import * as JocaPermissoes from "./JocaPermissoes.ts";
import {
  definirDeUmAssistente,
  definirInstanciaServe,
  definirMandaUmAssistente,
  definirParadoPara,
  definirPoliticaDosAssistentes,
  type DeUmAssistente,
  deUmAssistente,
  type InstanciaServe,
  instanciaServe,
  type MandaUmAssistente,
  mandaUmAssistente,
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
    const instancias = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
    const nova: PoliticaDosAssistentes = Effect.fn("politicaDosAssistentes")(
      function* (threadId, driver) {
        const autoridade = yield* assistentes.autoridadeDoFio(threadId);
        if (autoridade.tipo === "nenhuma") return null;
        const parado =
          (autoridade.papel === "bot" || autoridade.papel === "routine") &&
          (yield* permissoes.suspensoEm) !== null;
        if (parado) {
          yield* registo.registar({
            origin: { type: "system" },
            kind: autoridade.papel === "routine" ? "routine" : "stop",
            action:
              autoridade.papel === "routine"
                ? "rotina não correu: está tudo parado"
                : "bot não arrancou: está tudo parado",
            actionKind: null,
            result: "skipped",
            threadId,
            ...(autoridade.assistantId === null ? {} : { assistantId: autoridade.assistantId }),
          });
        }
        const apoiado =
          driver !== "claudeAgent" &&
          (yield* permissoes.outroFornecedorComecou(threadId, autoridade.assistantId));
        return {
          parado,
          // In its sandbox Codex would change files unasked, under a command that relies on them.
          maxRuntimeMode: apoiado ? "approval-required" : permissoes.tetoDoModo(driver),
          environment: yield* permissoes.ambienteDasContas(
            autoridade.environmentId === null ? autoridade.assistantId : null,
          ),
        };
      },
    );
    const parar: ParadoPara = Effect.fn("paradoPara")(function* (threadId) {
      if ((yield* permissoes.suspensoEm) === null) return false;
      return (yield* assistentes.autoridadeDoFio(threadId)).tipo !== "nenhuma";
    });
    const temDono: DeUmAssistente = (threadId) =>
      Effect.map(assistentes.autoridadeDoFio(threadId), ({ tipo }) => tipo !== "nenhuma");
    const manda: MandaUmAssistente = (mensagem) =>
      Effect.map(assistentes.autoridadeDaMensagem(mensagem), ({ tipo }) => tipo !== "nenhuma");
    const serve: InstanciaServe = (instanceId) =>
      instancias
        .getInstance(instanceId)
        .pipe(Effect.map((instancia) => serveParaAssistentes(instancia?.driverKind ?? instanceId)));
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        definirDeUmAssistente(temDono);
        definirPoliticaDosAssistentes(nova);
        definirParadoPara(parar);
        definirInstanciaServe(serve);
        definirMandaUmAssistente(manda);
      }),
      () =>
        Effect.sync(() => {
          if (politicaDosAssistentes() === nova) definirPoliticaDosAssistentes(undefined);
          if (paradoPara() === parar) definirParadoPara(undefined);
          if (instanciaServe() === serve) definirInstanciaServe(undefined);
          if (mandaUmAssistente() === manda) definirMandaUmAssistente(undefined);
          if (deUmAssistente() === temDono) definirDeUmAssistente(undefined);
        }),
    );
  }),
);

export const layer = Layer.merge(layerPolitica, Guardados.layer);
