// Joca Studio — U8: «Criar tema» por descrição, pelo mesmo caminho de geração de texto dos títulos.
// Usa o modelo de geração de texto das Definições (Threads → «Text generation model»; por omissão o
// `gpt-6-luna` do Codex com esforço baixo, `contracts/src/settings.ts`) e, se esse não servir, o fallback do `TextGeneration`. A operação é a da
// limpeza do ditado: é a única de texto livre; uma operação nova obrigaria a mexer em cada fornecedor.
import {
  isProviderAvailable,
  isProviderTextGenerationCapable,
  type JocaThemeAdjustment,
  type JocaThemeGenerateInput,
  type JocaThemeGenerateResult,
  JocaThemeGenerationError,
  type ServerProvider,
  type ServerSettings as ServerSettingsValue,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import { TarefaDeTexto } from "../gasto/tarefa.ts";
import { buildJocaThemePrompt, finishJocaThemeReply } from "./themePrompt.ts";

/** Both attempts together; the client gives up a little later. */
export const JOCA_THEME_TIMEOUT = "90 seconds";

export class JocaThemeGeneration extends Context.Service<
  JocaThemeGeneration,
  {
    readonly generate: (
      input: JocaThemeGenerateInput,
    ) => Effect.Effect<JocaThemeGenerateResult, JocaThemeGenerationError>;
  }
>()("t3/joca/temas/JocaThemeGeneration") {}

/** False only when nothing could generate text; a provider still being probed counts as able. */
function hasTextGenerationTarget(
  settings: Pick<ServerSettingsValue, "textGenerators">,
  providers: ReadonlyArray<ServerProvider>,
): boolean {
  return (
    Object.values(settings.textGenerators).some((generator) => generator.enabled) ||
    providers.some(
      (provider) =>
        provider.enabled &&
        isProviderAvailable(provider) &&
        isProviderTextGenerationCapable(provider) &&
        !(
          provider.status === "error" &&
          (!provider.installed || provider.auth.status === "unauthenticated")
        ),
    )
  );
}

const failed = (detail: string) => new JocaThemeGenerationError({ reason: "failed", detail });

const make = Effect.gen(function* () {
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const fileSystem = yield* FileSystem.FileSystem;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  return JocaThemeGeneration.of({
    generate: Effect.fn("JocaThemeGeneration.generate")(
      function* (input) {
        const settings = yield* settingsService.getSettings.pipe(
          Effect.mapError(() => failed("could not read the settings")),
        );
        const providers = yield* providerRegistry.getProviders;
        if (!hasTextGenerationTarget(settings, providers)) {
          return yield* new JocaThemeGenerationError({ reason: "no-provider" });
        }
        // Providers run in a working directory; a theme must not read a checkout.
        const cwd = yield* fileSystem
          .makeTempDirectoryScoped({ prefix: "joca-theme-" })
          .pipe(Effect.mapError(() => failed("could not create a working directory")));
        const prompt = buildJocaThemePrompt(input);
        const ask = textGeneration
          .generateTranscriptionPostProcessing({
            cwd,
            prompt,
            modelSelection: settings.textGenerationModelSelection,
          })
          .pipe(
            Effect.provideService(TarefaDeTexto, { feature: "themes" }),
            Effect.map((generated) => finishJocaThemeReply(generated.transcription)),
            // `decodeJsonReply` (provider-core) words a malformed answer this way: ask again.
            Effect.catchTags({
              TextGenerationError: (error) =>
                error.detail.endsWith("returned invalid structured output.")
                  ? Effect.succeed({ _tag: "Invalid" } as const)
                  : Effect.fail(failed(error.detail)),
            }),
          );
        const first = yield* ask;
        const reply = first._tag === "Valid" ? first : yield* ask;
        if (reply._tag === "Invalid") {
          return yield* new JocaThemeGenerationError({ reason: "invalid-output" });
        }
        const adjustments: ReadonlyArray<JocaThemeAdjustment> =
          first === reply ? reply.adjustments : ["asked-again", ...reply.adjustments];
        return { draft: reply.draft, adjustments };
      },
      Effect.timeoutOrElse({
        duration: JOCA_THEME_TIMEOUT,
        orElse: () => Effect.fail(new JocaThemeGenerationError({ reason: "timeout" })),
      }),
      Effect.scoped,
    ),
  });
});

export const layer = Layer.effect(JocaThemeGeneration, make);
