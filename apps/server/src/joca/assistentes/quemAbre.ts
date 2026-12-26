import {
  type AssistantId,
  type EnvironmentId,
  type OrchestrationV2BotOrigin,
  OrchestratorMcpFailure,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

export interface QuemAbre {
  readonly launcher: { readonly environmentId: EnvironmentId | null; readonly threadId: ThreadId };
  /** Null: the assistant could not be read, so it opens nothing. */
  readonly assistantId: AssistantId | null;
  /** The machine it lives on; null: this one. */
  readonly assistantEnvironmentId: EnvironmentId | null;
}

/**
 * The assistant behind the tool call that is running. The server sets it once for every tool, and
 * the orchestrator writes it on each chat created meanwhile, so no tool can open one without it.
 */
export const QuemAbreOChat = Context.Reference<QuemAbre | undefined>(
  "t3/joca/assistentes/quemAbre/QuemAbreOChat",
  { defaultValue: () => undefined },
);

/** An assistant that could not be read must not launch: its bot would run with nobody's limits. */
export const assistenteIlegivel = new OrchestratorMcpFailure({
  code: "orchestration_error",
  message:
    "Could not read which assistant this chat belongs to, so its bot would run without the assistant's permissions. No thread was created. Retry in a moment.",
});

/**
 * The origin of a chat an assistant opens as a chat of its own: a bot promoted from the start, by
 * an agent, which keeps the assistant's limits. Undefined when no assistant is behind it.
 */
export const origemDoChat = Effect.gen(function* () {
  const quem = yield* QuemAbreOChat;
  if (quem === undefined) return undefined;
  if (quem.assistantId === null) return yield* assistenteIlegivel;
  const agora = DateTime.formatIso(yield* DateTime.now);
  return {
    launcher: quem.launcher,
    assistantId: quem.assistantId,
    assistantEnvironmentId: quem.assistantEnvironmentId,
    launchedAt: agora,
    promotedAt: agora,
    promotedBy: "agent",
  } satisfies OrchestrationV2BotOrigin;
});
