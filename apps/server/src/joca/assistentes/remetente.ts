import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import { type JocaBotsRemotos, mesmoBot } from "../bots/remotos.ts";
import type { JocaAssistentes } from "./JocaAssistentes.ts";

/**
 * A machine speaks only for the assistants that live on it. One from here is accepted when this
 * machine's own list says that assistant launched the calling chat, or wrote to it. Any other claim
 * is kept without its id: that caller has an assistant's limits and none of its permissions.
 */
export const comAssistenteConfirmado = Effect.fn("JocaAssistentes.comAssistenteConfirmado")(
  function* (
    invocation: McpInvocationContext.McpInvocationScope,
    assistentes: Option.Option<Pick<JocaAssistentes["Service"], "donoDoFio">>,
    botsRemotos: Option.Option<Pick<JocaBotsRemotos["Service"], "listar" | "falou">>,
  ): Effect.fn.Return<McpInvocationContext.McpInvocationScope> {
    const { client } = invocation;
    const claim = client?.senderAssistant;
    const sender = client?.senderThread;
    if (claim === undefined || sender === undefined) return invocation;
    const confirmado = Effect.gen(function* () {
      if (claim.environmentId !== invocation.environmentId) {
        return claim.environmentId === sender.environmentId;
      }
      if (Option.isNone(assistentes) || Option.isNone(botsRemotos)) return false;
      if (
        claim.id !== null &&
        (yield* botsRemotos.value.falou({
          environmentId: sender.environmentId,
          threadId: sender.threadId,
          assistantId: claim.id,
        }))
      ) {
        return true;
      }
      const lancado = (yield* botsRemotos.value.listar).find(
        (bot) => bot.ofAssistant && mesmoBot(bot, sender),
      );
      if (lancado === undefined) return false;
      const dono = yield* assistentes.value.donoDoFio(lancado.launcherThreadId);
      return (
        dono?.tipo === "assistente" && dono.environmentId === null && dono.assistantId === claim.id
      );
    });
    const assistant = { ...claim, id: (yield* confirmado) ? claim.id : null };
    return {
      ...invocation,
      client: {
        ...client!,
        senderAssistant: assistant,
        // Kept on what it sends, so the chat it writes to follows its limits for that turn.
        senderThread: { ...sender, assistant },
      },
    };
  },
);
