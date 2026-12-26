import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import { rotinaDoPedido } from "../assistente/rotinas/dono.ts";

/** Who asked for a run: follows subagents and bots back to what a person or a routine started. */
export const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;

  const quemLancou = Effect.fnUntraced(function* (child: ThreadId) {
    const shell = yield* threads.getThreadShell(child);
    if (shell === null) return null;
    const { bot, lineage } = shell;
    if (bot !== undefined && bot.promotedAt === null) {
      const { environmentId, threadId } = bot.launcher;
      if (environmentId !== null) return null;
      if (bot.launcherRunId !== undefined) return { threadId, runId: bot.launcherRunId };
      // Without it there is only the moment: the run that had started last by then. A queued
      // message is a run already asked for that has done nothing yet.
      const { runs } = yield* threads.getThreadRecords(threadId, ["runs"]);
      const launchedAt = Date.parse(bot.launchedAt);
      const run = runs
        .flatMap(({ id, startedAt }) => {
          const at = startedAt === null ? Infinity : DateTime.toEpochMillis(startedAt);
          return at <= launchedAt ? [{ id, at }] : [];
        })
        .toSorted((a, b) => b.at - a.at)[0];
      return run === undefined ? null : { threadId, runId: run.id };
    }
    if (lineage.relationshipToParent !== "subagent" || lineage.parentThreadId === null) return null;
    const threadId = lineage.parentThreadId;
    const { subagents } = yield* threads.getThreadRecords(threadId, ["subagents"], {
      subagentChildThreadIds: [child],
    });
    const runId = subagents.find((item) => item.childThreadId === child)?.runId;
    return runId == null ? null : { threadId, runId };
  });

  const ler = Effect.fnUntraced(function* (threadId: ThreadId, runId: RunId) {
    const { runs } = yield* threads.getThreadRecords(threadId, ["runs"], { runIds: [runId] });
    const run = runs.find((item) => item.id === runId);
    if (run === undefined) return undefined;
    const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
      messageIds: [run.userMessageId],
    });
    return { run, message: messages.find((item) => item.id === run.userMessageId) };
  });

  return Effect.fn("JocaGasto.origem")(function* (fromThread: ThreadId, fromRun: RunId | null) {
    const { tasks } = yield* scheduledTasks.list();
    const seen = new Set<ThreadId>();
    let threadId = fromThread;
    let runId = fromRun;
    let first: OrchestrationV2Run | undefined;
    let root: OrchestrationV2Run | undefined;
    let message: OrchestrationV2ConversationMessage | undefined;
    /** The message that says who asked for the work. */
    let asked: OrchestrationV2ConversationMessage | undefined;
    while (runId !== null && !seen.has(threadId)) {
      seen.add(threadId);
      const found: Effect.Success<ReturnType<typeof ler>> = yield* ler(threadId, runId);
      if (found !== undefined) {
        first ??= found.run;
        root = found.run;
        message = asked = found.message;
        // A chat that goes on after its helpers does so for whoever asked for the run that had them.
        while (asked?.delegatedCompletion !== undefined) {
          const before: Effect.Success<ReturnType<typeof ler>> = yield* ler(
            threadId,
            asked.delegatedCompletion.parentRunId,
          );
          if (before?.message === undefined) break;
          asked = before.message;
        }
        // Stop where the work is already someone's: the person's, or a routine's own chat.
        if (asked?.createdBy === "user" || rotinaDoPedido(asked, tasks, threadId) !== null) break;
      }
      const above = yield* quemLancou(threadId);
      if (above === null) break;
      threadId = above.threadId;
      runId = above.runId;
    }
    return {
      /** The chat where the work began. */
      threadId,
      /** The run asked about, and the one it all began with. */
      run: first,
      root,
      routine: rotinaDoPedido(asked, tasks, threadId),
      /** Whether the routine itself started that first run, and not something that went on after it. */
      startedByRoutine: message?.scheduledTaskId !== undefined,
    };
  });
});

export type Origem = Effect.Success<ReturnType<Effect.Success<typeof make>>>;
