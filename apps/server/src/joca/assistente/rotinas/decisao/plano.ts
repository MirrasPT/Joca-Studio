// JOCA: ROT — o modelo do plano do dono, para onde o modelo de decisão cai sem chave ou com erro.
// Caminho dos temas e da memória (JocaThemeGeneration.ts:62-100): a única operação de texto livre
// do TextGeneration, numa pasta temporária, com a resposta JSON dentro do campo `transcription`.
import {
  isProviderAvailable,
  isProviderTextGenerationCapable,
  jocaPersonSettings,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import { resolveJocaFastModelSelection } from "@t3tools/shared/jocaGasto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import * as ProviderRegistry from "../../../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../../../serverSettings.ts";
import * as TextGeneration from "../../../../textGeneration/TextGeneration.ts";
import { TarefaDeTexto } from "../../../gasto/tarefa.ts";
import type { PedidoDeDecisao } from "../tipos.ts";
import { erroDoAdaptador, lerRespostasDeTexto, respostasOuFalha, textoParaLlm } from "./pedido.ts";

export const JOCA_HAIKU = "claude-haiku-5-5";
const JOCA_PLANO_TEMPO = "60 seconds";

/** Haiku on the first Claude that is on and can generate text; else the settings' text model. */
export function modeloDoPlano(
  providers: ReadonlyArray<ServerProvider>,
  textGenerationModelSelection: ModelSelection,
): ModelSelection {
  const claude = providers.find(
    (provider) =>
      provider.driver === "claudeAgent" &&
      provider.enabled &&
      isProviderAvailable(provider) &&
      isProviderTextGenerationCapable(provider),
  );
  return claude === undefined
    ? textGenerationModelSelection
    : { instanceId: claude.instanceId, model: JOCA_HAIKU };
}

export const decidirPeloPlano = Effect.fn("decidirPeloPlano")(
  function* (pedido: PedidoDeDecisao) {
    const settings = yield* ServerSettings.ServerSettingsService.use((s) => s.getSettings).pipe(
      Effect.mapError(() => erroDoAdaptador("plano", "sem-modelo")),
    );
    const providers = yield* ProviderRegistry.ProviderRegistry.use((r) => r.getProviders);
    const cwd = yield* FileSystem.FileSystem.use((fs) =>
      fs.makeTempDirectoryScoped({ prefix: "joca-decisao-" }),
    ).pipe(Effect.mapError(() => erroDoAdaptador("plano", "sem-modelo")));
    const chosenFast = jocaPersonSettings(settings.jocaPerson).jocaFastModel;
    const modelSelection =
      chosenFast !== null
        ? resolveJocaFastModelSelection(settings, providers)
        : modeloDoPlano(providers, settings.textGenerationModelSelection);
    const gerado = yield* TextGeneration.TextGeneration.use((t) =>
      t.generateTranscriptionPostProcessing({
        cwd,
        prompt: [
          "Put the JSON object in the transcription field, written as a string.",
          textoParaLlm(pedido),
        ].join("\n"),
        modelSelection,
      }),
    ).pipe(
      Effect.provideService(TarefaDeTexto, {
        feature: "decision",
        ...(pedido.routineId === undefined ? {} : { routineId: pedido.routineId }),
      }),
      Effect.mapError(() => erroDoAdaptador("plano", "forma")),
    );
    return yield* respostasOuFalha(
      "plano",
      lerRespostasDeTexto(pedido.perguntas, gerado.transcription),
    );
  },
  Effect.timeoutOrElse({
    duration: JOCA_PLANO_TEMPO,
    orElse: () => Effect.fail(erroDoAdaptador("plano", "tempo")),
  }),
  Effect.scoped,
);
