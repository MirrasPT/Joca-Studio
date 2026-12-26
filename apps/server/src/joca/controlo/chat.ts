// Quem o dono vê a usar o computador: o nome do assistente ou o título do chat.
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";

export const makeChatDoControlo = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const assistentes = yield* Effect.serviceOption(JocaAssistentes.JocaAssistentes);

  return Effect.gen(function* () {
    const { thread, assistant } = yield* McpInvocationContext.McpInvocationContext;
    if (thread === undefined) {
      return yield* new OrchestratorMcpFailure({
        code: "capability_denied",
        message: "Computer control needs a chat.",
      });
    }
    const byAssistant =
      assistant?.id != null && Option.isSome(assistentes)
        ? yield* assistentes.value.obter(assistant.id).pipe(
            Effect.map(({ name }) => name),
            Effect.orElseSucceed(() => undefined),
          )
        : undefined;
    const name =
      byAssistant ??
      (yield* threads.getThreadShell(thread.threadId).pipe(
        Effect.map((shell) => shell?.title),
        Effect.orElseSucceed(() => undefined),
      ));
    return { threadId: thread.threadId, name: name ?? "Um chat" };
  });
});
