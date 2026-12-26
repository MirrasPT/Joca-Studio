import {
  type JocaSpendFeature,
  type JocaSpendUnits,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProviderTurn,
  type ScheduledTaskId,
} from "@t3tools/contracts";
import { accountBilling, providerBilling } from "@t3tools/shared/jocaGasto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import { forkParked } from "../../serverActivation.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as JocaRotinas from "../assistente/rotinas/JocaRotinas.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import { juntarAntigos } from "./arquivo.ts";
import { fusoDaPessoa } from "./dias.ts";
import { JocaGasto } from "./JocaGasto.ts";
import * as Longas from "./longas.ts";
import * as Origem from "./origem.ts";
import * as Travao from "./travao.ts";

const ENDED: ReadonlySet<OrchestrationV2ProviderTurn["status"]> = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
]);

/** Everything the turn used, with the work of its subagents and compactions. */
export function unitsOf({
  turnTokenUsage: usage,
}: Pick<OrchestrationV2ProviderTurn, "turnTokenUsage">): JocaSpendUnits {
  if (usage === undefined) return {};
  const { otherUsage } = usage;
  const together = (field: "inputTokens" | "outputTokens" | "cachedInputTokens") => {
    const own = usage[field];
    const others = otherUsage?.[field];
    return own === undefined && others === undefined ? {} : { [field]: (own ?? 0) + (others ?? 0) };
  };
  return {
    ...together("inputTokens"),
    ...together("outputTokens"),
    ...together("cachedInputTokens"),
  };
}

export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const assistentes = yield* JocaAssistentes.JocaAssistentes;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const gasto = yield* JocaGasto;
  const sql = yield* SqlClient.SqlClient;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const travao = yield* Travao.make;
  const rotinas = yield* JocaRotinas.JocaRotinas;
  const origemDe = yield* Origem.make;
  const longas = yield* Longas.make;
  /** Where the turns still running came from: they report many times. */
  const emCurso = new Map<string, Origem.Origem>();

  const handleEvent = (event: OrchestrationV2DomainEvent): Effect.Effect<void> => {
    if (event.type !== "provider-turn.updated") return Effect.void;
    const turn = event.payload;
    const ended = ENDED.has(turn.status);
    if (turn.startedAt === null || turn.promptDropped === true) return Effect.void;
    // A command the provider ran by itself: no model worked.
    if (turn.turnTokenUsage?.localCommand === true) return Effect.void;
    const units = unitsOf(turn);
    const counted = units.inputTokens !== undefined || units.outputTokens !== undefined;
    // A subagent inside the provider without counts of its own: its parent's turn has them.
    if (turn.runAttemptId === null && units.inputTokens === undefined) return Effect.void;
    return Effect.gen(function* () {
      const { threadId } = event;
      const known = emCurso.get(turn.id);
      if (known !== undefined && !ended && !counted) return;
      const origin = known ?? (yield* origemDe(threadId, event.runId ?? null));
      const { routine } = origin;
      if (ended) emCurso.delete(turn.id);
      else {
        emCurso.set(turn.id, origin);
        // Only the brake on routines needs to know before the end.
        if (routine === null) return;
        yield* longas.vigiar(origin);
        if (!counted) return;
      }
      const shell = yield* threads.getThreadShell(threadId);
      const instanceId =
        event.providerInstanceId ??
        origin.run?.providerInstanceId ??
        shell?.modelSelection.instanceId;
      const authority = yield* assistentes.autoridadeDoFio(origin.threadId);
      const assistantId =
        authority.tipo === "assistente" ? (authority.assistantId ?? undefined) : undefined;
      const assistant =
        assistantId === undefined
          ? null
          : yield* assistentes.obter(assistantId).pipe(Effect.orElseSucceed(() => null));
      const feature: JocaSpendFeature =
        routine !== null
          ? "routine"
          : authority.tipo === "assistente"
            ? authority.papel === "bot"
              ? "bot"
              : "assistant"
            : shell?.bot !== undefined
              ? "bot"
              : "chat";
      const costUsd = turn.turnTokenUsage?.costUsd ?? 0;
      yield* gasto.recordUsage({
        usageId: `provider-turn:${turn.id}`,
        feature,
        billing: accountBilling(
          turn.turnTokenUsage?.account,
          providerBilling(yield* providers.getProviders, instanceId),
        ),
        provider: instanceId ?? "unknown",
        model:
          turn.model ??
          origin.run?.modelSelection.model ??
          shell?.modelSelection.model ??
          "unknown",
        ...(turn.completedAt === null ? {} : { occurredAt: DateTime.formatIso(turn.completedAt) }),
        ...(assistantId === undefined ? {} : { assistantId }),
        ...(assistant === null ? {} : { assistantName: assistant.name }),
        ...(routine === null
          ? {}
          : {
              routineId: routine.id,
              // An alarm already gone from the list keeps the name of its chat.
              routineName: routine.task?.title ?? shell?.title ?? routine.id,
            }),
        ...(origin.startedByRoutine && origin.root !== undefined ? { runId: origin.root.id } : {}),
        threadId,
        units,
        ...(costUsd > 0 ? { amountMicros: Math.round(costUsd * 1_000_000), currency: "USD" } : {}),
        ...(ended ? {} : { provisional: true }),
      });
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("JocaGastoMotor could not record provider turn", {
          turnId: turn.id,
          cause,
        }),
      ),
    );
  };

  const verificar = (routineId: ScheduledTaskId) =>
    travao
      .verificar(routineId, origemDe)
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Routine spend check failed", { routineId, cause }),
        ),
      );

  const start = Effect.fn("JocaGastoMotor.start")(function* () {
    yield* forkParked(
      rotinas.avisarParagensEmFalta.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not tell about a stopped routine", { cause }),
        ),
      ),
    );
    yield* forkParked(
      gasto.events.pipe(
        Stream.runForEach((event) =>
          event.type === "joca.usage.recorded" && event.routineId !== undefined
            ? verificar(event.routineId)
            : Effect.void,
        ),
      ),
    );
    yield* forkParked(Stream.runForEach(orchestrator.streamDomainEvents, handleEvent));
    yield* forkParked(
      settingsService.getSettings.pipe(
        Effect.flatMap((settings) => juntarAntigos(sql, fusoDaPessoa(settings))),
        Effect.catchCause((cause) => Effect.logWarning("Could not join old spend", { cause })),
        Effect.repeat(Schedule.spaced("1 day")),
      ),
    );
  });

  return { start, handleEvent, verificar };
});
