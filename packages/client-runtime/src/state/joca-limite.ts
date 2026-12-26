// Joca Studio — «Continuar com outro modelo» quando o limite do Claude ou do Codex acaba: quando se oferece e
// com que modelos. A escolha é sempre da pessoa; as rotinas ficam como estão.
import {
  isProviderAvailable,
  type ModelSelection,
  type OrchestrationV2Run,
  type ProjectId,
  type ProviderInteractionMode,
  type RuntimeMode,
  resolveReportedProviderEnabled,
  type ServerProvider,
  type ServerProviderModel,
  type ServerSettings,
} from "@t3tools/contracts";
import { serveParaAssistentes } from "@t3tools/shared/jocaFornecedores";
import {
  latestExecutedRun,
  latestRootProviderFailure,
} from "@t3tools/shared/orchestrationV2ThreadError";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";

import type { ThreadStructure } from "./models.ts";

/**
 * The run to go on from: the last one, stopped by a usage limit, with nothing else waiting on the
 * person. Never one a routine sent, or a retry of one.
 */
export function jocaParadaPeloLimite(
  projection: Pick<
    ThreadStructure,
    "thread" | "runs" | "turnItems" | "messages" | "runtimeRequests"
  >,
): OrchestrationV2Run | null {
  const { thread, runs } = projection;
  if (thread.archivedAt !== null || thread.deletedAt !== null) return null;
  if (projection.runtimeRequests.some((request) => request.status === "pending")) return null;
  const run = latestExecutedRun(runs);
  if (
    run?.status !== "failed" ||
    latestRootProviderFailure(run, projection.turnItems)?.class !== "usage_limit"
  ) {
    return null;
  }
  const seen = new Set<string>();
  for (let source: OrchestrationV2Run | undefined = run; source && !seen.has(source.id);) {
    seen.add(source.id);
    const sent = projection.messages.find((message) => message.id === source!.userMessageId);
    if (sent?.scheduledTaskId !== undefined) return null;
    const before: string | undefined =
      source.manualContinuationOfRunId ??
      source.usageLimitContinuationOfRunId ??
      source.restartContinuationOfRunId;
    source = before === undefined ? undefined : runs.find((candidate) => candidate.id === before);
  }
  return run;
}

export interface JocaContaParaContinuar {
  readonly provider: ServerProvider;
  readonly models: ReadonlyArray<ServerProviderModel>;
}

/**
 * The connected accounts with something left, and their models. One that cannot hold to what the
 * chat is allowed (its permission mode, or planning only) is left out: it would get more.
 */
export function jocaContasParaContinuar(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">;
  readonly projectId: ProjectId | null;
  /** What the stopped run ran on. */
  readonly stopped: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  /** False where the chat cannot move to another kind of agent. */
  readonly canHandOff: boolean;
  /** An assistant's chat only goes on with what an assistant can use. */
  readonly ofAssistant: boolean;
  readonly now: number;
}): ReadonlyArray<JocaContaParaContinuar> {
  const { stopped, now } = input;
  const current = input.providers.find((provider) => provider.instanceId === stopped.instanceId);
  return input.providers.flatMap((provider) => {
    const modes = provider.supportedRuntimeModes;
    if (
      (input.ofAssistant && !serveParaAssistentes(provider.driver)) ||
      !provider.enabled ||
      !provider.installed ||
      provider.status === "error" ||
      provider.status === "disabled" ||
      provider.auth.status === "unauthenticated" ||
      !isProviderAvailable(provider) ||
      !resolveReportedProviderEnabled(input.settings, input.projectId, provider) ||
      (modes !== undefined && modes.length > 0 && !modes.includes(input.runtimeMode)) ||
      (input.interactionMode === "plan" && provider.showInteractionModeToggle === false) ||
      (!input.canHandOff &&
        (current === undefined ||
          provider.driver !== current.driver ||
          provider.continuation?.groupKey !== current.continuation?.groupKey))
    ) {
      return [];
    }
    const sameAccount = provider.instanceId === stopped.instanceId;
    // The limit that stopped it is the whole account's unless its usage says it is one model's.
    if (sameAccount && exhaustedUsageWindow(provider, now, stopped.model) === undefined) return [];
    const models = provider.models.filter(
      (model) =>
        !(sameAccount && model.slug === stopped.model) &&
        exhaustedUsageWindow(provider, now, model.slug) === undefined,
    );
    return models.length === 0 ? [] : [{ provider, models }];
  });
}
