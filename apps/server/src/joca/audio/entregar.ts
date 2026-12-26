import {
  CommandId,
  isRuntimeModeAbove,
  type JocaAudioPost,
  jocaAudioMessageId,
  MessageId,
  type OrchestrationV2LinkedSender,
  type OrchestrationV2ThreadShell,
  type ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type * as SqlClient from "effect/sql/SqlClient";

import type * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { estadoDoFio } from "../copias/espera.ts";

/** Each one is a refusal the person asked to try again, so nobody gets near it. */
const MOST_REFUSALS = 100;
const AUDIO_COMMANDS = jocaAudioMessageId("");

export interface AudioPost extends JocaAudioPost {
  /** Set when another machine passes on what the person dictated. */
  readonly linkedSender?: OrchestrationV2LinkedSender;
}

/** A deleted chat has no shell, just like one that was never here. */
export const isChatDeleted = (
  threads: ThreadManagement.ThreadManagementService["Service"],
  threadId: ThreadId,
) =>
  threads.getThreadRecords(threadId, []).pipe(
    Effect.map(({ thread }) => thread.deletedAt !== null),
    Effect.orElseSucceed(() => false),
  );

/** Agents that can't change mode while they work take the change once they stop. */
const isWorking = (chat: OrchestrationV2ThreadShell) =>
  chat.activeRunId !== null ||
  (chat.pendingBackgroundTasks?.length ?? 0) > 0 ||
  (chat.runningSubagentCount ?? 0) > 0;

/**
 * Whether the person gave the chat another mode after saying this. The modes other audios brought
 * don't count: those were chosen when they were said.
 */
const changedSince = (
  threads: ThreadManagement.ThreadManagementService["Service"],
  threadId: ThreadId,
  eventType: "thread.runtime-mode-updated" | "thread.interaction-mode-updated",
  saidAt: number,
) =>
  threads.getThreadEventSequence(threadId).pipe(
    Effect.flatMap((throughSequence) =>
      threads.streamStoredEventsFrom({ threadId, eventType, throughSequence }).pipe(
        Stream.filter(
          ({ commandId, event }) =>
            DateTime.toEpochMillis(event.occurredAt) > saidAt &&
            !commandId?.startsWith(AUDIO_COMMANDS),
        ),
        Stream.runHead,
      ),
    ),
    Effect.map((found) => found._tag === "Some"),
  );

/**
 * Puts one audio in a chat of this machine. However often it runs, and whoever runs it, the chat
 * gets a single message. It fails only when it can't tell whether the message is there.
 */
export const postJocaAudio = Effect.fn("JocaAudio.post")(function* (
  threads: ThreadManagement.ThreadManagementService["Service"],
  input: AudioPost,
  sql: Option.Option<SqlClient.SqlClient> = Option.none(),
) {
  // Said before everything was stopped: it waits, and whoever sends it asks again.
  if ((yield* estadoDoFio(sql, input.threadId, input.saidAt)) !== "livre") {
    return { status: "busy" as const };
  }
  const { threadId, jobId, text, runtimeMode, interactionMode, modelSelection } = input;
  const { linkedSender, steer, saidAt } = input;
  const chat = yield* threads.getThreadShell(threadId);
  if (!chat)
    return (yield* isChatDeleted(threads, threadId))
      ? { status: "gone" as const }
      : { status: "refused" as const };
  type SendError = Effect.Error<ReturnType<typeof threads.sendToThread>>;
  const settle = (
    error: SendError,
  ): Effect.Effect<{ readonly status: "refused" | "refused-before" }, SendError> => {
    switch (error._tag) {
      case "OrchestratorCommandPreviouslyRejectedError":
        return Effect.succeed({ status: "refused-before" });
      // These may come after the command was stored.
      case "OrchestratorDispatchError":
      case "OrchestratorProjectionError":
      case "ThreadManagementDurableRunProjectionError":
      case "ThreadManagementProjectionLoadError":
        return Effect.fail(error);
      default:
        return Effect.succeed({ status: "refused" });
    }
  };
  /** Asking again tells which: it is done, or the refusal is on record. */
  const answered = <A extends { readonly status: string }>(run: Effect.Effect<A, SendError>) =>
    run.pipe(
      Effect.catch(() =>
        run.pipe(
          Effect.map((again) =>
            again.status === "refused-before" ? { status: "refused" as const } : again,
          ),
        ),
      ),
    );
  const change = (command: Parameters<typeof threads.dispatch>[0]) =>
    answered(
      threads
        .dispatch(command)
        .pipe(Effect.as({ status: "changed" as const }), Effect.catch(settle)),
    );
  // Going on without the mode it was meant for could let the agent do more than the person chose.
  const setModes = Effect.fnUntraced(function* (id: string) {
    const now = (yield* threads.getThreadShell(threadId)) ?? chat;
    const setting = (name: string) => ({ threadId, commandId: CommandId.make(`${id}:${name}`) });
    // With no time to compare, the chat keeps its mode rather than gain permissions.
    const stands = (eventType: Parameters<typeof changedSince>[2], raises: boolean) =>
      saidAt === undefined
        ? Effect.succeed(raises)
        : changedSince(threads, threadId, eventType, saidAt);
    const changes = [
      ...(runtimeMode !== undefined &&
      runtimeMode !== now.runtimeMode &&
      !(yield* stands(
        "thread.runtime-mode-updated",
        isRuntimeModeAbove(runtimeMode, now.runtimeMode),
      ))
        ? [{ type: "thread.runtime-mode.set" as const, runtimeMode, ...setting("runtime") }]
        : []),
      ...(interactionMode !== undefined &&
      interactionMode !== now.interactionMode &&
      !(yield* stands("thread.interaction-mode-updated", interactionMode === "default"))
        ? [{ type: "thread.interaction-mode.set" as const, interactionMode, ...setting("mode") }]
        : []),
    ];
    for (const command of changes) {
      const { status } = yield* change(command);
      if (status === "changed") continue;
      const after = yield* threads.getThreadShell(threadId);
      if (isWorking(now) || (after && isWorking(after))) return "busy" as const;
      return status;
    }
    return "changed" as const;
  });
  const send = (id: string) =>
    answered(
      threads
        .sendToThread({
          projectId: chat.projectId,
          threadId,
          commandId: CommandId.make(id),
          messageId: MessageId.make(id),
          text,
          attachments: [],
          mode: steer ? "auto" : "queue",
          ...(modelSelection ? { modelSelection } : {}),
          ...(linkedSender
            ? { linkedSender, createdBy: "agent" as const, creationSource: "mcp" as const }
            : { createdBy: "user" as const, creationSource: "server" as const }),
        })
        .pipe(
          Effect.map(({ message }) => ({ status: "sent" as const, messageId: message.id })),
          Effect.catch(settle),
        ),
    );
  for (let refusals = 0; refusals < MOST_REFUSALS; refusals += 1) {
    const id = jocaAudioMessageId(jobId, refusals);
    // Already in the chat: what became of its mode since then is not this audio's to change.
    if (!(yield* threads.hasAcceptedReceipt(CommandId.make(id)))) {
      const status = yield* setModes(id);
      if (status === "busy") return { status };
      if (status === "refused") break;
      if (status === "refused-before") continue;
    }
    const result = yield* send(id);
    if (result.status === "sent") return result;
    if (result.status === "refused") break;
  }
  return { status: "refused" as const };
});
