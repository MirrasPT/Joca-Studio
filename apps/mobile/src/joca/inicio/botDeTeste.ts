import { type OrchestrationV2BotOrigin, ThreadId } from "@t3tools/contracts";

/** The mark of a bot chat nobody took over, for tests. */
export const botDeTeste: OrchestrationV2BotOrigin = {
  launcher: { environmentId: null, threadId: ThreadId.make("parent") },
  assistantId: null,
  assistantEnvironmentId: null,
  launchedAt: "2026-11-01T09:00:00.000Z",
  promotedAt: null,
  promotedBy: null,
};
