import {
  JocaBotPromoteResult,
  OrchestratorMcpFailure,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { botOcupado } from "@t3tools/shared/jocaBots";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as SqlClient from "effect/sql/SqlClient";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { newCommandId } from "../../mcp/threadAccess.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { botsLancadosDe } from "./consulta.ts";
import { promover } from "./JocaBots.ts";
import { JocaBotsRemotos } from "./remotos.ts";
import { resolvido, resultadosDoBot, textoFinal } from "./resultado.ts";

/** Enough for a machine that was away for days; each sweep sends them all again. */
const RESULTADOS_MAX = 20;

const PromoteTool = Tool.make("joca_bot_promote", {
  description:
    "Turn one of this chat's bots into a chat of its own in the sidebar. Only when the user asks. It cannot be undone, and the bot stops acting for this chat. A stopped subagent opens as a copy.",
  parameters: Schema.Struct({ threadId: ThreadId }),
  success: JocaBotPromoteResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService,
    SecureRandom.SecureRandom,
  ],
})
  .annotate(Tool.Title, "Turn a bot into a chat")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromLaunchedThreads);

export const EstadoNoPar = Schema.Struct({
  threadId: ThreadId,
  /** `gone`: deleted there, or archived or made a chat with nothing left to hand over. */
  state: Schema.Literals(["gone", "going", "waiting", "ended"]),
  title: Schema.String,
  /** With `ended`, as are the rest. */
  projectId: Schema.optional(ProjectId),
  runId: Schema.optional(RunId),
  outcome: Schema.optional(Schema.Literals(["completed", "interrupted", "failed", "cancelled"])),
  text: Schema.optional(Schema.String),
  /** Everything owed to its launcher, oldest first; the last is `runId`. Absent from older peers. */
  results: Schema.optional(
    Schema.Array(
      Schema.Struct({
        runId: RunId,
        outcome: Schema.Literals(["completed", "interrupted", "failed", "cancelled"]),
        requestedAt: Schema.String,
        /** When each thing it answers was asked for, by the clock there. Absent from older peers. */
        requests: Schema.optional(Schema.Array(Schema.String)),
        stoppedByUser: Schema.Boolean,
      }),
    ),
  ),
  /** What it left running and is not waiting for, such as a dev server. */
  leftRunning: Schema.optional(Schema.Array(Schema.String)),
  /** More is still to come after `results`. */
  working: Schema.optional(Schema.Boolean),
  promoted: Schema.optional(Schema.Boolean),
});
export type EstadoNoPar = typeof EstadoNoPar.Type;
export const EstadosNoPar = Schema.Struct({
  bots: Schema.Array(EstadoNoPar),
  /** The time there as it answered: its clock may be off from the caller's. */
  now: Schema.optional(Schema.String),
  /** With no `threadIds`: the live bots the calling environment launched here. */
  launched: Schema.optional(
    Schema.Array(
      Schema.Struct({
        threadId: ThreadId,
        launcherThreadId: ThreadId,
        title: Schema.String,
        ofAssistant: Schema.Boolean,
      }),
    ),
  ),
});

const PeerTool = Tool.make("joca_bot_peer", {
  description:
    "How the bots a linked environment launched here are doing, and what they answered. Without threadIds, lists them.",
  parameters: Schema.Struct({
    threadIds: Schema.Array(ThreadId).check(Schema.isMaxLength(50)),
  }),
  success: EstadosNoPar,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService,
    SqlClient.SqlClient,
    JocaBotsRemotos,
  ],
})
  .annotate(Tool.Title, "Read a linked environment's bots")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.linkedCallersOnly);

export const BotParado = Schema.Struct({ threadId: ThreadId });
const StopTool = Tool.make("joca_bot_stop", {
  description:
    "Stop a bot a linked environment launched here, and every bot under it. For when the chat that launched it was deleted.",
  parameters: Schema.Struct({ threadId: ThreadId }),
  success: BotParado,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [McpInvocationContext.McpInvocationContext, ThreadManagementService],
})
  .annotate(Tool.Title, "Stop a linked environment's bot")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.linkedCallersOnly);

export const toolkit = Toolkit.make(PromoteTool, PeerTool, StopTool);

type Parar = (threadId: ThreadId) => Effect.Effect<void, { readonly message: string }>;
// The engine follows the bots on yet other machines, so it is the one that stops them all.
let pararPeloMotor: Parar = () => Effect.fail({ message: "The bots are not up yet." });
export const definirParar = (novo: Parar) => {
  pararPeloMotor = novo;
};

const recusado = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });

export const handlersLayer = McpToolAccess.toLayer(
  toolkit,
  Effect.succeed({
    joca_bot_promote: McpToolAccess.actsAsCaller(({ threadId }) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const { thread: own } = yield* McpInvocationContext.requireThreadScope(scope, "This tool");
        const threads = yield* ThreadManagementService;
        const ler = (id: ThreadId) =>
          threads.getThreadShell(id).pipe(
            Effect.tapError((cause) =>
              Effect.logWarning("A thread could not be read to promote a bot", {
                threadId: id,
                cause,
              }),
            ),
            Effect.mapError(
              () =>
                new OrchestratorMcpFailure({
                  code: "orchestration_error",
                  message: "Could not read that thread. Retry in a moment.",
                }),
            ),
          );
        const eu = yield* ler(own.threadId);
        if (
          !McpInvocationContext.hiddenFromLaunchedThreads() ||
          scope.jocaRotina === true ||
          eu === null ||
          (eu.bot !== undefined && eu.bot.promotedAt === null)
        ) {
          return yield* recusado("A bot or a routine cannot turn a bot into a chat.");
        }
        const alvo = yield* ler(threadId);
        const meu =
          alvo !== null &&
          (alvo.bot === undefined
            ? alvo.lineage.parentThreadId === own.threadId
            : alvo.bot.launcher.environmentId === null &&
              alvo.bot.launcher.threadId === own.threadId);
        if (!meu) return yield* recusado("Only this chat's own bots, on this machine.");
        const requestId = yield* newCommandId();
        return yield* promover({ threadId, requestId, by: "agent" }).pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                code: error.reason === "io" ? "orchestration_error" : "invalid_request",
                message: error.detail,
              }),
          ),
        );
      }),
    ),
    joca_bot_peer: McpToolAccess.reads(({ threadIds }) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const sender = scope.client?.linked === true ? scope.client.senderThread : undefined;
        if (sender === undefined) {
          return yield* recusado("Only a linked environment reads the bots it launched here.");
        }
        const threads = yield* ThreadManagementService;
        const falhou = (error: { readonly message: string }) =>
          new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message });
        if (threadIds.length === 0) {
          const launched = yield* botsLancadosDe(
            yield* SqlClient.SqlClient,
            sender.environmentId,
          ).pipe(Effect.mapError(falhou));
          return { bots: [], launched };
        }
        const bots = yield* Effect.forEach(
          threadIds,
          (
            threadId,
          ): Effect.Effect<
            ReadonlyArray<EstadoNoPar>,
            never,
            ThreadManagementService | SqlClient.SqlClient | JocaBotsRemotos
          > =>
            Effect.gen(function* () {
              const shell = yield* threads.getThreadShell(threadId);
              const estado = { threadId, title: shell?.title ?? "" };
              const gone = { ...estado, title: "", state: "gone" } satisfies EstadoNoPar;
              if (
                shell?.bot === undefined ||
                shell.bot.launcher.environmentId !== sender.environmentId ||
                shell.deletedAt !== null
              ) {
                return gone;
              }
              const promoted = shell.bot.promotedAt !== null;
              const { resultados, porAcabar, ligado } = yield* resultadosDoBot(
                { ...shell, bot: shell.bot },
                false,
                resolvido,
              );
              const ultimo = resultados.at(-1);
              if (ultimo !== undefined) {
                return {
                  ...estado,
                  state: "ended",
                  projectId: shell.projectId,
                  runId: ultimo.runId,
                  outcome: ultimo.outcome,
                  text: yield* textoFinal(threadId, ultimo.runId),
                  results: resultados.slice(-RESULTADOS_MAX).map((resultado) => ({
                    runId: resultado.runId,
                    outcome: resultado.outcome,
                    requestedAt: DateTime.formatIso(resultado.pedidas[0]),
                    requests: resultado.pedidas.map(DateTime.formatIso),
                    stoppedByUser: resultado.paradoPelaPessoa,
                  })),
                  leftRunning: ligado,
                  working: porAcabar.length > 0,
                  promoted,
                } satisfies EstadoNoPar;
              }
              if (
                (promoted && porAcabar.length === 0) ||
                (shell.archivedAt !== null && !botOcupado(shell))
              ) {
                return gone;
              }
              return {
                ...estado,
                state: shell.pendingRuntimeRequest === null ? "going" : "waiting",
                promoted,
              } satisfies EstadoNoPar;
            }).pipe(
              Effect.map((estado) => [estado]),
              // One that cannot be read now is asked for again; the others do not wait for it.
              Effect.catch((cause) =>
                Effect.logWarning("Could not read a bot for the machine that launched it", {
                  threadId,
                  cause,
                }).pipe(Effect.as([])),
              ),
            ),
          { concurrency: 4 },
        );
        return { bots: bots.flat(), now: DateTime.formatIso(yield* DateTime.now) };
      }),
    ),
    joca_bot_stop: McpToolAccess.writesThreads(
      ({ threadId }) => [threadId],
      ({ threadId }) =>
        Effect.gen(function* () {
          const scope = yield* McpInvocationContext.McpInvocationContext;
          const sender = scope.client?.linked === true ? scope.client.senderThread : undefined;
          const threads = yield* ThreadManagementService;
          const falhou = (error: { readonly message: string }) =>
            new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message });
          const shell = yield* threads.getThreadShell(threadId).pipe(Effect.mapError(falhou));
          if (
            sender === undefined ||
            shell?.bot === undefined ||
            shell.bot.promotedAt !== null ||
            shell.bot.launcher.environmentId !== sender.environmentId ||
            shell.bot.launcher.threadId !== sender.threadId
          ) {
            return yield* recusado(
              "Only the linked environment that launched a bot here stops it.",
            );
          }
          yield* pararPeloMotor(threadId).pipe(Effect.mapError(falhou));
          return { threadId };
        }),
    ),
  }),
);
