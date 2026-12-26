import {
  JocaAudioPost,
  JocaAudioPosted,
  type OrchestratorMcpFailure as Failure,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { assertSameLink } from "../../mcp/linkOrigin.ts";
import { assertTargetWithinLimits } from "../../mcp/threadAccess.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { JocaArquivoDoBot } from "../barraChats/JocaArquivoDoBot.ts";
import { postJocaAudio } from "./entregar.ts";

export const DELIVER_TOOL = "joca_audio_deliver";

export const AudioDelivered = Schema.Struct({
  ...JocaAudioPosted.fields,
  /** `above-link`: the chat may do more than the link between the two machines. */
  status: Schema.Literals([...JocaAudioPosted.fields.status.literals, "above-link"]),
});

const DeliverTool = Tool.make(DELIVER_TOOL, {
  description: "Put what the user dictated on a linked environment in a chat here, once.",
  parameters: JocaAudioPost,
  success: AudioDelivered,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [McpInvocationContext.McpInvocationContext, ThreadManagementService],
})
  .annotate(Tool.Title, "Deliver a dictation")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.linkedCallersOnly);

export const toolkit = Toolkit.make(DeliverTool);

const failed = (code: Failure["code"], message: string) =>
  new OrchestratorMcpFailure({ code, message });

export const handlersLayer = McpToolAccess.toLayer(
  toolkit,
  Effect.succeed({
    [DELIVER_TOOL]: McpToolAccess.writes(
      (audio) =>
        Effect.gen(function* () {
          const scope = yield* McpInvocationContext.McpInvocationContext;
          const { client } = scope;
          const sender = client?.linked === true ? client.senderThread : undefined;
          if (!sender)
            return yield* failed("capability_denied", "Only a linked environment delivers here.");
          const threads = yield* ThreadManagementService;
          const unknown = () => failed("orchestration_error", "The chat could not take it now.");
          const chat = yield* threads.getThreadShell(audio.threadId).pipe(Effect.mapError(unknown));
          if (chat) {
            const limits = McpInvocationContext.clientModeCeiling(client);
            const within = yield* Effect.exit(
              Effect.all([
                assertSameLink({ scope, caller: undefined }, chat),
                assertTargetWithinLimits(limits, chat, client),
                assertTargetWithinLimits(
                  limits,
                  {
                    ...chat,
                    runtimeMode: audio.runtimeMode ?? chat.runtimeMode,
                    interactionMode: audio.interactionMode ?? chat.interactionMode,
                  },
                  client,
                ),
              ]),
            );
            if (within._tag === "Failure") return { status: "above-link" as const };
          }
          const botArchive = yield* Effect.serviceOption(JocaArquivoDoBot);
          if (Option.isSome(botArchive))
            yield* botArchive.value.desarquivarSeFoiSozinho(audio.threadId);
          return yield* postJocaAudio(
            threads,
            { ...audio, linkedSender: { ...sender, dictated: true } },
            yield* Effect.serviceOption(SqlClient.SqlClient),
          ).pipe(Effect.mapError(unknown));
        }),
      { linkedCallers: "allowed" },
    ),
  }),
);
