import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type {
  ChatAttachment,
  JocaSpendBilling,
  ModelSelection,
  ProjectId,
  ProviderInstanceId,
  ServerProvider,
} from "@t3tools/contracts";
import {
  isProviderAvailable,
  isProviderTextGenerationCapable,
  resolveProjectProviderInstanceEnabled,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import { fallbackTextGenerationModelSelection } from "@t3tools/shared/serverSettings";
import { accountBilling, providerBilling } from "@t3tools/shared/jocaGasto";
import { medir, type TetoAtingido } from "../joca/gasto/conta.ts";
import { JocaGasto } from "../joca/gasto/JocaGasto.ts";
import { TarefaDeTexto } from "../joca/gasto/tarefa.ts";
import * as ServerSettings from "../serverSettings.ts";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import { TextGenerationError } from "@t3tools/contracts";

import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as ThreadTitleLinks from "./ThreadTitleLinks.ts";
import * as TextGenerators from "./TextGenerators.ts";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";

export type {
  BranchNameGenerationInput,
  BranchNameGenerationResult,
  CommitMessageGenerationInput,
  CommitMessageGenerationResult,
  PrContentGenerationInput,
  PrContentGenerationResult,
  ReviewGuideGenerationInput,
  ReviewGuideGenerationResult,
  ThreadTitleGenerationInput,
  ThreadTitleGenerationResult,
  TranscriptionPostProcessingInput,
  TranscriptionPostProcessingResult,
} from "@t3tools/provider-core/server/textGeneration";

export class TextGeneration extends Context.Service<TextGeneration, ProviderTextGeneration>()(
  "t3/textGeneration/TextGeneration",
) {}

type TextGenerationOp =
  | "generateCommitMessage"
  | "generatePrContent"
  | "generateBranchName"
  | "generateThreadTitle"
  | "generateReviewGuide"
  | "generateTranscriptionPostProcessing";

const resolveInstance = (
  registry: ProviderInstanceRegistry.ProviderInstanceRegistry["Service"],
  operation: TextGenerationOp,
  instanceId: ProviderInstanceId,
): Effect.Effect<ProviderInstance["textGeneration"], TextGenerationError> =>
  registry.getInstance(instanceId).pipe(
    Effect.flatMap((instance) =>
      instance
        ? Effect.succeed(instance.textGeneration)
        : Effect.fail(
            new TextGenerationError({
              operation,
              detail: `No provider instance registered for id '${instanceId}'.`,
            }),
          ),
    ),
  );

const imagesIn = (attachments: ReadonlyArray<ChatAttachment> | undefined) =>
  attachments?.filter(({ type }) => type === "image").length ?? 0;

/** @public */
export const make = Effect.gen(function* () {
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const sourceControl = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const installationGate = yield* ProviderInstallationGate.ProviderInstallationGate;
  const textGenerators = yield* TextGenerators.TextGenerators;
  const gasto = yield* JocaGasto;
  const random = yield* SecureRandom.SecureRandom;
  /** Every generation goes through the ledger, and a paid one through the monthly cap. */
  const measured = Effect.fnUntraced(function* <A>(
    { instanceId, model }: ModelSelection,
    billing: JocaSpendBilling,
    images: number,
    generation: Effect.Effect<A, TextGenerationError>,
  ) {
    const id = yield* random.uuidV4().pipe(Effect.orDie);
    return yield* medir(
      gasto,
      {
        ...(yield* TarefaDeTexto),
        usageId: `text:${id}`,
        billing,
        provider: instanceId,
        model,
      },
      generation,
      images > 0 ? { images } : {},
    );
  });
  /** The first other model that can do this now. */
  const standIn = Effect.fnUntraced(function* (
    operation: TextGenerationOp,
    projectId: ProjectId | null | undefined,
    providers: ReadonlyArray<ServerProvider>,
    accepts: (provider: ServerProvider, model: string) => boolean,
  ) {
    const settings = yield* serverSettings.getSettings.pipe(
      Effect.mapError(
        (cause) =>
          new TextGenerationError({
            operation,
            detail: "Could not read fallback model settings.",
            cause,
          }),
      ),
    );
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    return fallbackTextGenerationModelSelection(
      settings.providerInstances,
      (instanceId, _driver, model) => {
        const provider = providers.find((candidate) => candidate.instanceId === instanceId);
        return (
          provider?.enabled === true &&
          accepts(provider, model) &&
          resolveProjectProviderInstanceEnabled(settings, projectId ?? null, instanceId) &&
          provider.installed &&
          provider.auth.status !== "unauthenticated" &&
          provider.status !== "error" &&
          isProviderAvailable(provider) &&
          isProviderTextGenerationCapable(provider) &&
          provider.models.find((candidate) => candidate.slug === model)?.supportsTextGeneration !==
            false &&
          !exhaustedUsageWindow(provider, now, model)
        );
      },
      { defaultModelSelection: settings.defaultModelSelection },
    );
  });
  const generate = Effect.fn("TextGeneration.generate")(function* <A>(
    operation: TextGenerationOp,
    selection: ModelSelection,
    projectId: ProjectId | null | undefined,
    images: number,
    invoke: (
      service: ProviderTextGeneration,
      modelSelection: ModelSelection,
    ) => Effect.Effect<A, TextGenerationError>,
  ) {
    const textGenerator = yield* textGenerators.runner(selection.instanceId);
    const rejectedId = selection.instanceId;
    const instances = yield* registry.listInstances;
    const readSnapshots = Effect.forEach(instances, (instance) => instance.snapshot.getSnapshot);
    const investigates = (instanceId: string) =>
      instances.some(
        (instance) => instance.instanceId === instanceId && instance.investigatesCheckout === true,
      );
    const onProvider = (chosen: ModelSelection, billing: JocaSpendBilling) =>
      measured(
        chosen,
        billing,
        images,
        installationGate.execute(
          chosen.instanceId,
          resolveInstance(registry, operation, chosen.instanceId).pipe(
            Effect.flatMap((service) => invoke(service, chosen)),
          ),
        ),
      );
    const failOverCap = (cause: TetoAtingido) =>
      Effect.fail(new TextGenerationError({ operation, detail: cause.message, cause }));
    const overCap = Effect.fnUntraced(function* (cause: TetoAtingido) {
      // Cleaning and translating go out as they were written, rather than through another model.
      if (cause.fallbackToFree && operation !== "generateTranscriptionPostProcessing") {
        const snapshots = yield* readSnapshots;
        const onPlan = yield* standIn(
          operation,
          projectId,
          snapshots,
          ({ instanceId }) =>
            providerBilling(snapshots, instanceId) === "plan" &&
            (operation !== "generateReviewGuide" || investigates(instanceId)),
        );
        if (onPlan !== null) {
          return yield* onProvider(onPlan, "plan").pipe(
            Effect.catchTags({ TetoAtingido: failOverCap }),
          );
        }
      }
      return yield* failOverCap(cause);
    });
    if (textGenerator !== undefined && operation !== "generateReviewGuide") {
      return yield* measured(
        selection,
        accountBilling(yield* textGenerators.account(selection.instanceId), "paid"),
        images,
        invoke(TextGenerationOperations.fromRunner("TextGenerator", textGenerator), selection),
      ).pipe(Effect.catchTags({ TetoAtingido: overCap }));
    }
    const snapshots = yield* readSnapshots;
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const selected = snapshots.find((provider) => provider.instanceId === selection.instanceId);
    const selectedDisabled = selected?.enabled === false;
    // A review guide reaches a text generator or non-investigating agent only through a fallback.
    const cannotInvestigate =
      operation === "generateReviewGuide" &&
      (textGenerator !== undefined ||
        (selected !== undefined && !investigates(selected.instanceId)));
    // Only a failed probe counts: a pending one is also not installed yet.
    const unusable =
      cannotInvestigate ||
      selectedDisabled ||
      (selected?.enabled === true &&
        (!isProviderTextGenerationCapable(selected) ||
          selected.models.find((model) => model.slug === selection.model)
            ?.supportsTextGeneration === false ||
          (selected.status === "error" &&
            (!selected.installed || selected.auth.status === "unauthenticated"))));
    if (unusable || exhaustedUsageWindow(selected, now, selection.model)) {
      const rejected = selection;
      const fallbackWhere = (sameInstance: boolean) =>
        standIn(
          operation,
          projectId,
          snapshots,
          ({ instanceId }, model) =>
            (sameInstance ? model !== rejected.model : instanceId !== rejected.instanceId) &&
            (operation !== "generateReviewGuide" || investigates(instanceId)),
        );
      // Another instance first; the rejected instance's other models only when none qualifies.
      selection = (yield* fallbackWhere(false)) ?? (yield* fallbackWhere(true)) ?? selection;
    }
    if (cannotInvestigate && selection.instanceId === rejectedId) {
      return yield* new TextGenerationError({
        operation,
        detail:
          "Review guides need a coding agent that can read the checkout. None is ready. Pick Codex or Claude as the review guide model in Settings → Source control & issues.",
      });
    }
    if (selectedDisabled && selection.instanceId === selected.instanceId) {
      return yield* new TextGenerationError({
        operation,
        detail:
          "No text generation provider is available. Enable a provider that can generate text in Settings → Providers.",
      });
    }
    if (
      selected?.status === "error" &&
      selected.auth.status === "unauthenticated" &&
      selection.instanceId === selected.instanceId
    ) {
      return yield* new TextGenerationError({
        operation,
        detail:
          "No provider that can generate text is signed in. Sign in to one in Settings → Intelligence.",
      });
    }
    return yield* onProvider(selection, providerBilling(snapshots, selection.instanceId)).pipe(
      Effect.catchTags({ TetoAtingido: overCap }),
    );
  });
  return TextGeneration.of({
    generateCommitMessage: Effect.fn("TextGeneration.generateCommitMessage")(function (input) {
      return generate(
        "generateCommitMessage",
        input.modelSelection,
        input.projectId,
        0,
        (service, modelSelection) => service.generateCommitMessage({ ...input, modelSelection }),
      );
    }),
    generatePrContent: Effect.fn("TextGeneration.generatePrContent")(function (input) {
      return generate(
        "generatePrContent",
        input.modelSelection,
        input.projectId,
        0,
        (service, modelSelection) => service.generatePrContent({ ...input, modelSelection }),
      );
    }),
    generateBranchName: Effect.fn("TextGeneration.generateBranchName")(function (input) {
      return generate(
        "generateBranchName",
        input.modelSelection,
        input.projectId,
        imagesIn(input.attachments),
        (service, modelSelection) => service.generateBranchName({ ...input, modelSelection }),
      );
    }),
    generateReviewGuide: Effect.fn("TextGeneration.generateReviewGuide")(function (input) {
      return generate(
        "generateReviewGuide",
        input.modelSelection,
        input.projectId,
        0,
        (service, modelSelection) => service.generateReviewGuide({ ...input, modelSelection }),
      );
    }),
    generateTranscriptionPostProcessing: Effect.fn(
      "TextGeneration.generateTranscriptionPostProcessing",
    )(function (input) {
      return generate(
        "generateTranscriptionPostProcessing",
        input.modelSelection,
        null,
        input.jocaInlineImages?.length ?? 0,
        (service, modelSelection) =>
          service.generateTranscriptionPostProcessing({ ...input, modelSelection }),
      );
    }),
    generateThreadTitle: Effect.fn("TextGeneration.generateThreadTitle")(function (input) {
      return generate(
        "generateThreadTitle",
        input.modelSelection,
        input.projectId,
        imagesIn(input.attachments),
        (textGeneration, modelSelection) =>
          Effect.gen(function* () {
            const linkedContext =
              input.linkedContext ??
              (yield* ThreadTitleLinks.resolveThreadTitleLinks(input).pipe(
                Effect.provideService(
                  SourceControlProviderRegistry.SourceControlProviderRegistry,
                  sourceControl,
                ),
              ));
            return yield* textGeneration.generateThreadTitle({
              ...input,
              linkedContext,
              modelSelection,
            });
          }),
      );
    }),
  });
});

export const layer = Layer.effect(TextGeneration, make).pipe(
  Layer.provideMerge(TextGenerators.layer),
);
