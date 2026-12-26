import * as Schema from "effect/Schema";

import {
  AssistantId,
  EnvironmentId,
  IsoDateTime,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

/** Set only by the server, on a small chat that another chat or an assistant launched. */
export const OrchestrationV2BotOrigin = Schema.Struct({
  /** `environmentId` null: this machine. */
  launcher: Schema.Struct({ environmentId: Schema.NullOr(EnvironmentId), threadId: ThreadId }),
  /** The assistant whose authority it uses; null when an ordinary chat launched it. */
  assistantId: Schema.NullOr(AssistantId),
  /** The machine that assistant lives on; null: this one. */
  assistantEnvironmentId: Schema.NullOr(EnvironmentId),
  launchedAt: IsoDateTime,
  /** The launcher's run that did it. Absent on older bots, and when none was running. */
  launcherRunId: Schema.optional(RunId),
  promotedAt: Schema.NullOr(IsoDateTime),
  promotedBy: Schema.NullOr(Schema.Literals(["user", "agent"])),
});
export type OrchestrationV2BotOrigin = typeof OrchestrationV2BotOrigin.Type;

export const JocaBotPromoteInput = Schema.Struct({
  threadId: ThreadId,
  requestId: TrimmedNonEmptyString,
});
export type JocaBotPromoteInput = typeof JocaBotPromoteInput.Type;

export const JocaBotPromoteResult = Schema.Struct({
  threadId: ThreadId,
  /** A promoted subagent is a new chat with its conversation, not the same chat. */
  copied: Schema.Boolean,
});
export type JocaBotPromoteResult = typeof JocaBotPromoteResult.Type;

/** Bots that ended but whose result their launcher has not been given yet, and why. */
export const JocaBotsHeld = Schema.Struct({
  bots: Schema.Array(
    Schema.Struct({
      /** Null: this machine. */
      environmentId: Schema.NullOr(EnvironmentId),
      threadId: ThreadId,
      reason: Schema.Literals(["quiet-hours", "hourly-limit", "chat-moving"]),
    }),
  ),
});
export type JocaBotsHeld = typeof JocaBotsHeld.Type;

/** What the server knows of the bots under some chats that run on linked machines. */
export const JocaBotsElsewhereInput = Schema.Struct({ threadIds: Schema.Array(ThreadId) });
export const JocaBotsElsewhere = Schema.Struct({
  bots: Schema.Array(
    Schema.Struct({
      environmentId: EnvironmentId,
      threadId: ThreadId,
      working: Schema.Boolean,
    }),
  ),
  /** Whether the server, not this app, reaches each linked machine now. */
  machines: Schema.Array(
    Schema.Struct({ environmentId: EnvironmentId, reachable: Schema.Boolean }),
  ),
});
export type JocaBotsElsewhere = typeof JocaBotsElsewhere.Type;

export class JocaBotError extends Schema.TaggedError<JocaBotError>()("JocaBotError", {
  reason: Schema.Literals(["unavailable", "not-found", "not-a-bot", "busy", "unsupported", "io"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
